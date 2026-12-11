'use strict';

if (location.pathname !== '/') {
  window.fixtureErrors = [];
  console.error = (...args) => window.fixtureErrors.push(args.map(String).join(' '));
  window.addEventListener('error', event => window.fixtureErrors.push(event.message || event.target.src), true);
  window.addEventListener('unhandledrejection', event => window.fixtureErrors.push(String(event.reason)));
}

if (location.pathname === '/settings/index.html') {
  // Error collection is installed before the packaged deferred scripts.
} else if (location.pathname === '/logic') {
  let nodeState = { ok: true, overlayRunning: false, visible: false, lockedDisplays: [] };
  window.cindy = {
    onHostMessage(callback) { window.deliver = callback; },
    host: { call: async (_, tool, args) => {
      if (tool !== 'list_sessions') return { ok: true, phase: 'running', record_status: 'active' };
      if (args.device === 'all') return { ok: true, groups: [{
        deviceId: 'peer', ok: true, available: true, local: false, hasMore: false, nextCursor: null,
        sessions: [{ id: 'peer::remote-task', status: 'active' }],
      }] };
      return { ok: true, sessions: [{ id: 'test-task', status: 'active' }], hasMore: false };
    } },
    node: { request: async ({ method, params }) => {
      if (method === 'overlay/sync') {
        nodeState = { ...nodeState, visible: params.active, overlayRunning: params.active };
      }
      return { ok: true, result: nodeState };
    } },
    request: async () => ({ ok: true, context: { uiLocale: 'en-US' } }),
    send: async () => {},
  };
} else {
  const logic = document.querySelector('#logic');
  const first = document.querySelector('#first');
  const second = document.querySelector('#second');
  const channel = new BroadcastChannel('idle-alarm-cindy-plugin');
  const received = [];
  channel.onmessage = ({ data }) => received.push([data.type, data.status?.baseState]);
  const wait = async (check, message) => {
    for (let i = 0; i < 100; i++) {
      if (await check()) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error(message);
  };
  const verify = (condition, message) => { if (!condition) throw new Error(message); };
  const element = (iframe, id) => iframe.contentDocument.getElementById(id);
  const pref = async () => (await fetch('/kv')).json();

  (async () => {
    await wait(() => element(first, 'status')?.textContent === 'Working', 'English working status');
    await wait(() => element(second, 'status')?.textContent === 'Working', 'second page status');
    verify(first.contentDocument.documentElement.lang === 'en', 'English language');
    const scope = element(first, 'taskScope');
    verify(scope.querySelector('[value="all-devices"]').checked, 'all online scope default');
    verify(scope.querySelector('legend').textContent === 'Computers to monitor', 'English scope label');
    verify(element(first, 'remoteCounts').textContent === 'Other computers · 1 running · 0 waiting', 'English remote counts');
    logic.contentWindow.deliver({ type: 'host-context-changed', ok: true, context: { uiLocale: 'zh-TW' } });
    await wait(() => element(first, 'status')?.textContent === '工作中', 'live Chinese language switch');
    verify(second.contentDocument.documentElement.lang === 'zh-CN', 'second page language switch');
    verify(scope.querySelector('legend').textContent === '任务统计范围', 'Chinese scope label');
    verify(element(first, 'remoteCounts').textContent === '其他电脑 · 运行中 1 · 等待操作 0', 'Chinese remote counts');

    const one = first.contentDocument.documentElement;
    const two = second.contentDocument.documentElement;
    one.style.setProperty('--text-primary', 'rgb(25, 25, 25)');
    two.style.setProperty('--text-primary', 'rgb(230, 230, 230)');
    verify(first.contentWindow.getComputedStyle(first.contentDocument.body).color === 'rgb(25, 25, 25)', 'light theme token');
    verify(second.contentWindow.getComputedStyle(second.contentDocument.body).color === 'rgb(230, 230, 230)', 'dark theme token');
    verify(one.scrollWidth <= 320 && two.scrollWidth <= 320, '320px content fits');
    element(first, 'visualMode').querySelector('[value="fullscreen"]').click();
    element(second, 'waiting').click();
    await wait(async () => {
      const settings = await pref();
      return settings.waitingCountsAsIdle === false && settings.visualMode === 'fullscreen';
    }, 'two edits merge in KV');
    await wait(() => element(first, 'waiting').checked &&
      element(second, 'visualMode').querySelector('[value="fullscreen"]').checked, 'pages receive merged settings');
    scope.querySelector('[value="local-only"]').click();
    await wait(async () => (await pref()).taskScope === 'local-only' && element(second, 'remoteCounts').hidden &&
      element(second, 'taskScope').querySelector('[value="local-only"]').checked, 'local scope saves and updates both pages');

    element(first, 'preview').click();
    await wait(() => element(first, 'preview').textContent === '停止测试', 'preview button updates');
    element(first, 'preview').click();
    await wait(() => element(second, 'preview').textContent === '测试闪烁 5 秒', 'preview stops on both pages');
    element(second, 'snooze').click();
    await wait(() => element(first, 'status')?.textContent.startsWith('已静音'), 'live snooze state');
    element(first, 'snooze').click();
    await wait(() => element(second, 'status')?.textContent === '工作中', 'resume returns to working');
    await fetch('/test-result', { method: 'POST', body: 'pass' });
  })().catch(error => fetch('/test-result', { method: 'POST', body: 'fail: ' + JSON.stringify({
    message: error.message, actual: element(first, 'status')?.textContent,
    settings: typeof first.contentWindow.IdleAlarmConfig,
    logic: typeof logic.contentWindow.IdleAlarmController,
    errors: logic.contentWindow.fixtureErrors,
    settingsErrors: first.contentWindow.fixtureErrors,
    received: received.slice(-15),
  }) }));
}
