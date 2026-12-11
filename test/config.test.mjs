import { test } from 'node:test';
import assert from 'node:assert/strict';
import configModule from '../plugin/lib/config.js';
const { createConfigStore, defaults, normalizeConfig, parsePatch } = configModule;

test('missing, legacy and malformed values get safe defaults', () => {
  assert.deepEqual(normalizeConfig(null, 100), defaults);
  assert.deepEqual(normalizeConfig({
    schemaVersion: 5, snoozeUntilMs: 100, visualMode: 'other', intensity: NaN,
    enabled: 'false', displayScope: 8, waitingCountsAsIdle: 1, taskScope: 'unknown',
  }, 100), defaults);
  assert.equal(normalizeConfig({ snoozeUntilMs: 101 }, 100).snoozeUntilMs, 101);
  assert.equal(normalizeConfig({ snoozeUntilMs: 101.2 }, 100).snoozeUntilMs, null);
  const legacy = normalizeConfig({ schemaVersion: 1, visualMode: 'fullscreen', enabled: false }, 100);
  assert.deepEqual(legacy, { ...defaults, visualMode: 'fullscreen', enabled: false, taskScope: 'all-devices' });
  assert.equal(normalizeConfig({ taskScope: 'local-only' }, 100).taskScope, 'local-only');
});

test('number preferences clamp and quantize independently', () => {
  const config = normalizeConfig({ intensity: -25, breathPeriodSec: 3.456, graceSeconds: 31 });
  assert.equal(config.intensity, 10);
  assert.equal(config.breathPeriodSec, 3.5);
  assert.equal(config.graceSeconds, 30);
  assert.equal(normalizeConfig({ breathPeriodSec: 0.2 }).breathPeriodSec, 0.8);
  assert.equal(normalizeConfig({ breathPeriodSec: 8 }).breathPeriodSec, 6);
});

test('patch validation rejects multiple, structural and invalid fields', () => {
  for (const patch of [[], {}, { enabled: false, intensity: 20 }, { schemaVersion: 8 },
    { intensity: '85' }, { displayScope: 'unknown' }, { taskScope: 'remote-only' }, { snoozeUntilMs: 1.5 }, { toString: 1 }]) {
    assert.throws(() => parsePatch(patch), { code: 'INVALID_ARGS' });
  }
  assert.deepEqual(parsePatch({ snoozeUntilMs: null }), { snoozeUntilMs: null });
  assert.deepEqual(parsePatch({ taskScope: 'local-only' }), { taskScope: 'local-only' });
});

test('serialized patches merge latest persisted fields and recover after a failed write', async () => {
  let disk = { ...defaults, waitingCountsAsIdle: false };
  const snapshots = [];
  const store = createConfigStore({
    read: async () => ({ ...disk }),
    write: async next => {
      await Promise.resolve();
      if (next.intensity === 70) throw new Error('KV write failed');
      disk = next;
    },
    onChanged: (next, previous) => snapshots.push([next, previous]),
  });
  await store.load();
  const writes = await Promise.allSettled([
    store.patch({ intensity: 80 }), store.patch({ intensity: 70 }),
    store.patch({ visualMode: 'fullscreen' }), store.patch({ enabled: false }),
  ]);
  assert.deepEqual(writes.map(result => result.status), ['fulfilled', 'rejected', 'fulfilled', 'fulfilled']);
  assert.deepEqual(disk, { ...defaults, intensity: 80, visualMode: 'fullscreen', enabled: false, waitingCountsAsIdle: false });
  assert.equal(snapshots.length, 3);
  assert.equal(snapshots[2][1].enabled, true);
});

test('contradictory empty GET cannot reset disabled, brightness or snooze preferences', async () => {
  const original = { ...defaults, enabled: false, intensity: 23, snoozeUntilMs: 120_000 };
  let disk = original;
  let replies = [];
  let writes = 0;
  const store = createConfigStore({
    now: () => 100_000,
    read: async () => replies.length ? replies.shift() : disk,
    write: async value => { disk = value; writes++; },
    onChanged() {},
  });
  await store.load();
  replies = [{}, {}];
  await assert.rejects(store.patch({ visualMode: 'fullscreen' }), { code: 'KV_ERROR', message: /returned empty/ });
  assert.equal(writes, 0);
  assert.deepEqual(disk, original);
  assert.equal(replies.length, 0);

  replies = [{}, original];
  await store.patch({ visualMode: 'fullscreen' });
  assert.equal(writes, 1);
  assert.deepEqual(disk, { ...original, visualMode: 'fullscreen' });
});

test('a successful first write makes later empty reads contradictory', async () => {
  let response = {};
  let writes = 0;
  const store = createConfigStore({
    read: async () => response,
    write: async value => { response = value; writes++; },
    onChanged() {},
  });
  await store.load();
  await store.patch({ intensity: 23 });
  assert.equal(response.schemaVersion, 1);
  response = {};
  await assert.rejects(store.patch({ visualMode: 'fullscreen' }), { code: 'KV_ERROR' });
  assert.equal(writes, 1);
});
