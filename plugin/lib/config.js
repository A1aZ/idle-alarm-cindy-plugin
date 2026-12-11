(() => {
  'use strict';

  const commonjs = typeof module === 'object' && module.exports;
  const defaults = Object.freeze({
    schemaVersion: 1,
    enabled: true,
    snoozeUntilMs: null,
    visualMode: 'vignette',
    intensity: 65,
    breathPeriodSec: 2.2,
    graceSeconds: 4,
    waitingCountsAsIdle: true,
    displayScope: 'follow-cindy',
    taskScope: 'all-devices',
  });

  const channelName = 'idle-alarm-cindy-plugin';
  const numeric = { intensity: [10, 100, 1], breathPeriodSec: [0.8, 6, 10], graceSeconds: [0, 30, 1] };
  const options = {
    visualMode: ['vignette', 'fullscreen'],
    displayScope: ['follow-cindy', 'all-displays'],
    taskScope: ['all-devices', 'local-only'],
  };

  function normalizeConfig(input, now = Date.now()) {
    const source = input && typeof input === 'object' ? input : {};
    const result = { ...defaults };
    for (const [key, [min, max, precision]] of Object.entries(numeric)) {
      if (Number.isFinite(source[key])) {
        result[key] = Math.round(Math.min(max, Math.max(min, source[key])) * precision) / precision;
      }
    }
    for (const [key, values] of Object.entries(options)) {
      if (values.includes(source[key])) result[key] = source[key];
    }
    for (const key of ['enabled', 'waitingCountsAsIdle']) {
      if (typeof source[key] === 'boolean') result[key] = source[key];
    }
    if (Number.isSafeInteger(source.snoozeUntilMs) && source.snoozeUntilMs > now) {
      result.snoozeUntilMs = source.snoozeUntilMs;
    }
    return result;
  }

  function parsePatch(patch) {
    const keys = patch && typeof patch === 'object' && !Array.isArray(patch) ? Object.keys(patch) : [];
    const [key] = keys;
    if (keys.length !== 1 || key === 'schemaVersion' || !Object.hasOwn(defaults, key)) {
      throw Object.assign(new Error('A single supported preference is required.'), { code: 'INVALID_ARGS' });
    }
    const value = patch[key];
    const valid = Object.hasOwn(numeric, key) ? Number.isFinite(value)
      : Object.hasOwn(options, key) ? options[key].includes(value)
      : key === 'snoozeUntilMs' ? value === null || Number.isSafeInteger(value)
      : typeof value === 'boolean';
    if (!valid) throw Object.assign(new Error('Invalid preference value.'), { code: 'INVALID_ARGS' });
    return { [key]: value };
  }

  function createConfigStore({ read, write, onChanged, now = Date.now }) {
    let current = normalizeConfig(null, now());
    let lastKnownGoodConfig = null;
    let queue = Promise.resolve();

    const kvError = (message, cause) => Object.assign(new Error(message, { cause }), { code: 'KV_ERROR' });

    async function readObject() {
      try {
        const value = await read();
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a preference object.');
        return value;
      } catch (error) {
        throw kvError('Could not read Idle Alarm preferences.', error);
      }
    }

    function contradictsLastRead(value) {
      // An empty response is valid on first use. The host also returns one on a read or parse failure.
      return Object.keys(value).length === 0 &&
        lastKnownGoodConfig !== null && Object.keys(lastKnownGoodConfig).length > 0;
    }

    async function readChecked() {
      let value = await readObject();
      if (contradictsLastRead(value)) value = await readObject();
      if (contradictsLastRead(value)) {
        throw kvError('The host returned empty preferences after a successful load. The saved settings were left intact.');
      }
      lastKnownGoodConfig = { ...value };
      return value;
    }

    function enqueue(operation) {
      const work = queue.then(operation);
      queue = work.catch(() => {});
      return work;
    }

    function commit(patch, meta) {
      return enqueue(async () => {
        const latest = await readChecked();
        const next = normalizeConfig({ ...latest, ...patch }, now());
        const saved = { ...latest, ...next };
        try { await write(saved); }
        catch (error) { throw kvError('Could not save Idle Alarm preferences.', error); }
        lastKnownGoodConfig = saved;
        const previous = current;
        current = next;
        onChanged(next, previous, meta);
        return next;
      });
    }

    return {
      load() {
        return enqueue(async () => {
          current = normalizeConfig(await readChecked(), now());
          return current;
        });
      },
      patch(input, meta) {
        return commit(parsePatch(input), meta);
      },
      patchFields(patches) {
        return commit(Object.assign({}, ...patches.map(parsePatch)));
      },
    };
  }

  const api = { defaults, channelName, normalizeConfig, parsePatch, createConfigStore };
  if (commonjs) module.exports = api;
  else globalThis.IdleAlarmConfig = api;
})();
