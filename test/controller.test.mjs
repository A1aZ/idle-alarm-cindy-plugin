import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import controller from '../plugin/lib/controller.js';

test('terminal tool frames surface Worker domain failures and invalid requested durations', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ graceSeconds: 30 }));
  const messages = [];
  const frames = [];
  const runtime = controller.start({
    host: { call: async () => ({ ok: true, sessions: [], hasMore: false }) },
    node: { request: async ({ method, params }) => {
      frames.push([method, params]);
      return { ok: true, result: method === 'overlay/prewarm' || !params.active ? { ok: true } :
        { ok: false, errorCode: 'MAC_SWIFT_UNAVAILABLE', message: 'Install swiftc.' } };
    } },
    request: async () => ({ ok: true, context: { uiLocale: 'en' } }),
    send: async message => messages.push(message),
  }, { postMessage() {} });
  t.after(() => runtime.dispose());

  await runtime.onHostMessage({
    type: 'tool-call', callId: 'test', tool: 'idle_alarm_control', args: { action: 'test' },
  });
  await runtime.onHostMessage({
    type: 'tool-call', callId: 'invalid', tool: 'idle_alarm_control', args: { action: 'test', testSeconds: -1 },
  });
  assert.deepEqual(messages[0], { type: 'tool-result', callId: 'test', ok: false,
    errorCode: 'MAC_SWIFT_UNAVAILABLE', message: 'Install swiftc.' });
  assert.equal(messages[1].ok, false);
  assert.equal(messages[1].errorCode, 'INVALID_ARGS');
  assert.ok(frames.some(([method, params]) => method === 'overlay/sync' && params.active));
  assert.ok(frames.some(([method, params]) => method === 'overlay/sync' && !params.active));
});

test('preview countdown starts at the visibility acknowledgement after a slow launch', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 100_000 });
  t.mock.method(globalThis, 'fetch', async () => Response.json({ graceSeconds: 30 }));
  let show, last;
  const runtime = controller.start({
    host: { call: async () => ({ ok: true, sessions: [], hasMore: false }) },
    node: { request: async ({ method, params }) => {
      if (method !== 'overlay/sync' || !params.active) return { ok: true, result: { ok: true } };
      return new Promise(resolve => {
        show = () => resolve({ ok: true, result: { ok: true, visible: true, overlayRunning: true } });
      });
    } },
    request: async () => ({ ok: true, context: { uiLocale: 'en' } }),
    send: async message => { last = message; },
  }, { postMessage() {} });
  t.after(() => runtime.dispose());
  const preview = runtime.onHostMessage({
    type: 'tool-call', callId: 'preview', tool: 'idle_alarm_control', args: { action: 'test' },
  });
  for (let i = 0; i < 50 && !show; i++) await Promise.resolve();
  assert.equal(typeof show, 'function');
  t.mock.timers.tick(6000);
  show();
  await preview;
  assert.equal(last.ok, true);
  assert.equal(last.result.status.testPreviewUntilMs, Date.now() + 5000);
  assert.equal(last.result.status.visible, true);
});

const emptyList = args => args.device === 'all'
  ? { ok: true, groups: [] }
  : { ok: true, sessions: [], hasMore: false };

function harness(t, { list = async (_tool, args) => emptyList(args) } = {}) {
  const frames = [];
  let terminal;
  let visible = false;
  const runtime = controller.start({
    host: { call: (_server, tool, args) => list(tool, args) },
    node: { request: async ({ method, params }) => {
      frames.push([method, params]);
      if (method === 'overlay/sync') visible = params.active;
      return { ok: true, result: { ok: true, visible } };
    } },
    request: async () => ({ ok: true, context: { uiLocale: 'en' } }),
    send: async frame => { terminal = frame; },
  }, { postMessage() {} });
  t.after(() => runtime.dispose());
  return {
    frames,
    async send(args) {
      await runtime.onHostMessage({ type: 'tool-call', callId: 'regression',
        tool: args ? 'idle_alarm_control' : 'idle_alarm_status', args });
      return terminal;
    },
  };
}

test('the alarm stays dark for a remote provisioning task and scope changes update status and the overlay', async t => {
  const origin = 200_000;
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: origin });
  t.mock.method(performance, 'now', () => Date.now() - origin);
  let disk = { schemaVersion: 1, graceSeconds: 0, waitingCountsAsIdle: false };
  t.mock.method(globalThis, 'fetch', async (_url, { method, body }) => {
    if (method !== 'PUT') return Response.json(disk);
    disk = JSON.parse(body);
    return new Response(null, { status: 204 });
  });
  let allowRemote;
  let remotePhase = 'provisioning';
  const device = harness(t, { list: async (tool, args) => {
    if (tool === 'list_sessions' && args.device === 'all') {
      return new Promise(resolve => {
        allowRemote = () => resolve({ ok: true, groups: [{
          deviceId: 'peer', ok: true, available: true, local: false, hasMore: false, nextCursor: null,
          sessions: [{ id: 'peer::teammate-task', status: 'active' }],
        }] });
      });
    }
    if (tool === 'list_sessions') return emptyList(args);
    return { ok: true, phase: remotePhase, record_status: 'active' };
  } });
  await settle();
  let state = (await device.send()).result.status;
  assert.equal(state.taskScope, 'all-devices');
  assert.equal(state.reconcileUncertain, false);
  assert.equal(state.remoteChecking, true);
  assert.equal(state.overlayActive, false);
  allowRemote();
  await settle();
  state = (await device.send()).result.status;
  assert.deepEqual([state.localRunningCount, state.remoteRunningCount, state.remoteWaitingCount], [0, 1, 0]);
  assert.equal(state.baseState, 'working');
  assert.ok(!device.frames.some(([, params]) => params.active));

  state = (await device.send({ action: 'enable', taskScope: 'local-only' })).result.status;
  assert.equal(disk.taskScope, 'local-only');
  assert.equal(state.taskScope, 'local-only');
  assert.equal(state.remoteRunningCount, 0);
  assert.equal(state.overlayActive, true);

  remotePhase = 'waiting-permission';
  t.mock.timers.tick(3000);
  await device.send({ action: 'enable', taskScope: 'all-devices' });
  allowRemote();
  await settle();
  state = (await device.send()).result.status;
  assert.equal(state.remoteWaitingCount, 1);
  assert.equal(state.overlayActive, false);
  state = (await device.send({ action: 'enable', waitingCountsAsIdle: true })).result.status;
  assert.equal(state.remoteWaitingCount, 1);
  assert.equal(state.overlayActive, true);
});

test('a single timeout for a known remote task outside the list does not start the alarm', async t => {
  const origin = 200_000;
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: origin });
  t.mock.method(performance, 'now', () => Date.now() - origin);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ graceSeconds: 4 }));
  let passes = 0;
  const device = harness(t, { list: async (tool, args) => {
    if (tool === 'list_sessions' && args.device === 'local') return emptyList(args);
    if (tool === 'list_sessions') return { ok: true, groups: [{
      deviceId: 'peer', ok: true, available: true, local: false, hasMore: false, nextCursor: null,
      sessions: ++passes === 1 ? [{ id: 'peer::long-task', status: 'active' }] : [],
    }] };
    assert.equal(args.session_id, 'peer::long-task');
    if (passes === 2) return new Promise(() => {});
    return { ok: true, phase: passes === 1 ? 'running' : 'completed', record_status: 'active' };
  } });
  const advance = async ms => { t.mock.timers.tick(ms); await settle(); };
  await settle();
  assert.equal((await device.send()).result.status.remoteRunningCount, 1);
  await advance(25_000);
  await advance(4500);
  await advance(4000);
  let state = (await device.send()).result.status;
  assert.equal(state.remoteRunningCount, 1);
  assert.equal(state.remoteDiscovery.partial, true);
  assert.equal(state.overlayActive, false);
  assert.ok(!device.frames.some(([, params]) => params.active));

  await advance(21_000);
  state = (await device.send()).result.status;
  assert.equal(state.remoteRunningCount, 0);
  assert.equal(state.baseState, 'grace');
  await advance(4000);
  assert.equal((await device.send()).result.status.overlayActive, true);
});

test('remote polling pauses while snoozed or disabled and resumes when the snooze expires', async t => {
  const origin = 200_000;
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: origin });
  t.mock.method(performance, 'now', () => Date.now() - origin);
  let disk = { graceSeconds: 30 };
  t.mock.method(globalThis, 'fetch', async (_url, { method, body }) => {
    if (method !== 'PUT') return Response.json(disk);
    disk = JSON.parse(body);
    return new Response(null, { status: 204 });
  });
  let remoteLists = 0;
  const device = harness(t, { list: async (_tool, args) => {
    if (args.device === 'all') remoteLists++;
    return emptyList(args);
  } });
  await settle();
  assert.equal(remoteLists, 1);
  let state = (await device.send({ action: 'snooze', snoozeMinutes: 1 })).result.status;
  assert.equal(state.remoteMonitoring, false);
  t.mock.timers.tick(59_999);
  await settle();
  assert.equal(remoteLists, 1);
  t.mock.timers.tick(1);
  await settle();
  assert.equal(remoteLists, 2);
  state = (await device.send()).result.status;
  assert.equal(state.remoteMonitoring, true);
  assert.equal(state.baseState, 'alarming');
  state = (await device.send({ action: 'disable' })).result.status;
  assert.equal(state.remoteMonitoring, false);
  t.mock.timers.tick(60_000);
  await settle();
  assert.equal(remoteLists, 2);
  await device.send({ action: 'enable' });
  await settle();
  assert.equal(remoteLists, 3);
  assert.equal((await device.send()).result.status.baseState, 'alarming');
});

test('initial KV HTTP, JSON and transport failures leave config unloaded and the overlay off', async t => {
  for (const [label, badRead] of [
    ['HTTP', () => new Response(null, { status: 503 })],
    ['JSON', () => new Response('{invalid-json')],
    ['transport', () => { throw new Error('Offline'); }],
  ]) {
    await t.test(label, async sub => {
      sub.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 200_000 });
      let reads = 0;
      sub.mock.method(globalThis, 'fetch', async () => ++reads === 1
        ? badRead() : Response.json({ enabled: false, graceSeconds: 0 }));
      const device = harness(sub);
      const failed = await device.send();
      assert.equal(failed.result.status.configLoaded, false);
      assert.equal(failed.result.status.baseState, 'booting');
      assert.equal(failed.result.status.configError.code, 'KV_ERROR');
      assert.equal(device.frames[0][0], 'overlay/sync');
      assert.equal(device.frames[0][1].active, false);
      assert.equal((await device.send({ action: 'test' })).errorCode, 'KV_ERROR');
      sub.mock.timers.tick(2999);
      assert.equal(reads, 1);
      assert.ok(device.frames.every(([, params]) => params.active !== true));
      sub.mock.timers.tick(1);
      const recovered = await device.send();
      assert.equal(reads, 2);
      assert.equal(recovered.result.status.configLoaded, true);
      assert.equal(recovered.result.status.baseState, 'disabled');
      assert.ok(device.frames.every(([, params]) => params.active !== true));
    });
  }
});

test('initial list INTERNAL with zero grace cannot produce an idle alarm', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 200_000 });
  t.mock.method(globalThis, 'fetch', async () => Response.json({ graceSeconds: 0, taskScope: 'local-only' }));
  let lists = 0;
  const device = harness(t, { list: async () => { lists++; return { ok: false, errorCode: 'INTERNAL' }; } });
  let result = await device.send();
  assert.equal(result.result.status.configLoaded, true);
  assert.equal(result.result.status.reconcileUncertain, true);
  assert.equal(result.result.status.reconcileError.code, 'INTERNAL');
  t.mock.timers.tick(5500);
  result = await device.send();
  assert.equal(result.result.status.baseState, 'booting');
  assert.equal(result.result.status.overlayActive, false);
  assert.ok(device.frames.every(([, params]) => params.active !== true));
  assert.equal(lists, 1);
});

test('failed disable plus visual settings attempts exactly one PUT and leaves both unchanged', async t => {
  let disk = { schemaVersion: 1, enabled: true, visualMode: 'vignette', intensity: 23, graceSeconds: 30 };
  const writes = [];
  let refuse = true;
  t.mock.method(globalThis, 'fetch', async (_url, { method, body }) => {
    if (method !== 'PUT') return Response.json(disk);
    writes.push(JSON.parse(body));
    if (refuse) return new Response(null, { status: 503 });
    disk = writes.at(-1);
    return new Response(null, { status: 204 });
  });
  const device = harness(t);
  const original = { ...disk };
  const command = { action: 'disable', visualMode: 'fullscreen' };
  assert.equal((await device.send(command)).errorCode, 'KV_ERROR');
  assert.equal(writes.length, 1);
  assert.deepEqual(disk, original);
  assert.equal(writes[0].visualMode, 'fullscreen');
  assert.equal(writes[0].enabled, false);
  let status = (await device.send()).result;
  assert.equal(status.config.visualMode, 'vignette');
  assert.equal(status.config.enabled, true);
  refuse = false;
  assert.equal((await device.send(command)).ok, true);
  assert.equal(writes.length, 2);
  status = (await device.send()).result;
  assert.equal(status.config.visualMode, 'fullscreen');
  assert.equal(status.config.enabled, false);
  assert.equal(status.config.intensity, 23);
});

function longHistory(t, { lastPage } = {}) {
  const origin = 300_000;
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: origin });
  t.mock.method(performance, 'now', () => Date.now() - origin);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ enabled: true, graceSeconds: 0, taskScope: 'local-only' }));
  const calls = [];
  const device = harness(t, { list: async (tool, args) => {
    assert.equal(tool, 'list_sessions', 'Archived tasks must not be probed as active.');
    const page = args.cursor ? Number(args.cursor.slice(5)) : 1;
    calls.push({ page, time: Date.now() });
    if (page === 7 && lastPage) await lastPage;
    const sessions = Array.from({ length: page === 7 ? 1 : 100 }, (_, index) => ({
      id: 'history-' + page + '-' + index, status: 'archived',
    }));
    return { ok: true, sessions, hasMore: page < 7, nextCursor: page < 7 ? 'page-' + (page + 1) : null };
  } });
  return {
    ...device, calls,
    async advance(ms) { t.mock.timers.tick(ms); await settle(); },
  };
}

test('601 archived tasks complete all seven pages before a zero-grace alarm turns on', async t => {
  const device = longHistory(t);
  await settle();
  for (let index = 0; index < 5; index++) await device.advance(3000);
  const before = (await device.send()).result.status;
  assert.deepEqual(device.calls.map(call => call.page), [1, 2, 3, 4, 5, 6]);
  assert.equal(before.configLoaded, true);
  assert.equal(before.baseState, 'booting');
  assert.equal(before.reconcileUncertain, true);
  assert.ok(!device.frames.some(([, params]) => params.active));
  await device.advance(3000);
  const after = (await device.send()).result.status;
  assert.deepEqual(device.calls.map(call => call.page), [1, 2, 3, 4, 5, 6, 7]);
  assert.ok(device.calls.slice(1).every(({ time }, index) => time - device.calls[index].time >= 3000));
  assert.equal(after.reconcileUncertain, false);
  assert.equal(after.baseState, 'alarming');
  assert.equal(after.runningCount, 0);
  assert.equal(after.visible, true);
  assert.ok(device.frames.some(([method, params]) => method === 'overlay/sync' && params.reason === 'alarm'));
});

test('a five-second explicit preview works between batches and returns to dark while still booting', async t => {
  let allowLastPage;
  const lastPage = new Promise(resolve => { allowLastPage = resolve; });
  const device = longHistory(t, { lastPage });
  await settle();
  for (let index = 0; index < 5; index++) await device.advance(3000);
  assert.equal(device.calls.at(-1).page, 6);
  let response;
  const preview = device.send({ action: 'test' }).then(result => { response = result; });
  await settle();
  assert.equal(response?.ok, true, 'Preview must reply while page seven has not even started.');
  await preview;
  assert.equal(response.result.status.visible, true);
  assert.equal(response.result.status.baseState, 'booting');
  assert.equal(response.result.status.reconcileUncertain, true);
  assert.equal(response.result.status.testPreviewUntilMs, Date.now() + 5000);
  assert.ok(device.frames.some(([, params]) => params.reason === 'test' && params.active));
  await device.advance(3000);
  assert.equal(device.calls.at(-1).page, 7);
  await device.advance(1999);
  assert.equal((await device.send()).result.status.visible, true);
  await device.advance(1);
  const ended = (await device.send()).result.status;
  assert.equal(ended.visible, false);
  assert.equal(ended.isTesting, false);
  assert.equal(ended.baseState, 'booting');
  assert.equal(ended.reconcileUncertain, true);
  assert.ok(!device.frames.some(([, params]) => params.reason === 'alarm'));
  allowLastPage();
  await settle();
  assert.equal((await device.send()).result.status.baseState, 'alarming');
});
