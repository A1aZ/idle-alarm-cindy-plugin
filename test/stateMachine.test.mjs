import { test } from 'node:test';
import assert from 'node:assert/strict';
import stateModule from '../plugin/lib/state-machine.js';
const { AlarmState, classify } = stateModule;

const active = (...categories) => new Map(categories.map((category, id) => [id, { category }]));
const set = (machine, patch) => machine.configure({ ...machine.config, ...patch }, machine.config);

test('boot guard and grace debounce zero running tasks', () => {
  const alarm = new AlarmState();
  const state = (now, ...categories) => alarm.update(active(...categories), now);
  assert.equal(state(100).baseState, 'booting');
  assert.equal(state(200).overlay.active, false);
  alarm.booting = false;
  assert.equal(state(300, 'running').baseState, 'working');
  assert.equal(state(500).graceUntilMs, 4500);
  assert.equal(state(4499, 'running').baseState, 'working');
  assert.equal(state(4600).graceUntilMs, 8600);
  assert.equal(state(8600).baseState, 'alarming');
  assert.equal(state(8610, 'running').overlay.active, false);
});

test('waiting is idle by default and changing that setting applies immediately', () => {
  const alarm = new AlarmState();
  alarm.booting = false;
  const waiting = active('waiting');
  assert.equal(alarm.update(waiting, 0).baseState, 'grace');
  assert.equal(alarm.update(waiting, 4000).baseState, 'alarming');
  set(alarm, { waitingCountsAsIdle: false });
  assert.equal(alarm.update(waiting, 4100).baseState, 'working');
  set(alarm, { waitingCountsAsIdle: true });
  const state = alarm.update(waiting, 4200);
  assert.equal(state.baseState, 'alarming');
  assert.deepEqual([state.runningCount, state.waitingCount, state.busyCount], [0, 1, 0]);
});

test('activity phases and record deletion/archival map without checking unrelated host fields', () => {
  for (const phase of ['completed', 'error', 'idle', 'future']) assert.equal(classify('active', { phase }), null);
  assert.equal(classify('active', null), null);
  for (const phase of ['running', 'provisioning', 'needs-interaction', 'waiting-permission', 'waiting-answer']) {
    for (const status of ['archived', 'deleted']) assert.equal(classify(status, { phase }), null);
  }
  for (const phase of ['running', 'provisioning']) assert.equal(classify('active', { phase }), 'running');
  for (const phase of ['waiting-permission', 'waiting-answer']) assert.equal(classify('active', { phase }), 'waiting');
  for (const kind of ['permission', 'ask_user_question', 'plan_review', 'plugin_setup', 'input_handoff', undefined]) {
    assert.equal(classify('active', { phase: 'needs-interaction', interactionKind: kind }), 'waiting');
  }
});

test('five-second previews overlay working, disabled, snoozed, grace, and alarming states', () => {
  for (const base of ['working', 'disabled', 'snoozed', 'grace', 'alarming']) {
    const alarm = new AlarmState();
    alarm.booting = false;
    const sessions = active(...base === 'working' ? ['running'] : []);
    if (base === 'disabled') set(alarm, { enabled: false });
    if (base === 'snoozed') set(alarm, { snoozeUntilMs: 1_800_000 });
    if (base === 'alarming') set(alarm, { graceSeconds: 0 });
    if (base === 'grace') set(alarm, { graceSeconds: 30 });
    assert.equal(alarm.update(sessions, 100).baseState, base);
    alarm.startTest(5, 200);
    const during = alarm.update(sessions, 5199);
    assert.equal(during.baseState, base);
    assert.equal(during.isTesting, true);
    assert.equal(during.overlay.reason, 'test');
    assert.equal(during.testPreviewUntilMs, 5200);
    const after = alarm.update(sessions, 5200);
    assert.equal(after.baseState, base);
    assert.equal(after.isTesting, false);
    assert.equal(after.overlay.active, base === 'alarming');
  }
});

test('explicit disable and snooze cancel preview, then enable or resume immediately', () => {
  const alarm = new AlarmState();
  alarm.booting = false;
  const state = now => alarm.update(active(), now);
  state(0);
  alarm.startTest(5, 200);
  set(alarm, { enabled: false });
  assert.equal(state(201).overlay.immediateStop, true);
  set(alarm, { enabled: true });
  assert.equal(state(202).baseState, 'alarming');
  alarm.startTest(5, 203);
  set(alarm, { snoozeUntilMs: 1_800_204 });
  assert.equal(state(204).overlay.reason, 'snoozed');
  assert.equal(state(1_800_203).overlay.active, false);
  assert.equal(state(1_800_204).baseState, 'alarming');
  set(alarm, { snoozeUntilMs: 3_000_000 });
  state(2_000_000);
  set(alarm, { snoozeUntilMs: null });
  assert.equal(state(2_000_100).baseState, 'alarming');
});
