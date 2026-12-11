import { test } from 'node:test';
import assert from 'node:assert/strict';
import reconcileModule from '../plugin/lib/reconciler.js';
const { Reconciler, listArgs, unwrapHost } = reconcileModule;

function fakeClock() {
  let now = 10_000, next = 0;
  const jobs = new Map();
  const flush = async () => { for (let i = 0; i < 120; i++) await Promise.resolve(); };
  return {
    now: () => now,
    setTimer(callback, delay) {
      jobs.set(++next, { callback, time: now + delay });
      return next;
    },
    clearTimer: id => jobs.delete(id),
    flush,
    async advance(ms) {
      const target = now + ms;
      await flush();
      for (;;) {
        const upcoming = [...jobs].filter(([, job]) => job.time <= target).sort((a, b) => a[1].time - b[1].time)[0];
        if (!upcoming) break;
        const [id, { callback, time }] = upcoming;
        jobs.delete(id);
        now = time;
        callback();
        await flush();
      }
      now = target;
      await flush();
    },
  };
}
const ok = payload => ({ content: [{ type: 'text', text: JSON.stringify({ ok: true, ...payload }) }] });
const event = (seq, id, phase, dropped = 0, status = 'active') => ({
  type: 'event', name: 'did-task-state-changed', seq, dropped, data: {
    sessionId: id, state: { status, activity: phase === null ? null : { phase, interactionKind: 'permission' } },
  },
});
const runtime = phase => ok({ phase, record_status: 'active' });
const listed = ids => ok({ sessions: ids.map(id => ({ id, status: 'active' })), hasMore: false });

test('cold start applies running snapshot before leaving boot, with exact host arguments', async () => {
  const clock = fakeClock();
  const calls = [];
  const reconciler = new Reconciler({ ...clock, changed() {}, call(tool, args) {
    calls.push([tool, args]);
    return tool === 'list_sessions' ? listed(['busy']) : runtime('running');
  } });
  reconciler.start();
  assert.equal(reconciler.booting, true);
  await clock.flush();
  assert.equal(reconciler.booting, false);
  assert.equal(reconciler.sessions.get('busy').category, 'running');
  assert.deepEqual(calls, [['list_sessions', listArgs], ['get_session_runtime', { session_id: 'busy' }]]);
});

test('live events fence in-flight probes, including deletion and results racing the list', async () => {
  const clock = fakeClock();
  const pending = new Map();
  const reconciler = new Reconciler({ ...clock, changed() {}, call(tool, args) {
    return new Promise(resolve => pending.set(tool === 'list_sessions' ? tool : args.session_id, resolve));
  } });
  const full = reconciler.full();
  await clock.flush();
  reconciler.onEvent(event(1, 'early', 'running'));
  pending.get('list_sessions')(listed(['early', 'late']));
  await clock.flush();
  assert.equal(pending.has('early'), false);
  reconciler.onEvent(event(2, 'late', 'running'));
  reconciler.onEvent(event(3, 'late', null, 0, 'deleted'));
  pending.get('late')(runtime('running'));
  await full;
  assert.deepEqual([...reconciler.sessions.keys()], ['early']);
  assert.equal(reconciler.onEvent(event(2, 'late', 'running')), false);
});

test('dropped updates debounce 3 seconds and fence an older full reconciliation', async () => {
  const clock = fakeClock();
  const pending = [];
  let lists = 0;
  const reconciler = new Reconciler({ ...clock, changed() {}, call(tool) {
    if (tool !== 'list_sessions') return runtime('idle');
    lists++;
    return new Promise(resolve => pending.push(resolve));
  } });
  reconciler.onEvent(event(1, 'stale', 'running'));
  const old = reconciler.full();
  const rejected = assert.rejects(old, { code: 'RECONCILE_SUPERSEDED' });
  await clock.flush();
  reconciler.onEvent(event(2, 'x', 'completed', 1));
  await clock.advance(1000);
  reconciler.onEvent(event(3, 'y', 'completed', 2));
  await clock.advance(2999);
  assert.equal(lists, 1);
  await clock.advance(1);
  assert.equal(lists, 1);
  pending[0](listed(['stale']));
  await rejected;
  await clock.flush();
  assert.equal(lists, 2);
  pending[1](listed([]));
  await clock.flush();
  assert.equal(reconciler.sessions.size, 0);
});

test('HOST_NOT_READY keeps boot closed and recovers with low-frequency backoff', async () => {
  const clock = fakeClock();
  const calls = [];
  const reconciler = new Reconciler({ ...clock, changed() {}, call() {
    calls.push(clock.now());
    return calls.length < 4 ? { ok: false, errorCode: 'HOST_NOT_READY' } : listed([]);
  } });
  reconciler.start();
  await clock.advance(4999);
  assert.equal(reconciler.booting, true);
  await clock.advance(37_000);
  assert.equal(reconciler.booting, true);
  await clock.advance(1);
  assert.equal(reconciler.booting, false);
  assert.deepEqual(calls, [10000, 16000, 28000, 52000]);
});

test('steady state uses only active probes without another full list', async () => {
  const clock = fakeClock();
  let lists = 0, probes = 0;
  const reconciler = new Reconciler({ ...clock, changed() {}, call(tool) {
    if (tool === 'list_sessions') { lists++; return listed([]); }
    probes++;
    return runtime('completed');
  } });
  reconciler.start();
  await clock.flush();
  reconciler.onEvent(event(1, 'still-running', 'running'));
  await clock.flush();
  assert.equal(lists, 1);
  assert.equal(reconciler.sessions.size, 1);
  await clock.advance(120_000);
  assert.equal(lists, 1);
  assert.equal(probes, 1);
  assert.equal(reconciler.sessions.size, 0);
});

test('MCP errors retain the host code and hint', () => {
  const result = { isError: true, content: [{ type: 'text', text:
    '{"ok":false,"errorCode":"HOST_NOT_READY","data":{"hint":"wait for database"}}' }] };
  assert.throws(() => unwrapHost(result), { code: 'HOST_NOT_READY', message: 'wait for database' });
  assert.throws(() => unwrapHost({ content: [{ type: 'text', text: '{' }] }), { code: 'HOST_RESPONSE_ERROR' });
});

test('known task 26 is independently probed and early history pages are followed', async () => {
  const clock = fakeClock();
  const calls = [];
  const firstPage = Array.from({ length: 25 }, (_, index) => ({ id: 'history-' + index, status: 'active' }));
  const reconciler = new Reconciler({ ...clock, changed() {}, call(tool, args) {
    calls.push([tool, args]);
    if (tool === 'get_session_runtime') return runtime(args.session_id === 'task-26' ? 'running' : 'completed');
    if (!args.cursor) return ok({ sessions: firstPage, hasMore: true, nextCursor: 'page-2' });
    return ok({ sessions: [{ id: 'on-page-2', status: 'active' }], hasMore: false, nextCursor: null });
  } });
  reconciler.onEvent(event(1, 'task-26', 'running'));
  const full = reconciler.full();
  await clock.flush();
  assert.ok(calls.some(([tool, args]) => tool === 'get_session_runtime' && args.session_id === 'task-26'));
  await clock.advance(3000);
  await full;
  assert.ok(calls.some(([tool, args]) => tool === 'list_sessions' && args.cursor === 'page-2'));
  assert.ok(calls.some(([tool, args]) => tool === 'get_session_runtime' && args.session_id === 'on-page-2'));
  assert.deepEqual([...reconciler.sessions.keys()], ['task-26']);
  assert.equal(reconciler.uncertain, false);
});

test('status-only active event preserves the first in-flight running phase', async () => {
  const clock = fakeClock();
  let resolveProbe;
  const reconciler = new Reconciler({ ...clock, changed() {}, call(tool) {
    return tool === 'list_sessions' ? listed(['task']) : new Promise(resolve => { resolveProbe = resolve; });
  } });
  const full = reconciler.full();
  await clock.flush();
  assert.equal(typeof resolveProbe, 'function');
  reconciler.onEvent({ ...event(1, 'task', null), data: { sessionId: 'task', state: { status: 'active' } } });
  resolveProbe(runtime('running'));
  await full;
  assert.equal(reconciler.sessions.get('task').category, 'running');
  assert.equal(reconciler.sessions.size, 1);
});

test('a failed later page stays uncertain and retries the same cursor without repeating accepted pages', async () => {
  const clock = fakeClock();
  const calls = [];
  const probes = [];
  const reconciler = new Reconciler({ ...clock, changed() {}, call(tool, args) {
    if (tool === 'get_session_runtime') {
      probes.push(args.session_id);
      return runtime('running');
    }
    calls.push([clock.now(), args.cursor]);
    if (calls.length === 2) return { ok: false, errorCode: 'INTERNAL' };
    if (args.cursor) return listed([]);
    return ok({ sessions: [{ id: 'page-one', status: 'active' }], hasMore: true, nextCursor: 'page-2' });
  } });
  reconciler.onEvent(event(1, 'known', 'running'));
  const outcome = reconciler.full();
  await clock.advance(3000);
  assert.deepEqual(probes, ['known']);
  assert.equal(reconciler.sessions.get('known').category, 'running');
  assert.equal(reconciler.uncertain, true);
  assert.equal(reconciler.booting, true);
  await clock.advance(6000);
  await outcome;
  assert.deepEqual(calls, [[10000, undefined], [13000, 'page-2'], [19000, 'page-2']]);
  assert.deepEqual(probes, ['known', 'page-one']);
  assert.equal(reconciler.sessions.get('page-one').category, 'running');
  assert.equal(reconciler.uncertain, false);
  reconciler.dispose();
});

test('a host-rejected cursor resets the scan even when the fallback page looks terminal', async () => {
  const clock = fakeClock();
  const calls = [];
  const reconciler = new Reconciler({ ...clock, changed() {}, call(tool, args) {
    assert.equal(tool, 'list_sessions');
    calls.push(args.cursor);
    if (calls.length === 1) return ok({ sessions: [], hasMore: true, nextCursor: 'invalid' });
    if (args.cursor) return ok({ sessions: [], hasMore: false, warning: 'INVALID_CURSOR_FALLBACK_TO_FIRST_PAGE' });
    return listed([]);
  } });
  const outcome = assert.rejects(reconciler.full(), { code: 'INVALID_CURSOR' });
  await clock.advance(3000);
  await outcome;
  assert.equal(reconciler.uncertain, true);
  await clock.advance(6000);
  assert.deepEqual(calls, [undefined, 'invalid', undefined]);
  assert.equal(reconciler.uncertain, false);
  reconciler.dispose();
});

test('manual refresh, pages, dropped events and recovery share one list budget', async () => {
  const clock = fakeClock();
  const historyCalls = [];
  const reconciler = new Reconciler({ ...clock, changed() {}, call(tool, args) {
    assert.equal(tool, 'list_sessions');
    historyCalls.push([clock.now(), args.cursor]);
    if (historyCalls.length === 1) return { ok: false, errorCode: 'INTERNAL' };
    if (historyCalls.length === 2) return ok({ sessions: [], hasMore: true, nextCursor: 'next' });
    return ok({ sessions: [], hasMore: false });
  } });
  reconciler.start();
  await clock.flush();
  const waits = [];
  for (let seq = 1; seq <= 8; seq++) {
    reconciler.onEvent(event(seq, 'noop', 'completed', 1));
    for (let n = 0; n < 12; n++) waits.push(reconciler.full());
    await clock.advance(500);
  }
  assert.equal(historyCalls.length, 1);
  assert.ok(waits.every(wait => wait === waits[0]));
  await clock.advance(2500);
  assert.deepEqual(historyCalls.map(([time]) => time), [10000, 16500]);
  for (let n = 0; n < 10; n++) waits.push(reconciler.full());
  await clock.advance(3000);
  await Promise.all(waits);
  assert.deepEqual(historyCalls, [[10000, undefined], [16500, undefined], [19500, 'next']]);
  for (const [time] of historyCalls) assert.ok(historyCalls.filter(([at]) => at >= time && at < time + 10_000).length < 6);
  assert.equal(reconciler.uncertain, false);
  reconciler.dispose();
});

test('dropped after the first batch discards the old cursor and preserves a newer live running task', async () => {
  const clock = fakeClock();
  const cursors = [];
  let stalePage, activeProbe;
  const reconciler = new Reconciler({ ...clock, changed() {}, call(tool, args) {
    if (tool === 'get_session_runtime') {
      assert.equal(args.session_id, 'live-task');
      return new Promise(resolve => { activeProbe = resolve; });
    }
    cursors.push(args.cursor);
    if (cursors.length === 7) return new Promise(resolve => { stalePage = resolve; });
    if (cursors.length > 7) return listed([]);
    return ok({ sessions: [], hasMore: true, nextCursor: 'page-' + (cursors.length + 1) });
  } });
  const original = assert.rejects(reconciler.full(), { code: 'RECONCILE_SUPERSEDED' });
  await clock.advance(18_000);
  assert.equal(cursors.at(-1), 'page-7');
  reconciler.onEvent(event(1, 'live-task', 'running', 2));
  assert.equal(reconciler.sessions.get('live-task').category, 'running');
  stalePage(listed(['superseded']));
  await original;
  await clock.advance(2999);
  assert.equal(cursors.length, 7);
  await clock.advance(1);
  assert.equal(cursors.length, 8);
  assert.equal(cursors.at(-1), undefined);
  reconciler.onEvent(event(2, 'live-task', 'running'));
  activeProbe(runtime('completed'));
  await clock.flush();
  assert.deepEqual([...reconciler.sessions.keys()], ['live-task']);
  assert.equal(reconciler.sessions.get('live-task').category, 'running');
  assert.equal(reconciler.booting, false);
  assert.equal(reconciler.uncertain, false);
  reconciler.dispose();
});

test('batch probes are retained through the last page and a later live terminal event still wins', async () => {
  const clock = fakeClock();
  const probes = [];
  const reconciler = new Reconciler({ ...clock, changed() {}, call(tool, args) {
    if (tool === 'get_session_runtime') {
      probes.push(args.session_id);
      return runtime('running');
    }
    if (!args.cursor) return ok({ sessions: ['still-running', 'ends'].map(id => ({ id, status: 'active' })),
      hasMore: true, nextCursor: '2' });
    if (args.cursor === '7') return listed([]);
    return ok({ sessions: [], hasMore: true, nextCursor: String(Number(args.cursor) + 1) });
  } });
  const full = reconciler.full();
  await clock.advance(15_000);
  assert.deepEqual(probes, ['still-running', 'ends']);
  assert.equal(reconciler.booting, true);
  assert.equal(reconciler.sessions.size, 0);
  reconciler.onEvent(event(1, 'ends', null, 0, 'archived'));
  await clock.advance(3000);
  await full;
  assert.deepEqual([...reconciler.sessions.keys()], ['still-running']);
  assert.equal(reconciler.uncertain, false);
  reconciler.dispose();
});
