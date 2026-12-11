(() => {
  'use strict';

  const commonjs = typeof module === 'object' && module.exports;
  const { defaults } = commonjs ? require('./config.js') : globalThis.IdleAlarmConfig;

  const terminal = new Set(['archived', 'deleted']);

  function classify(status, activity) {
    if (terminal.has(status)) return null;
    const phase = activity?.phase;
    if (phase === 'running' || phase === 'provisioning') return 'running';
    if (phase === 'needs-interaction' || phase === 'waiting-permission' || phase === 'waiting-answer') return 'waiting';
    return null;
  }

  class AlarmState {
    constructor() {
      this.config = defaults;
      this.booting = true;
      this.uncertain = false;
      this.baseState = 'booting';
      this.idleSince = null;
      this.testUntil = null;
      this.skipGrace = false;
    }

    configure(next, previous) {
      const disabling = previous.enabled && !next.enabled;
      const snoozing = next.snoozeUntilMs !== null && previous.snoozeUntilMs !== next.snoozeUntilMs;
      if (disabling || snoozing) this.testUntil = null;
      if ((!previous.enabled && next.enabled) ||
          (previous.snoozeUntilMs !== null && next.snoozeUntilMs === null) ||
          (!previous.waitingCountsAsIdle && next.waitingCountsAsIdle)) this.skipGrace = true;
      this.config = next;
    }

    beginTest() { this.testUntil = Infinity; }
    startTest(seconds, now) { this.testUntil = now + seconds * 1000; }
    stopTest() { this.testUntil = null; }

    update(sessions, now) {
      const local = { running: 0, waiting: 0 };
      const remote = { running: 0, waiting: 0 };
      for (const entry of sessions.values()) {
        const counts = entry.remote ? remote : local;
        counts[entry.category]++;
      }
      const runningCount = local.running + remote.running;
      const waitingCount = local.waiting + remote.waiting;
      const { enabled, snoozeUntilMs, graceSeconds, waitingCountsAsIdle } = this.config;
      const busyCount = runningCount + (waitingCountsAsIdle ? 0 : waitingCount);
      const snoozed = snoozeUntilMs > now;
      const previous = this.baseState;
      let graceUntilMs = null;
      if (this.testUntil <= now) this.testUntil = null;
      if (this.booting && enabled && !snoozed && (previous === 'disabled' || previous === 'snoozed')) {
        this.skipGrace = true;
      }
      if (this.booting || !enabled || snoozed || busyCount > 0 || this.uncertain) {
        this.idleSince = null;
        this.baseState = this.booting ? 'booting' : !enabled ? 'disabled' : snoozed ? 'snoozed'
          : busyCount > 0 ? 'working' : 'uncertain';
      } else {
        if (previous === 'disabled' || previous === 'snoozed' || this.skipGrace) {
          this.idleSince = now - 30_000;
        }
        this.idleSince ??= now;
        const deadline = this.idleSince + graceSeconds * 1000;
        const grace = previous !== 'alarming' && now < deadline;
        this.baseState = grace ? 'grace' : 'alarming';
        if (grace) graceUntilMs = deadline;
      }
      if (!this.booting) this.skipGrace = false;

      const isTesting = this.testUntil !== null;
      const active = isTesting || this.baseState === 'alarming';
      const immediateStop = !active && (!enabled || snoozed);
      const reason = isTesting ? 'test' : active ? 'alarm'
        : immediateStop ? (!enabled ? 'disabled' : 'snoozed') : 'idle';
      const { visualMode, intensity, breathPeriodSec, displayScope } = this.config;
      return {
        baseState: this.baseState, runningCount, waitingCount, busyCount,
        localRunningCount: local.running, localWaitingCount: local.waiting,
        remoteRunningCount: remote.running, remoteWaitingCount: remote.waiting,
        graceUntilMs, snoozeUntilMs: snoozed ? snoozeUntilMs : null,
        testPreviewUntilMs: isTesting && Number.isFinite(this.testUntil) ? this.testUntil : null, isTesting,
        nextAt: Math.min(graceUntilMs ?? Infinity, snoozed ? snoozeUntilMs : Infinity, this.testUntil ?? Infinity),
        overlay: { active, reason, immediateStop, visualMode, intensity, breathPeriodSec, displayScope },
      };
    }
  }

  const api = { AlarmState, classify };
  if (commonjs) module.exports = api;
  else globalThis.IdleAlarmState = api;
})();
