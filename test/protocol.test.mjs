import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { once } from 'node:events';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import worker from '../plugin/node/worker.cjs';
import supervisor from '../plugin/node/overlay-supervisor.cjs';
import compiler from '../plugin/node/compiler.cjs';

test('JSONL accepts split and adjacent frames and tolerates invalid lines', async () => {
  const input = new PassThrough();
  const seen = [];
  const reader = supervisor.attachJsonLines(input, frame => seen.push(frame));
  const end = once(reader, 'close');
  input.write('garbage\n{}\n{"type":"rea');
  input.end('dy"}\r\nnull\n[]\n{"type":"state"}\n');
  await end;
  assert.deepEqual(seen, [{}, { type: 'ready' }, { type: 'state' }]);
});

test('JSON-RPC handles expected methods, notifications, invalid requests and domain failures', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const frames = [];
  const stream = supervisor.attachJsonLines(output, reply => frames.push(reply));
  const { reader } = worker.runRpc({ input, output, overlay: {
    async prewarm() { throw Object.assign(new Error('build unavailable'), { code: 'MAC_SWIFT_UNAVAILABLE' }); },
    status: () => ({ ok: true, visible: false }),
    sync: params => ({ ok: true, params }),
    async shutdown() {},
  }});
  const framesIn = [
    { id: 1, method: 'overlay/status' },
    { jsonrpc: '2.0', id: 2, method: 'unknown' },
    { jsonrpc: '2.0', id: 3, method: 'overlay/status', params: [] },
    { jsonrpc: '2.0', id: 4, method: 'overlay/prewarm' },
    { jsonrpc: '2.0', id: 5, method: 'overlay/sync', params: {
      active: true, reason: 'test', visualMode: 'vignette', intensity: 500, breathPeriodSec: 0,
      displayScope: 'all-displays',
    } },
    { jsonrpc: '2.0', id: 6, method: 'overlay/sync' },
    { jsonrpc: '2.0', id: 7, method: 'overlay/stop', params: { immediate: true } },
    { jsonrpc: '2.0', method: 'overlay/status' },
  ];
  input.end(framesIn.map(item => JSON.stringify(item)).join('\n') + '\n');
  await setImmediate();
  output.end();
  assert.equal(reader.closed, true);
  stream.close();
  const byId = new Map(frames.map(frame => [frame.id, frame]));
  assert.equal(frames.length, 7);
  assert.equal(byId.get(null).error.code, -32600);
  assert.equal(byId.get(2).error.code, -32601);
  assert.equal(byId.get(3).error.code, -32602);
  assert.equal(byId.get(4).result.errorCode, 'MAC_SWIFT_UNAVAILABLE');
  assert.equal(byId.get(4).result.ok, false);
  assert.equal(byId.get(5).result.params.intensity, 100);
  assert.equal(byId.get(5).result.params.breathPeriodSec, 0.8);
  assert.equal(byId.get(6).result.errorCode, 'INVALID_ARGS');
  assert.deepEqual(byId.get(7).result, { ok: true });
});

test('missing macOS compiler stops after quiet xcode-select probe', async () => {
  const calls = [];
  await assert.rejects(compiler.findCompiler('darwin', async (command, args) => {
    calls.push([command, args]);
    throw new Error('no developer directory');
  }), { code: 'MAC_SWIFT_UNAVAILABLE', message: /xcode-select --install/ });
  assert.deepEqual(calls, [['/usr/bin/xcode-select', ['-p']]]);
});

test('direct swiftc compilation receives the active macOS SDK', async t => {
  const cache = await mkdtemp(join(await realpath(tmpdir()), 'idle-alarm-sdk-'));
  t.after(() => rm(cache, { recursive: true, force: true }));
  const developer = join(cache, 'Developer');
  const tools = join(developer, 'usr', 'bin');
  await mkdir(tools, { recursive: true });
  await writeFile(join(tools, 'swiftc'), '');
  const swift = process.execPath;
  const sdk = join(cache, 'Test SDK.sdk');
  const run = async (command, args) => {
    if (command === '/usr/bin/xcode-select') return { stdout: developer };
    if (command === swift) {
      assert.deepEqual(args.slice(0, 3), ['-O', '-sdk', sdk]);
      await writeFile(args[args.indexOf('-o') + 1], 'test-binary');
      return { stdout: '', stderr: '' };
    }
    assert.equal(command, '/usr/bin/xcrun');
    if (args[0] === '--find') return { stdout: swift };
    assert.deepEqual(args, ['--sdk', 'macosx', '--show-sdk-path']);
    return { stdout: sdk + '\n' };
  };
  const compile = compiler.createCompiler({ platform: 'darwin', cache, run });
  assert.equal((await compile()).cacheHit, false);
});
