import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const browser = [
  process.env.CINDY_TEST_CHROMIUM,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium',
].find(candidate => candidate && existsSync(candidate));

test('isolated Chromium settings exercise bilingual live updates, host theme and two-page edits', {
  skip: !browser && 'Set CINDY_TEST_CHROMIUM to a local Chromium executable.',
  timeout: 45_000,
}, async t => {
  const plugin = new URL('../plugin/', import.meta.url);
  const fixture = await readFile(new URL('./settings-fixture.js', import.meta.url));
  const profile = await mkdtemp(join(tmpdir(), 'idle-alarm-cindy-plugin-browser-'));
  let preferences = {};
  let report;
  const completion = new Promise(resolve => { report = resolve; });
  const resources = new Set([
    '/main.js', '/lib/config.js', '/lib/i18n.js', '/lib/state-machine.js', '/lib/reconciler.js', '/lib/controller.js',
    '/settings/index.html', '/settings/settings.js', '/settings/settings.css',
  ]);
  const server = createServer(async (request, reply) => {
    const route = request.url;
    const send = (type, body) => { reply.setHeader('Content-Type', type); reply.end(body); };
    reply.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'");
    reply.setHeader('Cache-Control', 'no-store');
    if (route === '/kv') {
      if (request.method === 'PUT') {
        const parts = [];
        for await (const part of request) parts.push(part);
        preferences = JSON.parse(Buffer.concat(parts));
        reply.statusCode = 204;
        return reply.end();
      }
      return send('application/json', JSON.stringify(preferences));
    }
    if (route === '/app-context') return send('application/json', '{"ok":true,"context":{"uiLocale":"en-US"}}');
    if (route === '/wake') return send('application/json', '{"state":"running"}');
    if (route === '/test-result' && request.method === 'POST') {
      const parts = [];
      for await (const part of request) parts.push(part);
      report(Buffer.concat(parts).toString());
      reply.statusCode = 204;
      return reply.end();
    }
    if (route === '/fixture.js') return send('text/javascript; charset=utf-8', fixture);
    if (route === '/logic') return send('text/html', '<!doctype html><script src="/fixture.js"></script><script src="/main.js"></script>');
    if (route === '/') {
      return send('text/html', '<!doctype html><iframe id="logic" src="/logic" hidden></iframe>' +
        '<iframe id="first" width="320" height="800" src="/settings/index.html"></iframe>' +
        '<iframe id="second" width="320" height="800" src="/settings/index.html"></iframe>' +
        '<script src="/fixture.js"></script>');
    }
    if (resources.has(route)) {
      const type = route.endsWith('.html') ? 'text/html' : route.endsWith('.css') ? 'text/css' : 'text/javascript';
      const contents = await readFile(new URL(route.slice(1), plugin), 'utf8');
      return send(type + '; charset=utf-8', route.endsWith('.html')
        ? contents.replace('<head>', '<head><script src="/fixture.js"></script>') : contents);
    }
    reply.statusCode = 404;
    reply.end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const chromium = spawn(browser, [
    '--headless=new', '--no-first-run', '--disable-background-networking', '--disable-component-update',
    '--user-data-dir=' + profile, '--remote-debugging-port=0', 'http://127.0.0.1:' + server.address().port,
  ], { windowsHide: true, stdio: 'ignore' });
  chromium.on('error', error => report(error.message));
  t.after(async () => {
    try {
      const [port, endpoint] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).trim().split(/\r?\n/);
      const socket = new WebSocket('ws://127.0.0.1:' + port + endpoint);
      socket.addEventListener('open', () => socket.send('{"id":1,"method":"Browser.close"}'), { once: true });
      await Promise.race([new Promise(resolve => {
        socket.addEventListener('close', resolve, { once: true });
        socket.addEventListener('error', resolve, { once: true });
      }), sleep(1000, undefined, { ref: false })]);
      socket.close();
    } catch {}
    if (chromium.exitCode === null && chromium.signalCode === null) chromium.kill();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    assert.ok(profile.startsWith(join(tmpdir(), 'idle-alarm-cindy-plugin-browser-')));
    await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  });
  const outcome = await Promise.race([completion, sleep(12_000, 'browser result timed out', { ref: false })]);
  assert.equal(outcome, 'pass');
});
