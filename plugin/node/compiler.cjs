'use strict';

const { createHash, randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs/promises');
const { O_RDONLY, O_NOFOLLOW = 0 } = require('node:fs').constants;
const os = require('node:os');
const path = require('node:path');

const runFile = promisify(execFile);
const sha256 = data => createHash('sha256').update(data).digest('hex');
const macXcrun = '/usr/bin/xcrun';
function userCache(platform) {
  if (platform === 'win32') {
    const local = process.env.LOCALAPPDATA;
    const base = local && path.isAbsolute(local) ? local : path.join(os.homedir(), 'AppData', 'Local');
    return path.join(base, 'idle-alarm-cindy-plugin', 'cache');
  }
  return path.join(os.homedir(), 'Library', 'Caches', 'idle-alarm-cindy-plugin');
}
const cacheDirectory = userCache(process.platform);
const windowsCompilerPaths = (root = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows') =>
  ['Framework64', 'Framework'].map(dir => path.join(root, 'Microsoft.NET', dir, 'v4.0.30319', 'csc.exe'));

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

const macUnavailable = () => fail('MAC_SWIFT_UNAVAILABLE',
  'Run xcode-select --install in Terminal, then retry the overlay check.');

async function findCompiler(platform, run = runFile, accessible = fs.access) {
  if (platform === 'win32') {
    for (const candidate of windowsCompilerPaths()) {
      try { await accessible(candidate); return candidate; } catch {}
    }
    throw fail('WIN_COMPILER_UNAVAILABLE', '.NET Framework 4.x csc.exe was not found.');
  }
  if (platform === 'darwin') {
    try {
      const { stdout } = await run('/usr/bin/xcode-select', ['-p'], { timeout: 2000 });
      const developer = stdout.trim();
      if (!path.isAbsolute(developer)) throw macUnavailable();
      // Probe CLT / Xcode's real compiler before considering the /usr/bin stub.
      const candidates = [
        path.join(developer, 'usr/bin/swiftc'),
        path.join(developer, 'Toolchains/XcodeDefault.xctoolchain/usr/bin/swiftc'),
      ];
      for (const candidate of candidates) {
        try { await accessible(candidate); } catch { continue; }
        try {
          const found = await run(macXcrun, ['--find', 'swiftc'], { timeout: 2000 });
          const swift = found.stdout.trim();
          if (path.isAbsolute(swift) && swift !== path.join(path.dirname(macXcrun), 'swiftc')) {
            await accessible(swift);
            return swift;
          }
        } catch {}
        return candidate;
      }
      throw macUnavailable();
    } catch {
      throw macUnavailable();
    }
  }
  throw fail('UNSUPPORTED_PLATFORM', 'Idle Alarm supports Windows and macOS.');
}

async function directoryInfo(directory, create = false) {
  const parent = path.dirname(directory);
  if (parent !== directory) await directoryInfo(parent, create);
  let info;
  try { info = await fs.lstat(directory); }
  catch (error) {
    if (!create || parent === directory || error.code !== 'ENOENT') throw error;
    try { await fs.mkdir(directory, { mode: 0o700 }); }
    catch (mkdirError) { if (mkdirError.code !== 'EEXIST') throw mkdirError; }
    info = await fs.lstat(directory);
  }
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw fail('OVERLAY_CACHE_UNSAFE', 'The overlay cache path contains a link or a non-directory.');
  }
  return info;
}

function requirePrivate(info) {
  if (process.platform !== 'win32' && (info.uid !== process.getuid() || (info.mode & 0o077) !== 0)) {
    throw fail('OVERLAY_CACHE_UNSAFE', 'The overlay cache must be private to the current user.');
  }
}

async function readRegular(file, limit) {
  const before = await fs.lstat(file);
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size === 0 || before.size > limit) {
    throw fail('OVERLAY_CACHE_UNSAFE', 'Invalid file in the overlay cache.');
  }
  const opened = await fs.open(file, O_RDONLY | O_NOFOLLOW);
  try {
    const actual = await opened.stat();
    if (!actual.isFile() || actual.ino !== before.ino || actual.dev !== before.dev || actual.size !== before.size) {
      throw fail('OVERLAY_CACHE_UNSAFE', 'The overlay cache file changed during validation.');
    }
    return await opened.readFile();
  } finally {
    await opened.close();
  }
}

const binaryLimit = 64 * 1024 * 1024;
const manifestLimit = 4096;

async function readCached(cache, manifestPath, executable, sourceHash) {
  try {
    const record = JSON.parse(await readRegular(manifestPath, manifestLimit));
    if (record?.schemaVersion !== 1 || record.sourceSha256 !== sourceHash ||
        typeof record.generation !== 'string' || !/^build-[a-zA-Z0-9]{6}$/.test(record.generation)) return;
    const generation = path.join(cache, record.generation);
    requirePrivate(await directoryInfo(generation));
    const binary = path.join(generation, executable);
    if (record.binarySha256 === sha256(await readRegular(binary, binaryLimit))) return binary;
  } catch (error) {
    if (!(error instanceof SyntaxError) && !['ENOENT', 'OVERLAY_CACHE_UNSAFE', 'ELOOP'].includes(error.code)) throw error;
  }
}

function createCompiler({ platform = process.platform, cache = userCache(platform), run = runFile } = {}) {
  cache = path.resolve(cache);
  let inFlight, forced;

  async function compile(rebuild) {
    const windows = platform === 'win32';
    if (!windows && platform !== 'darwin') await findCompiler(platform, run);
    const source = path.join(__dirname, '..', 'native', windows ? 'win' : 'mac',
      windows ? 'OverlayHost.cs' : 'OverlayHost.swift');
    const sourceHash = sha256(await fs.readFile(source));
    const name = 'overlay-' + (windows ? 'win-' : 'mac-') + sourceHash.slice(0, 12);
    const executable = name + (windows ? '.exe' : '');
    const manifestPath = path.join(cache, name + '.json');
    requirePrivate(await directoryInfo(cache, true));
    if (rebuild) {
      await fs.unlink(manifestPath).catch(error => { if (error.code !== 'ENOENT') throw error; });
    } else {
      const binaryPath = await readCached(cache, manifestPath, executable, sourceHash);
      if (binaryPath) return { binaryPath, manifestPath, cacheHit: true };
    }

    const compilerPath = await findCompiler(platform, run);
    // Direct swiftc invocation does not inherit the SDK selection made by xcrun.
    const sdk = windows ? null : await run(macXcrun, ['--sdk', 'macosx', '--show-sdk-path'], { timeout: 2000 })
      .then(({ stdout }) => stdout.trim())
      .catch(() => { throw macUnavailable(); });
    if (!windows && !path.isAbsolute(sdk)) throw macUnavailable();
    const generation = await fs.mkdtemp(path.join(cache, 'build-'));
    const binaryPath = path.join(generation, executable);
    const temporary = path.join(cache, name + '.' + randomUUID() + '.tmp');
    const args = windows
      ? ['/nologo', '/unsafe+', '/target:winexe', '/langversion:5', '/optimize+', '/platform:anycpu',
        '/out:' + binaryPath, '/r:System.dll', '/r:System.Web.Extensions.dll', source]
      : ['-O', '-sdk', sdk, '-parse-as-library', '-framework', 'AppKit', '-framework', 'QuartzCore', '-framework', 'CoreGraphics',
        '-o', binaryPath, source];
    let published = false;
    try {
      const { stdout, stderr } = await run(compilerPath, args, { windowsHide: true, timeout: 35_000 });
      const binarySha256 = sha256(await readRegular(binaryPath, binaryLimit));
      const record = { schemaVersion: 1, sourceSha256: sourceHash, binarySha256, generation: path.basename(generation) };
      await fs.writeFile(temporary, JSON.stringify(record), { mode: 0o600, flag: 'wx' });
      // Publish only after both the immutable executable and its checksum are ready.
      await fs.rename(temporary, manifestPath);
      published = true;
      return { binaryPath, manifestPath, compilerPath, diagnostics: (stdout + stderr).trim(), cacheHit: false };
    } catch (error) {
      const detail = [error.stdout, error.stderr].filter(Boolean).join('\n').trim() || error.message;
      throw fail('OVERLAY_COMPILE_FAILED', detail.slice(0, 1500));
    } finally {
      await fs.rm(temporary, { force: true });
      if (!published) {
        await fs.rm(binaryPath, { force: true }).catch(() => {});
        await fs.rmdir(generation).catch(() => {});
      }
    }
  }
  return ({ rebuild = false } = {}) => {
    if (rebuild) {
      forced ??= (inFlight?.catch(() => {}) ?? Promise.resolve())
        .then(() => compile(true)).finally(() => { forced = null; });
      return forced;
    }
    return forced ?? (inFlight ??= compile(false).finally(() => { inFlight = null; }));
  };
}

module.exports = { createCompiler, findCompiler, fail, cacheDirectory, windowsCompilerPaths };
