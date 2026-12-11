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
  window.fixtureRemote = { ok: true, groups: [{
    deviceId: 'peer', ok: true, available: true, local: false, hasMore: false, nextCursor: null,
    sessions: [{ id: 'peer::remote-task', status: 'active' }],
  }] };
  window.cindy = {
    onHostMessage(callback) { window.deliver = callback; },
    host: { call: async (_, tool, args) => {
      if (tool === 'get_session_runtime') return { ok: true,
        phase: args.session_id === 'peer::remote-task' && !window.fixtureRemote.groups.some(group => group.sessions?.length)
          ? 'completed' : 'running', record_status: 'active' };
      if (args.device === 'all') return window.fixtureRemote;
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
  const wait = async (check, message, attempts = 100) => {
    for (let i = 0; i < attempts; i++) {
      if (await check()) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error(message);
  };
  const verify = (condition, message) => { if (!condition) throw new Error(message); };
  const element = (iframe, id) => iframe.contentDocument.getElementById(id);
  const pref = async () => (await fetch('/kv')).json();
  const remoteCounts = () => element(first, 'remoteCounts').textContent;
  function refreshRemote(payload) {
    logic.contentWindow.fixtureRemote = { ok: true, ...payload };
    logic.contentWindow.deliver({ type: 'tool-call', tool: 'idle_alarm_control', callId: 'fixture-refresh',
      args: { action: 'reconcile' } });
  }

  (async () => {
    await wait(() => element(first, 'status')?.textContent === 'Working', 'English working status');
    await wait(() => element(second, 'status')?.textContent === 'Working', 'second page status');
    verify(first.contentDocument.documentElement.lang === 'en', 'English language');
    const scope = element(first, 'taskScope');
    verify(scope.querySelector('[value="all-devices"]').checked, 'all online scope default');
    verify(scope.querySelector('legend').textContent === 'Computers to monitor', 'English scope label');
    verify(remoteCounts() === 'Other computers · 1 running · 0 waiting', 'English remote counts');
    const localGroup = { deviceId: 'local-group', local: true, ok: true, available: true, sessions: [], hasMore: false };
    refreshRemote({ groups: [localGroup], partial: true, discoveryError: 'DEVICE_DISCOVERY_FAILED' });
    await wait(() => remoteCounts().includes('Could not discover remote computers'), 'English discovery failure', 300);
    logic.contentWindow.deliver({ type: 'host-context-changed', ok: true, context: { uiLocale: 'zh-TW' } });
    await wait(() => element(first, 'status')?.textContent === '工作中', 'live Chinese language switch');
    verify(second.contentDocument.documentElement.lang === 'zh-CN', 'second page language switch');
    verify(scope.querySelector('legend').textContent === '任务统计范围', 'Chinese scope label');
    verify(remoteCounts() === '其他电脑 · 未能发现远端电脑 · 运行中 1 · 等待操作 0', 'Chinese discovery failure and retained count');
    refreshRemote({ groups: [localGroup] });
    await wait(() => remoteCounts().includes('未查到远端电脑'), 'Chinese no computers found', 300);
    refreshRemote({ groups: [localGroup, {
      deviceId: 'peer', local: false, ok: true, available: true, sessions: [], hasMore: false,
    }] });
    await wait(() => remoteCounts() === '其他电脑 · 已检查，未发现运行或等待中的任务', 'Chinese confirmed zero tasks', 300);
    logic.contentWindow.deliver({ type: 'host-context-changed', ok: true, context: { uiLocale: 'en-US' } });
    await wait(() => remoteCounts() === 'Other computers · No running or waiting tasks found', 'English confirmed zero tasks');
    refreshRemote({ groups: [localGroup, {
      deviceId: 'peer', local: false, ok: true, available: true, hasMore: true, nextCursor: 'more-history',
      sessions: Array.from({ length: 12 }, (_, index) => ({ id: 'peer::history-' + index, status: 'archived' })),
    }] });
    await wait(() => remoteCounts() === 'Other computers · No running or waiting tasks found among the recent tasks checked',
      'English zero limited to the pages checked', 300);
    logic.contentWindow.deliver({ type: 'host-context-changed', ok: true, context: { uiLocale: 'zh-TW' } });
    await wait(() => remoteCounts() === '其他电脑 · 已检查的近期任务中未发现运行或等待中的任务',
      'Chinese zero limited to the pages checked');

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
