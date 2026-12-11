import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, readFile, writeFile, symlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join, basename, dirname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import compiler from '../plugin/node/compiler.cjs';
import { attachJsonLines, createSupervisor } from '../plugin/node/overlay-supervisor.cjs';
import controllerModule from '../plugin/lib/controller.js';
const { start } = controllerModule;

const windows = process.platform === 'win32';
const run = promisify(execFile);
const source = fileURLToPath(new URL('./WindowsProbe.cs', import.meta.url));
const workerPath = fileURLToPath(new URL('../plugin/node/worker.cjs', import.meta.url));
const args = {
  active: true, reason: 'test', visualMode: 'vignette', intensity: 100,
  breathPeriodSec: 0.8, displayScope: 'follow-cindy',
};
let dir, binary, probe;

before(async () => {
  if (!windows) return;
  const installedCache = await compiler.createCompiler()();
  assert.ok(installedCache.binaryPath.startsWith(compiler.cacheDirectory + '\\'));
  dir = await mkdtemp(join(compiler.cacheDirectory, 'windows-test-'));
  const compile = compiler.createCompiler({ cache: dir });
  const result = await compile();
  assert.equal(result.cacheHit, false);
  assert.equal(result.diagnostics, '');
  assert.match(result.compilerPath, /v4\.0\.30319\\csc\.exe$/i);
  binary = result.binaryPath;
  const begin = performance.now();
  assert.equal((await compile()).cacheHit, true);
  const cacheMs = performance.now() - begin;
  console.log('Windows C# 5 compile:', result.compilerPath, '| private integrity-checked cache:',
    cacheMs.toFixed(2), 'ms | directory:', compiler.cacheDirectory);
  probe = join(dir, 'windows-probe.exe');
  const compiledProbe = await run(result.compilerPath, ['/nologo', '/langversion:5', '/out:' + probe, source], { windowsHide: true });
  assert.equal(compiledProbe.stdout.trim(), '');
});

after(async () => {
  if (dir) {
    assert.ok(dir.startsWith(join(compiler.cacheDirectory, 'windows-test-')));
    await rm(dir, { recursive: true, force: true });
  }
});

function alive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) {
    if (error.code === 'ESRCH') return false;
    throw error;
  }
}

async function gone(pid, maximum) {
  const begin = performance.now();
  while (alive(pid)) {
    assert.ok(performance.now() - begin < maximum, 'Overlay PID ' + pid + ' did not exit within ' + maximum + ' ms');
    await sleep(10);
  }
  return performance.now() - begin;
}

function launch(t, command, parameters) {
  const child = spawn(command, parameters, { cwd: tmpdir(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  child.stdin.on('error', () => {});
  let diagnostic = '';
  child.stderr.on('data', chunk => { diagnostic += chunk; });
  const closed = once(child, 'close');
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await closed;
  });
  const frames = [];
  const reader = attachJsonLines(child.stdout, frame => frames.push(frame));
  const next = async predicate => {
    const startTime = performance.now();
    for (;;) {
      const index = frames.findIndex(predicate);
      if (index >= 0) return frames.splice(index, 1)[0];
      if (reader.closed) throw new Error('Unexpected subprocess exit: ' + diagnostic + JSON.stringify(frames));
      assert.ok(performance.now() - startTime < 10_000, 'Timed out waiting for a frame: ' + diagnostic + JSON.stringify(frames));
      await sleep(8);
    }
  };
  return { child, closed, next, send: frame => child.stdin.write(JSON.stringify(frame) + '\n') };
}

function broker(t) {
  // The pinned host loads CommonJS with createRequire, rather than running it as the Node entry.
  const worker = launch(t, process.execPath, [
    '-e', 'globalThis.__CINDY_NODE__ = {}; require(process.argv[1])', workerPath,
  ]);
  let id = 0;
  return { ...worker, async request(method, params = {}) {
    const requestId = 'r' + ++id;
    worker.send({ jsonrpc: '2.0', id: requestId, method, params });
    const frame = await worker.next(msg => msg.id === requestId);
    assert.equal(frame.jsonrpc, '2.0');
    assert.equal(frame.error, undefined);
    return frame.result;
  } };
}

function native(t, key, parent = process.pid) {
  return launch(t, binary, ['--parent-pid', String(parent), '--host-pid', String(process.ppid),
    '--heartbeat-ttl-ms', '6000', '--instance-key', key]);
}

function apply(overlay, ts) {
  overlay.send({ ...args, type: 'apply', visible: true, ts });
  return overlay.next(frame => frame.type === 'state' && frame.ts === ts);
}

async function desktop(...params) {
  return (await run(probe, params.map(String), { windowsHide: true })).stdout.trim();
}

test('live Windows worker loads from temp cwd and taskkill /F leaves zero overlay processes', { skip: !windows }, async t => {
  const worker = broker(t);
  const result = await worker.request('overlay/sync', args);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.visible, true);
  assert.equal(result.overlayRunning, true);
  assert.ok(result.lockedDisplays.length >= 1);
  assert.ok(alive(result.overlayPid));
  t.after(() => { if (alive(result.overlayPid)) process.kill(result.overlayPid, 'SIGKILL'); });
  const witness = launch(t, probe, ['watch', String(worker.child.pid), String(result.overlayPid)]);
  await witness.next(frame => frame.type === 'watching');
  const beforeKill = performance.now();
  await run('taskkill.exe', ['/PID', String(worker.child.pid), '/F'], { windowsHide: true });
  const commandMs = performance.now() - beforeKill;
  await worker.closed;
  await gone(result.overlayPid, 500);
  const { ms: elapsed } = await witness.next(frame => frame.type === 'elapsed');
  assert.ok(elapsed < 500, 'Overlay survived ' + elapsed.toFixed(0) + ' ms after worker termination');
  const listed = (await run('tasklist.exe', ['/FI', 'IMAGENAME eq ' + basename(binary), '/FO', 'CSV', '/NH'], { windowsHide: true })).stdout;
  assert.doesNotMatch(listed, /"overlay-win-/i);
  console.log('taskkill /F worker PID', worker.child.pid, '| overlay PID', result.overlayPid,
    '| kernel exit delta', elapsed.toFixed(1), 'ms | taskkill command', commandMs.toFixed(1),
    'ms | process table residuals: 0');
});

test('native standalone EOF and shutdown each release the process', { skip: !windows }, async t => {
  for (const reason of ['EOF', 'shutdown']) {
    const overlay = native(t, 'test-' + reason + '-' + process.pid);
    const { pid } = await overlay.next(frame => frame.type === 'ready');
    await apply(overlay, 100);
    const begin = performance.now();
    if (reason === 'EOF') overlay.child.stdin.end();
    else overlay.send({ type: 'shutdown', reason: 'test' });
    await gone(pid, 500);
    console.log('Windows', reason, 'exit:', (performance.now() - begin).toFixed(1), 'ms');
  }
});

test('parent handle exits the overlay while the write pipe is still held open', { skip: !windows }, async t => {
  const parent = launch(t, process.execPath, ['-e', 'setInterval(() => {}, 10000)']);
  const overlay = native(t, 'test-parent-' + process.pid, parent.child.pid);
  const { pid } = await overlay.next(frame => frame.type === 'ready');
  await apply(overlay, 300);
  const witness = launch(t, probe, ['watch', String(parent.child.pid), String(pid)]);
  await witness.next(frame => frame.type === 'watching');
  await run('taskkill.exe', ['/PID', String(parent.child.pid), '/F'], { windowsHide: true });
  await gone(pid, 500);
  assert.equal(overlay.child.stdin.writableEnded, false);
  const { ms } = await witness.next(frame => frame.type === 'elapsed');
  assert.ok(ms >= 0 && ms < 500);
  console.log('Windows parent-engine exit with separate pipe:', ms.toFixed(1), 'ms');
});

test('single-instance lock rejects duplicates and heartbeat kills an unresponsive parent', { skip: !windows }, async t => {
  const key = 'test-heartbeat-' + process.pid;
  const overlay = native(t, key);
  const { pid } = await overlay.next(frame => frame.type === 'ready');
  await apply(overlay, 400);
  const duplicate = native(t, key);
  assert.equal((await duplicate.next(frame => frame.type === 'error')).code, 'OVERLAY_ALREADY_RUNNING');
  assert.equal((await duplicate.closed)[0], 3);
  assert.ok(alive(pid));
  overlay.send({ type: 'heartbeat', ts: Date.now() });
  const begin = performance.now();
  await sleep(5700);
  assert.ok(alive(pid));
  const elapsed = 5700 + await gone(pid, 1600);
  const wall = performance.now() - begin;
  assert.ok(wall >= 5950 && wall <= 7500, 'Deadman expiry: ' + wall.toFixed(0) + ' ms; observed ' + elapsed.toFixed(0));
  console.log('Windows single-instance guard rejected second process | heartbeat timeout:', wall.toFixed(1), 'ms');
});

test('live desktop renders both modes, passes Win32 hit tests and hides a five-second preview', { skip: !windows }, async t => {
  const worker = broker(t);
  const focus = Number(await desktop('focus'));
  assert.ok(focus > 0, 'An interactive Windows desktop is required.');
  let prefs = { graceSeconds: 0, intensity: 100, breathPeriodSec: 0.8 };
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    assert.equal(url, '/kv');
    if (options.method === 'PUT') {
      prefs = JSON.parse(options.body);
      return new Response(null, { status: 204 });
    }
    return Response.json(prefs);
  };
  t.after(() => { globalThis.fetch = oldFetch; });
  let response;
  const bridge = {
    host: { call: async (_, tool) => tool === 'list_sessions'
      ? { ok: true, sessions: [{ id: 'active-task', status: 'active' }], hasMore: false }
      : { ok: true, phase: 'running', record_status: 'active' } },
    node: { request: async ({ method, params }) => ({ ok: true, result: await worker.request(method, params) }) },
    request: async () => ({ ok: true, context: { uiLocale: 'en' } }),
    send: async message => { response = message; },
  };
  const runtime = start(bridge, { postMessage() {} });
  t.after(() => runtime.dispose());
  // Take baseline pixels at the same coordinates after hiding the overlay.
  const command = async args => {
    await runtime.onHostMessage({ type: 'tool-call', callId: 'desktop-check', tool: 'idle_alarm_control', args });
    assert.equal(response.ok, true, JSON.stringify(response));
    return response.result.status;
  };
  const vignette = await command({ action: 'test' });
  const visibleSince = performance.now();
  assert.equal(vignette.baseState, 'working');
  assert.equal(vignette.isTesting, true);
  assert.equal(vignette.visible, true);
  const pid = vignette.overlayPid;
  t.after(async () => { if (alive(pid)) { process.kill(pid, 'SIGKILL'); await gone(pid, 500); } });
  const style = JSON.parse(await desktop('inspect', pid));
  const expected = 0x080800a8;
  assert.equal(style.count, 1);
  assert.equal(style.style & expected, expected);
  assert.equal(style.hitTest, -1);
  assert.equal(style.mouseActivate, 3);
  assert.equal(style.foreground, focus);
  assert.ok(style.centerHitOwner > 0 && style.centerHitOwner !== pid);
  assert.ok(style.edgeHitOwner > 0 && style.edgeHitOwner !== pid);
  const sample = async x => (await desktop('sample', x, style.y)).split(' ').map(Number);
  const red = rgb => rgb[0] - Math.min(rgb[1], rgb[2]);
  const vignetteCenter = await sample(style.centerX);
  const vignetteEdge = await sample(style.edgeX);

  // Patching the appearance updates the active preview without restarting its deadline.
  const tint = await command({ action: 'enable', visualMode: 'fullscreen', displayScope: 'all-displays' });
  assert.equal(tint.testPreviewUntilMs, vignette.testPreviewUntilMs);
  assert.equal(tint.visible, true);
  assert.equal(tint.overlayPid, pid);
  const fullStyle = JSON.parse(await desktop('inspect', pid));
  assert.equal(fullStyle.count, tint.lockedDisplays.length);
  assert.equal(fullStyle.foreground, focus);
  assert.ok(fullStyle.centerHitOwner > 0 && fullStyle.centerHitOwner !== pid);
  const centerSample = async () => {
    const rgb = [];
    for (let index = 0; index < 4; index++) {
      rgb.push(await sample(style.centerX));
      if (index < 3) await sleep(100);
    }
    return Math.max(...rgb.map(red));
  };
  const maxRed = await centerSample();
  assert.equal((await worker.request('overlay/status')).visible, true);
  const limit = visibleSince + 5700;
  while ((await worker.request('overlay/status')).visible) {
    assert.ok(performance.now() < limit, 'Preview did not auto-hide after 5 s.');
    await sleep(20);
  }
  const elapsed = performance.now() - visibleSince;
  assert.ok(elapsed >= 4850 && elapsed <= 5700, 'Five-second preview measured ' + elapsed);
  const unlitCenter = await sample(style.centerX);
  const unlitEdge = await sample(style.edgeX);
  assert.ok(Math.abs(red(vignetteCenter) - red(unlitCenter)) <= 8, JSON.stringify({ vignetteCenter, unlitCenter }));
  assert.ok(red(vignetteEdge) > red(unlitEdge) + 8, JSON.stringify({ vignetteEdge, unlitEdge }));
  assert.ok(maxRed > red(unlitCenter) + 15, JSON.stringify({ maxRed, unlitCenter }));
  assert.deepEqual(JSON.parse(await desktop('inspect', pid)), { count: 0 });
  assert.equal((await worker.request('overlay/status')).overlayRunning, true);
  const silent = await command({ action: 'snooze' });
  assert.equal(silent.baseState, 'snoozed');
  assert.equal(silent.visible, false);
  assert.equal(silent.overlayRunning, false);
  assert.equal(alive(pid), false);
  console.log('Windows styles:', '0x' + style.style.toString(16), '| HTTRANSPARENT', style.hitTest,
    '| MA_NOACTIVATE', style.mouseActivate, '| focus unchanged | modes: edge and full-screen composited');
  console.log('Windows center red contrast: unlit', red(unlitCenter), 'edge mode', red(vignetteCenter),
    'full-screen peak', maxRed, '| preview:', elapsed.toFixed(1), 'ms | snooze releases process');
});

test('Windows hot standby preserves a process for 15 seconds and then releases it', { skip: !windows }, async t => {
  const worker = broker(t);
  const shown = await worker.request('overlay/sync', args);
  assert.equal(shown.ok, true, JSON.stringify(shown));
  const pid = shown.overlayPid;
  t.after(async () => { if (alive(pid)) { process.kill(pid, 'SIGKILL'); await gone(pid, 500); } });
  const hidden = await worker.request('overlay/sync', { ...args, active: false, reason: 'idle' });
  assert.equal(hidden.visible, false);
  assert.equal(hidden.overlayRunning, true);
  const begin = performance.now();
  await sleep(14_500);
  assert.ok(alive(pid));
  await gone(pid, 1700);
  const elapsed = performance.now() - begin;
  assert.ok(elapsed >= 14_700 && elapsed <= 16_200);
  assert.equal((await worker.request('overlay/status')).overlayRunning, false);
  console.log('Windows hot standby released overlay after', elapsed.toFixed(1), 'ms');
});
test('compiled Windows overlay has a continuous SDF and a hard fullscreen alpha cap', { skip: !windows }, async () => {
  const results = (await desktop('math', binary)).split(' ').map(Number);
  const [center, edgeOfInterior, outside, mid, nearEdge, edge, corner, peak, trough, framePeak, nextTrough] = results;
  assert.equal(center, 0);
  assert.equal(edgeOfInterior, 0);
  assert.ok(outside > 0 && outside < 0.001);
  assert.ok(outside < mid && mid < nearEdge && nearEdge < edge);
  assert.ok(Math.abs(edge - corner) < 1e-8);
  assert.ok(peak <= 0.42 && framePeak <= 0.42);
  assert.equal(trough, nextTrough);
  assert.ok(framePeak > trough);
});

test('Windows private compiler cache rebuilds corrupt bytes and refuses a junction generation', { skip: !windows }, async () => {
  const cache = join(dir, 'integrity');
  const compile = compiler.createCompiler({ cache });
  const first = await compile();
  const signed = JSON.parse(await readFile(first.manifestPath, 'utf8'));
  assert.equal(signed.binarySha256, createHash('sha256').update(await readFile(first.binaryPath)).digest('hex'));
  await writeFile(first.binaryPath, 'altered binary');
  const second = await compile();
  assert.equal(second.cacheHit, false);
  assert.notEqual(first.binaryPath, second.binaryPath);
  assert.equal((await compile()).binaryPath, second.binaryPath);

  const link = 'build-repar1';
  await symlink(dirname(second.binaryPath), join(cache, link), 'junction');
  const exact = JSON.parse(await readFile(second.manifestPath, 'utf8'));
  await writeFile(second.manifestPath, JSON.stringify({ ...exact, generation: link }));
  const third = await compile();
  assert.equal(third.cacheHit, false);
  assert.notEqual(third.binaryPath, second.binaryPath);
  assert.notEqual(third.binaryPath, join(cache, link, basename(second.binaryPath)));
  assert.equal((await compile()).cacheHit, true);
  console.log('Windows cache validation rejected mismatched SHA-256 and a directory junction, then rebuilt with csc.exe.');
});

test('Windows launch failure invalidates checksum-valid executable and rebuilds exactly once', { skip: !windows }, async t => {
  const compile = compiler.createCompiler({ cache: join(dir, 'launch-repair') });
  const first = await compile();
  const bytes = Buffer.from('not an executable');
  await writeFile(first.binaryPath, bytes);
  const manifest = JSON.parse(await readFile(first.manifestPath, 'utf8'));
  manifest.binarySha256 = createHash('sha256').update(bytes).digest('hex');
  await writeFile(first.manifestPath, JSON.stringify(manifest));
  assert.equal((await compile()).cacheHit, true);

  const calls = [];
  const overlay = createSupervisor({
    compile: options => { calls.push(options.rebuild); return compile(options); },
    key: 'test-launch-repair-' + process.pid,
  });
  t.after(() => overlay.shutdown());
  const result = await overlay.sync(args);
  assert.equal(result.visible, true);
  assert.equal(result.lastError, null);
  assert.deepEqual(calls, [false, true]);
  const next = await compile();
  assert.ok(next.cacheHit && next.binaryPath !== first.binaryPath);
  await overlay.shutdown();
  await gone(result.overlayPid, 500);
  console.log('Windows rejected an invalid PE at launch; one forced private-cache rebuild restored the overlay.');
});
