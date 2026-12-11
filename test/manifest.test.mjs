import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../plugin/lib/config.js';
import i18n from '../plugin/lib/i18n.js';
import reconciler from '../plugin/lib/reconciler.js';

const root = fileURLToPath(new URL('../plugin/', import.meta.url));
const pinned = '35c25725cd55cc97eb46844f8ae26a22215d5b8b';
const sourceDir = process.env.CINDY_SOURCE_DIR || fileURLToPath(new URL('../../cindy/', import.meta.url));
const sourceAvailable = process.env.CINDY_SOURCE_DIR || existsSync(resolve(sourceDir, '.git'));
const read = path => readFileSync(resolve(root, path), 'utf8');
const manifest = JSON.parse(read('ghost.json'));

test('schema 3 is pinned with only the intended resident capabilities', () => {
  assert.equal(manifest.schemaVersion, 3);
  assert.equal(manifest.minCindyVersion, '0.1.168');
  assert.equal(manifest.id, 'idle-alarm-cindy-plugin');
  assert.equal(manifest.version, '0.1.1');
  assert.ok(manifest.releaseNotes.trim());
  assert.equal(manifest.launch, 'resident');
  assert.deepEqual(manifest.subscribe, { topics: ['task-state'] });
  assert.deepEqual(manifest.agent, { hostTools: ['history', 'control'] });
  assert.deepEqual(manifest.node, { entry: 'node/worker.cjs', lifecycle: 'resident', protocol: 'json-rpc-stdio' });
  assert.equal(manifest.showTaskPreferences, false);
  assert.ok(!('settingsHeight' in manifest));
  assert.deepEqual(manifest.tools.map(tool => tool.name), ['idle_alarm_status', 'idle_alarm_control']);
  assert.deepEqual(manifest.tools[1].parameters.properties.taskScope.enum, ['all-devices', 'local-only']);
  assert.ok(!manifest.tools[1].parameters.required.includes('taskScope'));
  assert.equal(JSON.parse(read(manifest.locales.en)).name, 'Idle Alarm');
  assert.equal(JSON.parse(read(manifest.locales['zh-CN'])).name, '摸鱼警报');
  for (const file of [manifest.node.entry, manifest.entry, manifest.settingsHtml, ...Object.values(manifest.readme)]) {
    assert.ok(existsSync(resolve(root, file)), file);
  }
  if (manifest.icon) {
    const png = readFileSync(resolve(root, manifest.icon));
    assert.equal(png.toString('hex', 0, 8), '89504e470d0a1a0a');
    assert.ok(png.length <= 180 * 1024);
    assert.equal(png.readUInt32BE(16), png.readUInt32BE(20));
  }
  for (const item of readdirSync(root)) assert.doesNotMatch(item, /^(test|scripts|docs|node_modules|package\.json)$/);
});

test('settings use host locale, host theme tokens and same-origin scripts', () => {
  const html = read(manifest.settingsHtml);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)|\son[a-z]+=|\sstyle=/i);
  for (const match of html.matchAll(/(?:src|href)="(\/[^"]+)"/g)) assert.ok(existsSync(resolve(root, match[1].slice(1))));
  assert.doesNotMatch(read('settings/settings.css'), /color-scheme|100vh|#[\da-f]{3,8}(?=[;), ])/i);
  assert.match(read('settings/settings.js'), /host-context-changed/);
  assert.equal(i18n.localeFor({ uiLocale: 'zh-TW', locale: 'en' }), 'zh-CN');
  assert.equal(i18n.localeFor({ locale: 'ja' }), 'en');
  assert.equal(i18n.localeFor({ locale: 'zh_CN' }), 'zh-CN');
  for (const key of Object.keys(i18n.strings('en'))) assert.ok(i18n.strings('zh-CN')[key], key);
  assert.equal(config.channelName, manifest.id);
});

test('pinned source confirms task events, history guard, envelopes and worker boot', {
  skip: !sourceAvailable && 'Set CINDY_SOURCE_DIR to a checkout that contains v0.1.168 to verify the pinned source.',
}, () => {
  const git = (...args) => execFileSync('git', ['-C', sourceDir, ...args], { encoding: 'utf8' });
  const show = file => git('show', pinned + ':' + file);
  const base = 'apps/desktop/src/main/cindy-brain/';
  assert.equal(git('rev-parse', pinned + '^{commit}').trim(), pinned);
  const router = show(base + 'taskEventIndex.ts');
  for (const literal of ['did-task-state-changed', 'sessionId: event.sessionId', 'state: taskState(event.state)',
    'interactionKind', 'raw.activity === null']) assert.ok(router.includes(literal), literal);
  const subscriptions = show(base + 'subscriptionGateway.ts');
  assert.ok(subscriptions.includes('GHOST_SUB_QUEUE_MAX'));
  assert.ok(show('apps/desktop/src/shared/ghost.ts').includes('GHOST_SUB_QUEUE_MAX = 100'));
  assert.match(subscriptions, /dropped: e\.pendingDropped/);
  assert.match(show(base + 'hostToolPollGuard.ts'), /DEFAULT_POLL_THRESHOLD\s*=\s*6/);
  assert.match(show(base + 'nodeRuntimeBroker.desktop.ts'), /cwd: os\.tmpdir\(\)/);
  assert.match(show(base + 'nodeRuntimeWorkerProcess.ts'), /requireFromWorker\(entryPath\)/);
  assert.match(read(manifest.node.entry), /globalThis\.__CINDY_NODE__/);
  assert.match(show('packages/plugin-protocol/src/manifest.ts'), /resident 时不能再声明 idleTimeoutSeconds/);
  const tools = 'packages/lizi-mcps/src/xdt-helper/';
  assert.match(show(tools + 'list_sessions.ts'), /category: 'history'/);
  const devices = show(tools + '_history_devices.ts');
  assert.match(devices, /\${deviceId}::\${id}/);
  assert.match(devices, /return \{ \.\.\.result, \.\.\.device \}/);
  assert.match(devices, /if \(args\.device === "all" && args\.cursor\)/);
  const runtime = show(tools + 'session_control.ts').split("name: 'get_session_runtime'")[1];
  for (const literal of ["category: 'control'", 'phase: runtime.phase', 'record_status: runtime.recordStatus']) {
    assert.ok(runtime.includes(literal), literal);
  }
  assert.match(runtime, /normalized\.remote && !hasCallerContext\(deps\)/);
  assert.match(show(tools + 'session_control.ts'), /ctx\.hostCaller\?\.kind === 'plugin'/);
  assert.match(show(tools + '_payload.ts'), /data: \{ \.\.\.data, hint \}/);
  assert.deepEqual(reconciler.listArgs, { device: 'local', time_field: 'activity', order: 'desc', limit: 100, include_deleted: false });
});
test('macOS source carries the non-activating overlay and independent liveness checks', () => {
  const swift = read('native/mac/OverlayHost.swift');
  for (const literal of [
    'setActivationPolicy(.accessory)', 'canBecomeKey: Bool { false }', 'canBecomeMain: Bool { false }',
    'ignoresMouseEvents = true', 'level = .statusBar', '.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle',
    'orderFrontRegardless()', 'CGWindowListCopyWindowInfo', 'kCGWindowOwnerPID', 'kCGWindowLayer', 'kCGWindowBounds',
    'CABasicAnimation(keyPath: "opacity")', 'min(0.42,', 'makeProcessSource(identifier: parent, eventMask: .exit',
    'while let line = readLine()', 'if type == "shutdown"', 'systemUptime', 'flock(fd, LOCK_EX | LOCK_NB)',
  ]) assert.ok(swift.includes(literal), literal);
  assert.doesNotMatch(swift, /kCGWindowName|makeKeyAndOrderFront|CGRequestScreenCaptureAccess/);
});
