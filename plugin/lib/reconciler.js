(() => {
  'use strict';

  const commonjs = typeof module === 'object' && module.exports;
  const { classify } = commonjs ? require('./state-machine.js') : globalThis.IdleAlarmState;

  const listArgs = Object.freeze({
    device: 'local', time_field: 'activity', order: 'desc', limit: 100, include_deleted: false,
  });
  const LIST_INTERVAL = 3000;
  const PAGES_PER_BATCH = 6;
  const REMOTE_INTERVAL = 25_000;
  const REMOTE_WINDOW = 2 * 60 * 60 * 1000;
  const REMOTE_PAGE_SIZE = 12;
  const REMOTE_CONCURRENCY = 3;
  const taskEvent = 'did-task-state-changed';
  const gone = new Set(['NOT_FOUND', 'SESSION_NOT_FOUND', 'ARCHIVED', 'DELETED']);
  const invalidCursor = new Set(['INVALID_CURSOR', 'CURSOR_EXPIRED', 'INVALID_ARGS']);

  function failure(code, message) {
    return Object.assign(new Error(message), { code });
  }

  function unwrapHost(result) {
    let payload = result;
    if (Array.isArray(result?.content)) {
      const entry = result.content.find(item => item.type === 'text');
      try { payload = JSON.parse(entry?.text); }
      catch { throw failure('HOST_RESPONSE_ERROR', 'The host returned an unreadable response.'); }
    }
    if (result?.isError || payload?.ok !== true) {
      throw failure(payload?.errorCode ?? 'HOST_REQUEST_FAILED',
        payload?.message ?? payload?.data?.hint ?? 'The host request failed.');
    }
    return payload;
  }

  function localId(id) {
    return typeof id === 'string' && id.length > 0 && !id.includes('::');
  }

  function remoteDeviceId(id) {
    if (typeof id !== 'string') return null;
    const parts = id.split('::');
    return parts.length === 2 && parts.every(part => part && part === part.trim()) && parts[0] !== 'local'
      ? parts[0] : null;
  }

  class Reconciler {
    constructor({ call, changed, report = () => {}, now = () => performance.now(),
      setTimer = (callback, delay) => setTimeout(callback, delay), clearTimer = timer => clearTimeout(timer) }) {
      Object.assign(this, { call, changed, report, now, setTimer, clearTimer });
      this.sessions = new Map();
      this.liveSeq = 0;
      this.hostSeq = 0;
      this.lossVersion = 0;
      this.booting = true;
      this.uncertain = true;
      this.retryIndex = 0;
      this.nextListAt = this.dropUntil = this.retryAt = -Infinity;
      this.taskScope = 'all-devices';
      this.remoteEnabled = this.remoteChecking = false;
      this.nextRemoteAt = -Infinity;
      this.remoteDiscovery = null;
    }

    start() {
      this.full().catch(() => {});
      this.scheduleSweep();
    }

    dispose() {
      this.disposed = true;
      this.clearTimer(this.scheduleTimer);
      this.clearTimer(this.sweepTimer);
      this.clearTimer(this.remoteTimer);
      this.cancelRemote();
      this.wakePage?.();
      this.pending?.reject(failure('RECONCILE_CANCELLED', 'Task reconciliation was closed.'));
      this.pending = null;
    }

    scheduleSweep() {
      if (this.disposed) return;
      this.sweepTimer = this.setTimer(async () => {
        if (!this.flight && !this.pending && [...this.sessions.keys()].some(localId)) {
          await this.run(false).catch(() => {});
        }
        this.scheduleSweep();
      }, 60_000);
    }

    onEvent(msg) {
      const { sessionId: rawId, state } = msg.data ?? {};
      const sessionId = typeof rawId === 'string' && rawId.startsWith('local::') ? rawId.slice(7) : rawId;
      const remote = remoteDeviceId(rawId) !== null;
      if (this.disposed || msg.type !== 'event' || msg.name !== taskEvent ||
          !(localId(sessionId) || (remote && this.taskScope === 'all-devices')) ||
          !state || typeof state !== 'object') return false;
      if (Number.isSafeInteger(msg.seq)) {
        if (msg.seq <= this.hostSeq) return false;
        this.hostSeq = msg.seq;
      }
      if (msg.dropped > 0 && remote) this.refreshRemote();
      if (msg.dropped > 0 && !remote) {
        ++this.lossVersion;
        this.dropUntil = this.now() + LIST_INTERVAL;
        this.uncertain = true;
        this.wakePage?.();
        this.full().catch(() => {});
      }
      const activity = state.activity;
      const final = state.status === 'archived' || state.status === 'deleted';
      if (final || (Object.hasOwn(state, 'activity') &&
          (activity === null || typeof activity?.phase === 'string'))) {
        const seq = ++this.liveSeq;
        if (remote) this.remoteFlight?.fence.add(sessionId);
        else this.flight?.fence.set(sessionId, seq);
        this.apply(sessionId, state.status, activity, state.changedAtMs ?? msg.ts, seq);
      }
      this.changed();
      return true;
    }

    apply(id, status, activity, updatedAtMs, liveEventSeq = 0) {
      const category = classify(status, activity);
      if (!category) this.sessions.delete(id);
      else this.sessions.set(id, {
        category, remote: remoteDeviceId(id) !== null,
        phase: activity.phase, interactionKind: activity.interactionKind ?? null,
        updatedAtMs: updatedAtMs ?? Date.now(), liveEventSeq,
      });
    }

    configure(taskScope, enabled) {
      if (taskScope === 'local-only' && taskScope !== this.taskScope) {
        for (const [id, entry] of this.sessions) {
          if (entry.remote) this.sessions.delete(id);
        }
        this.remoteDiscovery = null;
      }
      this.taskScope = taskScope;
      const remoteEnabled = taskScope === 'all-devices' && enabled;
      if (remoteEnabled === this.remoteEnabled) return;
      this.remoteEnabled = this.remoteChecking = remoteEnabled;
      if (remoteEnabled) {
        this.refreshRemote();
      } else {
        this.clearTimer(this.remoteTimer);
        this.cancelRemote();
      }
    }

    cancelRemote() {
      if (!this.remoteFlight) return;
      this.remoteFlight.cancelled = true;
      this.remoteFlight.wake?.();
    }

    refreshRemote() {
      if (!this.remoteEnabled || this.disposed) return Promise.resolve();
      if (this.remoteFlight) {
        const flight = this.remoteFlight;
        return flight.cancelled ? flight.promise.then(() => this.refreshRemote()) : flight.promise;
      }
      this.clearTimer(this.remoteTimer);
      const flight = { fence: new Set(), cancelled: false };
      this.remoteFlight = flight;
      flight.promise = Promise.resolve().then(() => this.discoverRemote(flight)).finally(() => {
        this.remoteFlight = null;
        if (flight.cancelled) return;
        this.remoteChecking = false;
        this.remoteTimer = this.setTimer(() => this.refreshRemote(), REMOTE_INTERVAL);
        this.changed();
      });
      return flight.promise;
    }

    async discoverRemote(flight) {
      const delay = this.nextRemoteAt - this.now();
      if (!flight.cancelled && delay > 0) {
        await new Promise(resolve => {
          const timer = this.setTimer(resolve, delay);
          flight.wake = () => { this.clearTimer(timer); resolve(); };
        });
        flight.wake = null;
      }
      if (flight.cancelled) return;
      this.nextRemoteAt = this.now() + LIST_INTERVAL;
      const known = new Map();
      const found = new Map();
      for (const [id, entry] of this.sessions) {
        if (!entry.remote) continue;
        const deviceId = remoteDeviceId(id);
        if (!known.has(deviceId)) known.set(deviceId, []);
        known.get(deviceId).push(id);
        found.set(id, null);
      }
      const summary = { checkedDevices: 0, unavailableDevices: 0, limitedDevices: 0, errorCode: null };
      let groups = [];
      try {
        const result = await this.host('list_sessions', {
          ...listArgs, device: 'all', limit: REMOTE_PAGE_SIZE,
          from: new Date(Date.now() - REMOTE_WINDOW).toISOString(),
        }, 15_000);
        if (!Array.isArray(result.groups)) throw failure('HOST_RESPONSE_ERROR', 'Device groups were missing.');
        groups = result.groups.filter(group => group?.local === false && localId(group.deviceId));
      } catch (error) {
        summary.errorCode = error.code ?? 'HOST_REQUEST_FAILED';
      }
      let next = 0;
      await Promise.all(Array.from({ length: Math.min(REMOTE_CONCURRENCY, groups.length) }, async () => {
        while (!flight.cancelled && next < groups.length) {
          const group = groups[next++];
          if (group.ok !== true || group.available !== true || !Array.isArray(group.sessions)) {
            summary.unavailableDevices++;
            continue;
          }
          if (group.hasMore) summary.limitedDevices++;
          const checked = await this.probeRemoteDevice(flight, group, known.get(group.deviceId) ?? [], found);
          if (checked) summary.checkedDevices++;
          else summary.unavailableDevices++;
        }
      }));
      if (flight.cancelled) return;
      for (const [id, runtime] of found) {
        if (!flight.fence.has(id)) this.applyRuntime(id, runtime);
      }
      this.remoteDiscovery = summary;
    }

    async probeRemoteDevice(flight, group, known, found) {
      const ids = new Set(known);
      for (const row of group.sessions.slice(0, REMOTE_PAGE_SIZE)) {
        if (row?.status === 'active' && remoteDeviceId(row.id) === group.deviceId) ids.add(row.id);
      }
      for (const id of ids) {
        if (flight.cancelled) return false;
        if (flight.fence.has(id)) continue;
        try {
          found.set(id, await this.runtime(id));
        } catch (error) {
          // A single unreachable device must not consume a timeout for every session on it.
          if (error.code === 'REMOTE_DEVICE_OFFLINE') {
            for (const deviceSession of ids) found.set(deviceSession, null);
          }
          return false;
        }
      }
      return true;
    }

    full() {
      if (this.disposed) return Promise.reject(failure('RECONCILE_CANCELLED', 'Task reconciliation was closed.'));
      if (this.flight?.full && this.flight.loss === this.lossVersion) return this.flight.promise;
      if (!this.pending) {
        let resolve, reject;
        const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
        this.pending = { promise, resolve, reject };
      }
      const queued = this.pending.promise;
      this.drain();
      return queued;
    }

    drain() {
      this.clearTimer(this.scheduleTimer);
      if (this.disposed || this.flight || !this.pending) return;
      const earliest = Math.max(this.nextListAt, this.dropUntil, this.retryAt);
      if (earliest > this.now()) {
        this.scheduleTimer = this.setTimer(() => this.drain(), earliest - this.now());
        return;
      }
      const { resolve, reject } = this.pending;
      this.pending = null;
      this.run(true).then(resolve, reject);
    }

    async host(tool, args, timeoutMs = 4500) {
      let timeout;
      try {
        return await Promise.race([
          Promise.resolve(this.call(tool, args)).then(unwrapHost),
          new Promise((_, reject) => {
            timeout = this.setTimer(() => reject(failure('HOST_TIMEOUT', 'Task lookup timed out.')), timeoutMs);
          }),
        ]);
      } finally {
        this.clearTimer(timeout);
      }
    }

    async runtime(id) {
      try {
        const runtime = await this.host('get_session_runtime', { session_id: id });
        if (typeof runtime.phase !== 'string') throw failure('HOST_RESPONSE_ERROR', 'Task phase was missing.');
        return runtime;
      } catch (error) {
        if (gone.has(error.code)) return null;
        throw error;
      }
    }

    applyRuntime(id, runtime) {
      this.apply(id, runtime?.record_status, runtime ? { phase: runtime.phase } : null,
        Date.parse(runtime?.last_activity_at) || Date.now());
    }

    current(flight) {
      return !this.disposed && this.flight === flight && this.lossVersion === flight.loss;
    }

    async waitUntil(flight, deadline) {
      while (this.current(flight) && this.now() < deadline) {
        await new Promise(resolve => {
          const timer = this.setTimer(() => this.wakePage?.(), deadline - this.now());
          this.wakePage = () => {
            this.clearTimer(timer);
            this.wakePage = null;
            resolve();
          };
        });
      }
      if (!this.current(flight)) throw failure('RECONCILE_SUPERSEDED', 'New task events require another reconciliation.');
    }

    async listPage(flight, cursor) {
      await this.waitUntil(flight, this.nextListAt);
      if (!this.current(flight)) throw failure('RECONCILE_SUPERSEDED', 'New task events require another reconciliation.');
      this.nextListAt = this.now() + LIST_INTERVAL;
      return this.host('list_sessions', cursor ? { ...listArgs, cursor } : listArgs);
    }

    retryDelay() {
      return Math.min(30_000, 6000 * 2 ** Math.min(this.retryIndex++, 3));
    }

    reportUncertainty(error) {
      this.uncertain = true;
      this.changed();
      this.report({ code: error.code ?? 'HOST_REQUEST_FAILED', message: error.message });
    }

    async retryInPlace(flight, error) {
      if (!this.current(flight)) throw error;
      this.reportUncertainty(error);
      await this.waitUntil(flight, this.now() + this.retryDelay());
    }

    async readPage(flight, cursor) {
      for (;;) {
        try {
          const result = await this.listPage(flight, cursor);
          if (cursor && result.warning === 'INVALID_CURSOR_FALLBACK_TO_FIRST_PAGE') {
            throw failure('INVALID_CURSOR', 'The host rejected the next page of tasks.');
          }
          if (!Array.isArray(result.sessions) || typeof result.hasMore !== 'boolean') {
            throw failure('HOST_RESPONSE_ERROR', 'Task list pagination was missing.');
          }
          return result;
        } catch (error) {
          if (!cursor || invalidCursor.has(error.code)) throw error;
          // A temporary error on a later page must not discard the accepted pages.
          await this.retryInPlace(flight, error);
        }
      }
    }

    async discover(flight, ids, found, knownProbe) {
      let cursor, issue;
      const cursors = new Set();
      do {
        const batch = [];
        for (let page = 0; page < PAGES_PER_BATCH; page++) {
          const result = await this.readPage(flight, cursor);
          for (const row of result.sessions) {
            if (row?.status !== 'active' || !localId(row.id) || ids.has(row.id)) continue;
            ids.add(row.id);
            batch.push(row.id);
          }
          if (!result.hasMore) {
            cursor = null;
            break;
          }
          cursor = result.nextCursor;
          if (typeof cursor !== 'string' || !cursor || cursors.has(cursor)) {
            throw failure('INVALID_CURSOR', 'The host did not provide a usable next page of tasks.');
          }
          cursors.add(cursor);
          if (!this.uncertain) {
            this.uncertain = true;
            this.changed();
          }
        }
        await knownProbe;
        const batchIssue = await this.probe(flight, batch, found);
        issue ??= batchIssue;
      } while (cursor && this.current(flight));
      return issue;
    }

    async probe(flight, ids, found) {
      let next = 0;
      let issue;
      await Promise.all(Array.from({ length: Math.min(4, ids.length) }, async () => {
        while (this.current(flight) && next < ids.length) {
          const id = ids[next++];
          if (flight.fence.has(id)) continue;
          try {
            found.set(id, await this.runtime(id));
          } catch (error) {
            issue ??= error;
          }
        }
      }));
      return issue;
    }

    async collect(flight, known) {
      const found = new Map();
      const ids = new Set(known);
      // Known tasks are probed even when listing fails or returns a partial history.
      const knownProbe = this.probe(flight, [...known], found);
      let listError;
      const listing = flight.full ? this.discover(flight, ids, found, knownProbe).catch(error => { listError = error; }) : undefined;
      const [newIssue, knownIssue] = await Promise.all([listing, knownProbe]);
      let issue = knownIssue ?? newIssue;
      while (issue && flight.full && !listError && this.current(flight)) {
        const unresolved = [...ids].filter(id => !found.has(id) && !flight.fence.has(id));
        if (!unresolved.length) {
          issue = null;
          break;
        }
        await this.retryInPlace(flight, issue);
        issue = await this.probe(flight, unresolved, found);
      }
      if (!this.current(flight)) throw failure('RECONCILE_SUPERSEDED', 'New task events require another reconciliation.');
      for (const [id, result] of found) {
        if (flight.fence.has(id)) continue;
        this.applyRuntime(id, result);
      }
      if (listError) throw listError;
      if (issue) throw issue;
      if (flight.full) {
        this.booting = false;
        this.uncertain = false;
        this.retryIndex = 0;
        this.retryAt = -Infinity;
        this.report(null);
      }
      this.changed();
    }

    run(full) {
      const flight = { full, loss: this.lossVersion, fence: new Map() };
      const known = new Set([...this.sessions.keys()].filter(localId));
      flight.promise = Promise.resolve().then(() => this.collect(flight, known)).catch(error => {
        if (this.current(flight)) {
          this.reportUncertainty(error);
          this.retryAt = this.now() + this.retryDelay();
          if (!this.pending) {
            // After a failed full scan, enqueue recovery after this flight settles.
            flight.retry = true;
          }
        }
        throw error;
      }).finally(() => {
        this.flight = null;
        if (flight.retry && !this.disposed) this.full().catch(() => {});
        else this.drain();
      });
      this.flight = flight;
      return flight.promise;
    }
  }

  const api = { Reconciler, listArgs, failure, unwrapHost };
  if (commonjs) module.exports = api;
  else globalThis.IdleAlarmReconcile = api;
})();
