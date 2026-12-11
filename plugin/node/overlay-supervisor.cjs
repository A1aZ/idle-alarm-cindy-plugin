'use strict';

const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const os = require('node:os');
const readline = require('node:readline');
const { createCompiler, fail } = require('./compiler.cjs');

const platform = process.platform;
const heartbeatMs = 2000;
const standbyMs = 15_000;
const instanceKey = createHash('sha256').update(os.userInfo().username).digest('hex').slice(0, 16);

function attachJsonLines(input, callback) {
  const reader = readline.createInterface({ input, crlfDelay: Infinity });
  reader.on('line', line => {
    if (line.length > 65_536) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg && typeof msg === 'object' && !Array.isArray(msg)) callback(msg);
  });
  return reader;
}

function createSupervisor({
  compile = createCompiler(), spawnNative = spawn, hostPid = process.ppid,
  key = instanceKey, heartbeatInterval = heartbeatMs, warmStandby = standbyMs,
} = {}) {
  let compilerAvailable = null;
  let current;
  let revision = 0;
  let lastTs = 0;
  let lastError = null;
  let standby;

  function status() {
    return {
      ok: true, platform, compilerAvailable, overlayRunning: Boolean(current?.ready && !current.stopping),
      visible: Boolean(current?.visible && !current.stopping), overlayPid: current?.child.pid,
      lockedDisplays: current?.lockedDisplays ?? [], cindyWindowState: current?.cindyWindowState, lastError,
    };
  }

  function remember(error, fallback) {
    lastError = { code: error.code ?? fallback, message: error.message };
    return error;
  }

  async function ensureBinary(rebuild = false) {
    try {
      const { binaryPath } = await compile({ rebuild });
      compilerAvailable = true;
      if (['MAC_SWIFT_UNAVAILABLE', 'WIN_COMPILER_UNAVAILABLE', 'OVERLAY_COMPILE_FAILED'].includes(lastError?.code)) {
        lastError = null;
      }
      return binaryPath;
    } catch (error) {
      compilerAvailable = false;
      throw remember(error, 'OVERLAY_COMPILE_FAILED');
    }
  }

  async function prewarm() {
    const binaryPath = await ensureBinary();
    return { ok: true, platform, compilerAvailable, binaryPath };
  }

  function send(instance, message) {
    if (!instance.child.stdin.writable) return;
    instance.child.stdin.write(JSON.stringify(message) + '\n');
  }

  function start(binaryPath) {
    const child = spawnNative(binaryPath, [
      '--parent-pid', String(process.pid), '--host-pid', String(hostPid),
      '--heartbeat-ttl-ms', '6000', '--instance-key', key,
    ], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const instance = { child, pending: new Map(), lockedDisplays: [] };
    current = instance;
    child.stderr.on('data', chunk => process.stderr.write(chunk));
    child.stdin.on('error', () => {}); // Exit/error events settle outstanding commands.
    let ready, rejectReady, closed;
    instance.started = new Promise((resolve, reject) => { ready = resolve; rejectReady = reject; });
    instance.closed = new Promise(resolve => { closed = resolve; });
    const readyTimer = setTimeout(() => {
      rejectReady(fail('OVERLAY_START_TIMEOUT', 'The native overlay did not become ready.'));
      stop(instance, 'startup-timeout').catch(() => {});
    }, 3500);
    const reader = attachJsonLines(child.stdout, event => {
      if (event.type === 'ready') {
        clearTimeout(readyTimer);
        instance.ready = true;
        lastError = null;
        ready();
      } else if (event.type === 'state') {
        instance.visible = event.visible === true;
        instance.lockedDisplays = Array.isArray(event.lockedDisplays) ? event.lockedDisplays : [];
        instance.cindyWindowState = event.cindyWindowState;
        instance.pending.get(event.ts)?.resolve();
      } else if (event.type === 'error') {
        const error = fail(event.code ?? 'OVERLAY_ERROR', event.message ?? 'Native overlay error.');
        if (!instance.stopping) remember(error, 'OVERLAY_ERROR');
        rejectReady(error);
        for (const pending of instance.pending.values()) pending.reject(error);
        stop(instance, 'native-error').catch(() => {});
      }
    });
    const heartbeat = setInterval(() => send(instance, { type: 'heartbeat', ts: Date.now() }), heartbeatInterval);
    child.on('error', error => {
      if (!instance.stopping) remember(error, 'OVERLAY_SPAWN_FAILED');
      rejectReady(error);
    });
    child.once('close', (code, signal) => {
      clearTimeout(readyTimer);
      clearInterval(heartbeat);
      reader.close();
      if (current === instance) current = null;
      const error = fail('OVERLAY_EXITED', 'The overlay exited (' + (signal ?? code) + ').');
      if (!instance.stopping && !lastError) remember(error, 'OVERLAY_EXITED');
      rejectReady(error);
      for (const pending of instance.pending.values()) pending.reject(error);
      closed();
    });
    return instance;
  }

  async function ensureStarted(requested) {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (current?.stopping) await stop(current, 'restart');
      if (requested !== revision) return;
      const binaryPath = current ? null : await ensureBinary(attempt > 0);
      if (requested !== revision) return;
      let instance = current;
      try {
        instance ??= start(binaryPath);
        await instance.started;
        return instance;
      } catch (error) {
        if (requested !== revision) return;
        await stop(instance, 'startup-failed');
        if (attempt > 0 || error.code === 'OVERLAY_ALREADY_RUNNING') throw error;
      }
    }
  }

  async function stop(instance, reason) {
    if (!instance) return;
    if (!instance.stopping) {
      instance.stopping = true;
      send(instance, { type: 'shutdown', reason });
      instance.child.stdin.end();
      const force = setTimeout(() => instance.child.kill('SIGKILL'), 250);
      instance.closed.then(() => clearTimeout(force));
    }
    let limit;
    try {
      await Promise.race([
        instance.closed,
        new Promise((_, reject) => {
          limit = setTimeout(() => reject(fail('OVERLAY_STOP_TIMEOUT', 'The overlay did not exit.')), 1500);
        }),
      ]);
    } finally { clearTimeout(limit); }
  }

  async function apply(instance, options) {
    const ts = lastTs = Math.max(lastTs + 1, Date.now());
    let timer;
    try {
      await new Promise((resolve, reject) => {
        instance.pending.set(ts, { resolve, reject });
        timer = setTimeout(() => reject(fail('OVERLAY_APPLY_TIMEOUT', 'The native overlay did not apply the settings.')), 2500);
        const { active: visible, visualMode, intensity, breathPeriodSec, displayScope } = options;
        send(instance, { type: 'apply', visible, visualMode, intensity, breathPeriodSec, displayScope, ts });
      });
    } finally {
      clearTimeout(timer);
      instance.pending.delete(ts);
    }
  }

  async function sync(options) {
    const requested = ++revision;
    clearTimeout(standby);
    try {
      if (!options.active && options.immediateStop) {
        await stop(current, options.reason);
      } else if (options.active) {
        lastError = null;
        const instance = await ensureStarted(requested);
        if (!instance || requested !== revision) return status();
        await apply(instance, options);
      } else if (current && !current.stopping) {
        const instance = current;
        if (!instance.ready) {
          await stop(instance, 'idle');
        } else {
          await apply(instance, options);
          if (requested === revision) {
            standby = setTimeout(() => stop(instance, 'standby-ended')
              .catch(error => remember(error, 'OVERLAY_STOP_FAILED')), warmStandby);
          }
        }
      }
    } catch (error) {
      if (requested !== revision) return status();
      await stop(current, 'sync-failed').catch(() => {});
      if (requested !== revision) return status();
      throw remember(error, 'OVERLAY_SYNC_FAILED');
    }
    return status();
  }

  async function shutdown(reason = 'worker-exit') {
    ++revision;
    clearTimeout(standby);
    await stop(current, reason);
  }

  return { prewarm, status, sync, shutdown };
}

module.exports = { createSupervisor, attachJsonLines };
