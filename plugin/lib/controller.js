(() => {
  'use strict';

  const commonjs = typeof module === 'object' && module.exports;
  const { channelName, createConfigStore, defaults, parsePatch } = commonjs ? require('./config.js') : globalThis.IdleAlarmConfig;
  const { AlarmState } = commonjs ? require('./state-machine.js') : globalThis.IdleAlarmState;
  const { failure, Reconciler } = commonjs ? require('./reconciler.js') : globalThis.IdleAlarmReconcile;

  const actions = new Set(['enable', 'disable', 'snooze', 'resume', 'test', 'stop_test', 'reconcile']);
  const optionalPreferences = ['visualMode', 'waitingCountsAsIdle', 'displayScope', 'taskScope'];

  async function kv(method = 'GET', config) {
    const response = await fetch('/kv', {
      method, cache: 'no-store', signal: AbortSignal.timeout(4000),
      ...(config && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(config) }),
    });
    if (!response.ok) throw failure('KV_ERROR', 'Could not access Idle Alarm preferences.');
    if (method === 'GET') return response.json();
  }

  function checkedInteger(value, min, max, fallback) {
    if (value === undefined) return fallback;
    if (!Number.isSafeInteger(value) || value < min || value > max) {
      throw failure('INVALID_ARGS', 'The requested duration is out of range.');
    }
    return value;
  }

  function problem(error, fallback) {
    return { code: error.code ?? fallback, message: error.message };
  }

  function start(cindy, channel = new BroadcastChannel(channelName)) {
    const machine = new AlarmState();
    let status = machine.update(new Map(), Date.now());
    let overlay = {};
    let overlayError = null;
    let reconcileError = null;
    let configError = null;
    let context;
    let configLoaded = false;
    let preferenceAttempt, preferenceTimer;
    let preferenceRetry = 0;
    let disposed = false;
    let deadline, syncTimer;
    let sent, desired, inFlight;
    let syncVersion = 0;
    let syncError;
    let lastRestart = -Infinity;
    let testVersion = 0;
    const requests = new Map();

    const reconciler = new Reconciler({
      call: (tool, args) => cindy.host.call('cindy_helper', tool, args),
      changed: update,
      report(error) { reconcileError = error; snapshot(); },
    });
    const store = createConfigStore({
      read: () => kv(), write: config => kv('PUT', config),
      onChanged(next, previous, reqId) {
        machine.configure(next, previous);
        configError = null;
        update(reqId);
        if (next.taskScope !== previous.taskScope) reconciler.full().catch(() => {});
      },
    });

    function publicStatus() {
      const { nextAt, overlay: target, ...state } = status;
      return { ...state, configLoaded, reconcileUncertain: reconciler.uncertain,
        taskScope: machine.config.taskScope, remoteMonitoring: reconciler.remoteEnabled,
        remoteChecking: reconciler.remoteChecking, remoteDiscovery: reconciler.remoteDiscovery,
        overlayActive: target.active, ...overlay, overlayError, reconcileError, configError };
    }

    function snapshot(reqId, error) {
      channel.postMessage({ type: 'state-snapshot', reqId, config: machine.config,
        status: publicStatus(), context, error });
    }

    async function node(method, params = {}, timeoutMs = 45_000) {
      const response = await cindy.node.request({ method, params, timeoutMs });
      if (response?.ok !== true || response.result?.ok !== true) {
        const result = response?.result ?? response;
        throw failure(result?.errorCode ?? 'NODE_REQUEST_FAILED',
          result?.message ?? 'Could not contact the overlay worker.');
      }
      return response.result;
    }

    function acceptOverlay(result) {
      const { overlayRunning, visible, lockedDisplays, overlayPid, platform, compilerAvailable, cindyWindowState, lastError } = result;
      overlay = { overlayRunning, visible, lockedDisplays, overlayPid, platform, compilerAvailable, cindyWindowState };
      overlayError = lastError ?? null;
    }

    function synchronize() {
      clearTimeout(syncTimer);
      const target = desired;
      if (!target) return Promise.resolve();
      if (sent === target.key) return inFlight ?? (syncError ? Promise.reject(syncError) : Promise.resolve());
      sent = target.key;
      syncError = null;
      const version = ++syncVersion;
      const work = node('overlay/sync', target.params).then(result => {
        if (version === syncVersion) acceptOverlay(result);
      }).catch(error => {
        if (version === syncVersion) {
          syncError = error;
          overlayError = problem(error, 'OVERLAY_ERROR');
          overlay = { ...overlay, visible: false, overlayRunning: false, lockedDisplays: [], overlayPid: undefined };
        }
        throw error;
      }).finally(() => {
        if (version === syncVersion) inFlight = null;
        snapshot();
      });
      inFlight = work;
      return work;
    }

    function update(reqId) {
      const old = status.overlay;
      const now = Date.now();
      const { taskScope, enabled, snoozeUntilMs } = machine.config;
      reconciler.configure(taskScope, configLoaded && enabled && !(snoozeUntilMs > now));
      machine.booting = !configLoaded || reconciler.booting || reconciler.remoteChecking;
      machine.uncertain = reconciler.uncertain;
      status = machine.update(reconciler.sessions, now);
      clearTimeout(deadline);
      if (Number.isFinite(status.nextAt)) {
        deadline = setTimeout(update, Math.min(2_147_483_647, Math.max(1, status.nextAt - Date.now())));
      }
      const params = status.overlay;
      const key = params.active ? JSON.stringify(params) : 'hidden:' + params.immediateStop;
      const previous = desired?.key;
      desired = { key, params };
      if (key !== previous) {
        clearTimeout(syncTimer);
        if (previous === undefined ||
            (configLoaded && (old.active !== params.active || old.immediateStop !== params.immediateStop))) {
          synchronize().catch(() => {});
        } else if (params.active) {
          syncTimer = setTimeout(() => synchronize().catch(() => {}), 60);
        }
      }
      snapshot(reqId);
    }

    async function refreshOverlay() {
      const version = syncVersion;
      try {
        const result = await node('overlay/status', {}, 3000);
        if (version === syncVersion && !inFlight) {
          acceptOverlay(result);
          snapshot();
        }
      } catch (error) {
        if (version === syncVersion) overlayError = problem(error, 'OVERLAY_ERROR');
        throw error;
      }
    }

    async function prewarm() {
      try {
        const result = await node('overlay/prewarm');
        overlay = { ...overlay, platform: result.platform, compilerAvailable: result.compilerAvailable };
        if (sent === undefined) overlayError = null;
      } catch (error) {
        if (!overlay.visible) overlayError = problem(error, 'OVERLAY_ERROR');
        throw error;
      } finally {
        snapshot();
      }
    }

    function loadPreferences() {
      preferenceAttempt = store.load().then(config => {
        if (disposed) return;
        machine.configure(config, defaults);
        configLoaded = true;
        configError = null;
        update();
      }).catch(error => {
        if (disposed) return;
        configError = problem(error, 'KV_ERROR');
        const delay = Math.min(30_000, 3000 * 2 ** preferenceRetry++);
        preferenceTimer = setTimeout(loadPreferences, delay);
        update();
      });
    }

    async function requirePreferences() {
      await preferenceAttempt;
      if (!configLoaded) throw failure('KV_ERROR', configError?.message ?? 'Preferences are still loading.');
    }

    async function control(args, reqId) {
      if (!actions.has(args?.action)) throw failure('INVALID_ARGS', 'Unknown Idle Alarm action.');
      const patches = optionalPreferences.filter(key => Object.hasOwn(args, key)).map(key => parsePatch({ [key]: args[key] }));
      const { action } = args;
      const minutes = checkedInteger(args.snoozeMinutes, 1, 480, 30);
      const seconds = checkedInteger(args.testSeconds, 1, 30, 5);
      if (action === 'enable' || action === 'disable') patches.push({ enabled: action === 'enable' });
      if (action === 'snooze') {
        patches.push({ snoozeUntilMs: Date.now() + minutes * 60_000 });
      }
      if (action === 'resume') patches.push({ snoozeUntilMs: null });
      if (action !== 'reconcile' || patches.length) await requirePreferences();
      else await preferenceAttempt;
      if (patches.length) await store.patchFields(patches);
      if (action === 'reconcile') await Promise.all([reconciler.full(), reconciler.refreshRemote()]);
      if (action === 'test') {
        const version = ++testVersion;
        machine.beginTest();
        // An explicit test can retry a prior spawn failure.
        if (overlayError) sent = undefined;
        update();
        try {
          await synchronize();
          // Changes made while the overlay is starting can replace the first RPC.
          while (version === testVersion && machine.testUntil === Infinity && inFlight) await inFlight;
          if (version === testVersion && machine.testUntil === Infinity) {
            if (!overlay.visible) throw failure('OVERLAY_NOT_VISIBLE', 'The preview could not be shown.');
            machine.startTest(seconds, Date.now());
          }
        } catch (error) {
          if (version === testVersion && machine.testUntil === Infinity) {
            machine.stopTest();
            update();
          }
          throw error;
        }
      }
      if (['stop_test', 'disable', 'snooze'].includes(action)) machine.stopTest();
      update(reqId);
      if (status.overlay.active || sent !== undefined) await synchronize();
      return { config: machine.config, status: publicStatus() };
    }


    async function runChannel(msg) {
      const { type, reqId } = msg;
      if (type === 'get-state') {
        snapshot(reqId);
        await refreshOverlay();
      } else if (type === 'patch-config') {
        await requirePreferences();
        await store.patch(msg.patch, reqId);
      } else if (type === 'control') {
        await control(msg, reqId);
      } else if (type === 'retry-overlay') {
        await prewarm();
        await refreshOverlay();
        if (status.overlay.active) {
          sent = undefined;
          await synchronize();
        }
      }
    }

    channel.onmessage = ({ data: msg }) => {
      const { reqId, type } = msg ?? {};
      if (typeof reqId !== 'string' || reqId.length > 128 ||
          !['get-state', 'patch-config', 'control', 'retry-overlay'].includes(type)) return;
      if (requests.has(reqId)) {
        requests.get(reqId).then(error => snapshot(reqId, error));
        return;
      }
      const work = runChannel(msg).then(() => undefined, error => problem(error, 'IDLE_ALARM_ERROR'));
      requests.set(reqId, work);
      work.then(error => {
        snapshot(reqId, error);
        setTimeout(() => requests.delete(reqId), 60_000);
      });
    };

    // A resident Worker can outlive a logic-page reload. Hide any previous alarm before bootstrap.
    update();
    loadPreferences();
    reconciler.start();
    prewarm().catch(() => {});
    cindy.request({ kind: 'app-context' }).then(result => {
      if (!context && result?.ok === true) {
        context = result.context;
        snapshot();
      }
    }).catch(() => {});
    const overlayPoll = setInterval(() => {
      if (!status.overlay.active || inFlight) return;
      refreshOverlay().then(() => {
        if (status.overlay.active && overlay.overlayRunning === false &&
            (!overlayError || overlayError.code === 'OVERLAY_EXITED') && Date.now() - lastRestart > 10_000) {
          lastRestart = Date.now();
          sent = undefined;
          return synchronize();
        }
      }).catch(() => {});
    }, 2000);

    return {
      dispose() {
        disposed = true;
        reconciler.dispose();
        clearInterval(overlayPoll);
        clearTimeout(preferenceTimer);
        clearTimeout(deadline);
        clearTimeout(syncTimer);
      },
      async onHostMessage(msg) {
        if (reconciler.onEvent(msg)) return;
        if (msg.type === 'host-context-changed' && msg.ok === true && msg.context) {
          context = msg.context;
          channel.postMessage({ type: 'host-context-changed', context });
        }
        if (msg.type !== 'tool-call') return;
        let terminal;
        try {
          let result;
          if (msg.tool === 'idle_alarm_status') {
            await preferenceAttempt;
            await refreshOverlay();
            result = { config: machine.config, status: publicStatus() };
          } else if (msg.tool === 'idle_alarm_control') {
            result = await control(msg.args);
          } else throw failure('UNKNOWN_TOOL', 'Unknown Idle Alarm tool.');
          terminal = { ok: true, result };
        } catch (error) {
          terminal = { ok: false, errorCode: error.code ?? 'IDLE_ALARM_ERROR', message: error.message };
        }
        await cindy.send({ type: 'tool-result', callId: msg.callId, ...terminal });
      },
    };
  }

  const api = { start };
  if (commonjs) module.exports = api;
  else globalThis.IdleAlarmController = api;
})();
