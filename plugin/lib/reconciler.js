(() => {
  'use strict';

  const commonjs = typeof module === 'object' && module.exports;
  const { classify } = commonjs ? require('./state-machine.js') : globalThis.IdleAlarmState;

  const listArgs = Object.freeze({
    device: 'local', time_field: 'activity', order: 'desc', limit: 100, include_deleted: false,
  });
  const LIST_INTERVAL = 3000;
  const PAGES_PER_BATCH = 6;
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
    }

    start() {
      this.full().catch(() => {});
      this.scheduleSweep();
    }

    dispose() {
      this.disposed = true;
      this.clearTimer(this.scheduleTimer);
      this.clearTimer(this.sweepTimer);
      this.wakePage?.();
      this.pending?.reject(failure('RECONCILE_CANCELLED', 'Task reconciliation was closed.'));
      this.pending = null;
    }

    scheduleSweep() {
      if (this.disposed) return;
      this.sweepTimer = this.setTimer(async () => {
        if (!this.flight && !this.pending && this.sessions.size) await this.run(false).catch(() => {});
        this.scheduleSweep();
      }, 60_000);
    }

    onEvent(msg) {
      const { sessionId, state } = msg.data ?? {};
      if (msg.type !== 'event' || msg.name !== taskEvent || !localId(sessionId) ||
          !state || typeof state !== 'object') return false;
      if (Number.isSafeInteger(msg.seq)) {
        if (msg.seq <= this.hostSeq) return false;
        this.hostSeq = msg.seq;
      }
      if (msg.dropped > 0) {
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
        this.flight?.fence.set(sessionId, seq);
        this.apply(sessionId, state.status, activity, state.changedAtMs ?? msg.ts, seq);
      }
      this.changed();
      return true;
    }

    apply(id, status, activity, updatedAtMs, liveEventSeq = 0) {
      const category = classify(status, activity);
      if (!category) this.sessions.delete(id);
      else this.sessions.set(id, {
        category, phase: activity.phase, interactionKind: activity.interactionKind ?? null,
        updatedAtMs: updatedAtMs ?? Date.now(), liveEventSeq,
      });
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

    async host(tool, args) {
      let timeout;
      try {
        return await Promise.race([
          Promise.resolve(this.call(tool, args)).then(unwrapHost),
          new Promise((_, reject) => {
            timeout = this.setTimer(() => reject(failure('HOST_TIMEOUT', 'Task lookup timed out.')), 4500);
          }),
        ]);
      } finally {
        this.clearTimer(timeout);
      }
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
            const runtime = await this.host('get_session_runtime', { session_id: id });
            if (typeof runtime.phase !== 'string') throw failure('HOST_RESPONSE_ERROR', 'Task phase was missing.');
            found.set(id, runtime);
          } catch (error) {
            if (gone.has(error.code)) found.set(id, null);
            else issue ??= error;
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
        this.apply(id, result?.record_status, result ? { phase: result.phase } : null, Date.parse(result?.last_activity_at) || Date.now());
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
      const known = new Set(this.sessions.keys());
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
