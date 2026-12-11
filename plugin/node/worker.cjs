'use strict';

const { createSupervisor, attachJsonLines } = require('./overlay-supervisor.cjs');
const { fail } = require('./compiler.cjs');
const reasons = ['alarm', 'test', 'idle', 'disabled', 'snoozed'];
const modes = ['vignette', 'fullscreen'];
const scopes = ['follow-cindy', 'all-displays'];

function normalizeSync(params) {
  if (typeof params.active !== 'boolean' || !reasons.includes(params.reason) ||
      !modes.includes(params.visualMode) || !scopes.includes(params.displayScope) ||
      (params.immediateStop !== undefined && typeof params.immediateStop !== 'boolean')) {
    throw fail('INVALID_ARGS', 'Invalid overlay sync settings.');
  }
  const { active, reason, immediateStop, visualMode, intensity, breathPeriodSec, displayScope } = params;
  return {
    active, reason, immediateStop: immediateStop === true || reason === 'disabled' || reason === 'snoozed',
    visualMode, displayScope,
    intensity: Number.isFinite(intensity) ? Math.round(Math.min(100, Math.max(10, intensity))) : 65,
    breathPeriodSec: Number.isFinite(breathPeriodSec)
      ? Math.round(Math.min(6, Math.max(0.8, breathPeriodSec)) * 10) / 10 : 2.2,
  };
}

function runRpc({ input = process.stdin, output = process.stdout, overlay = createSupervisor() } = {}) {
  const reply = frame => output.write(JSON.stringify({ jsonrpc: '2.0', ...frame }) + '\n');
  const methods = {
    'overlay/prewarm': () => overlay.prewarm(),
    'overlay/sync': params => overlay.sync(normalizeSync(params)),
    'overlay/status': () => overlay.status(),
    'overlay/stop': async params => {
      if (params.immediate !== true) throw fail('INVALID_ARGS', 'Immediate stop must be true.');
      await overlay.shutdown('explicit-stop');
      return { ok: true };
    },
  };
  const reader = attachJsonLines(input, async request => {
    const hasId = Object.hasOwn(request, 'id');
    const { id, method, params = {} } = request;
    if (request.jsonrpc !== '2.0' || typeof method !== 'string' ||
        (hasId && id !== null && typeof id !== 'string' && !Number.isSafeInteger(id))) {
      reply({ id: null, error: { code: -32600, message: 'Invalid request' } });
      return;
    }
    if (!Object.hasOwn(methods, method)) {
      if (hasId) reply({ id, error: { code: -32601, message: 'Method not found' } });
      return;
    }
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      if (hasId) reply({ id, error: { code: -32602, message: 'Invalid params' } });
      return;
    }
    let result;
    try { result = await methods[method](params); }
    catch (error) {
      result = {
        ok: false, errorCode: error.code ?? 'OVERLAY_ERROR', message: error.message,
        ...(method === 'overlay/prewarm' && { platform: process.platform, compilerAvailable: false }),
      };
    }
    if (hasId) reply({ id, result });
  });
  return { reader, overlay };
}

if (require.main === module || globalThis.__CINDY_NODE__) {
  const { reader, overlay } = runRpc();
  let closing = false;
  const shutdown = () => {
    if (closing) return;
    closing = true;
    reader.close();
    overlay.shutdown().then(() => process.exit(0), error => {
      process.stderr.write(error.message + '\n');
      process.exit(1);
    });
  };
  reader.once('close', shutdown);
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

module.exports = { normalizeSync, runRpc };
