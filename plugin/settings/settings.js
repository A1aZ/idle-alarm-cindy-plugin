const { channelName, normalizeConfig } = globalThis.IdleAlarmConfig;
const { localeFor, strings } = globalThis.IdleAlarmI18n;

const byId = id => document.getElementById(id);
const channel = new BroadcastChannel(channelName);
const waiting = new Map();
const edits = new Map();
const sliders = ['intensity', 'breathPeriodSec', 'graceSeconds'];
const segments = ['visualMode', 'displayScope', 'taskScope'];
let config = normalizeConfig();
let status = { baseState: 'booting', runningCount: 0, waitingCount: 0 };
let locale = 'en';
let t = strings(locale);
let error;
let receivedState = false;
let receivedContext = false;

function setContext(context) {
  locale = localeFor(context);
  t = strings(locale);
  document.documentElement.lang = locale;
  document.title = t.title;
  for (const element of document.querySelectorAll('[data-text]')) element.textContent = t[element.dataset.text];
  byId('snoozeMinutes').setAttribute('aria-label', locale === 'zh-CN' ? '静音时长' : 'Snooze duration');
  for (const option of byId('snoozeMinutes').options) option.textContent = t.minutes(Number(option.value));
}

function secondsLeft(until) { return Math.max(0, Math.ceil((until - Date.now()) / 1000)); }

function remoteStatus() {
  const { remoteChecking, remoteMonitoring, remoteDiscovery, remoteRunningCount, remoteWaitingCount } = status;
  const hasTasks = remoteRunningCount + remoteWaitingCount > 0;
  const counts = t.counts(remoteRunningCount, remoteWaitingCount);
  let coverage;
  if (!remoteMonitoring) coverage = t.remotePaused;
  else if (remoteChecking || !remoteDiscovery) coverage = t.remoteChecking;
  else if (remoteDiscovery.errorCode || remoteDiscovery.discoveryError) coverage = t.remoteDiscoveryFailed;
  else if (!hasTasks && remoteDiscovery.limitedDevices > 0) {
    coverage = remoteDiscovery.partial ? t.remotePartial + ' · ' + t.remoteNoRecentTasks : t.remoteNoRecentTasks;
  } else if (remoteDiscovery.partial) coverage = t.remotePartial;
  else if (!remoteDiscovery.checkedDevices) coverage = t.remoteNoDevices;
  if (coverage) return hasTasks ? coverage + ' · ' + counts : coverage;
  return hasTasks ? counts : t.remoteNoTasks;
}

function renderStatus() {
  let label = t[status.baseState] ?? t.booting;
  if (status.isTesting) label = status.testPreviewUntilMs === null ? t.preparing : t.testing(secondsLeft(status.testPreviewUntilMs));
  else if (status.baseState === 'grace') label = t.grace(secondsLeft(status.graceUntilMs));
  else if (status.baseState === 'snoozed') label = t.snoozed(Math.ceil(secondsLeft(status.snoozeUntilMs) / 60));
  document.querySelector('.summary').dataset.active = String(status.visible === true);
  byId('status').textContent = label;
  const allDevices = status.taskScope === 'all-devices';
  byId('counts').textContent = allDevices
    ? t.localCounts + ' · ' + t.counts(status.localRunningCount, status.localWaitingCount)
    : t.counts(status.runningCount, status.waitingCount);
  byId('remoteCounts').hidden = !allDevices;
  byId('remoteCounts').textContent = allDevices ? t.remoteCounts + ' · ' + remoteStatus() : '';
  const displays = status.lockedDisplays ?? [];
  byId('displays').hidden = !displays.length;
  byId('displays').textContent = displays.length
    ? t[config.displayScope] + ' · ' + displays.map(d => d.name + ' (' + d.width + '×' + d.height + ')').join(', ') : '';
  byId('preview').textContent = status.isTesting ? t.stop : t.test;
  const snoozed = secondsLeft(status.snoozeUntilMs) > 0;
  const minutes = Number(byId('snoozeMinutes').value);
  byId('snooze').textContent = snoozed ? t.resume : minutes === 30 ? t.snooze
    : locale === 'zh-CN' ? '静音 ' + t.minutes(minutes) : 'Snooze for ' + t.minutes(minutes);
  byId('snoozeMinutes').disabled = snoozed;
  const issue = error ?? status.overlayError ?? status.configError ?? status.reconcileError;
  byId('diagnostics').hidden = !issue;
  byId('error').textContent = issue ? t[issue.code] ?? issue.message : '';
}

function output(key, value) {
  byId(key + 'Value').textContent = key === 'intensity' ? value + '%'
    : key === 'breathPeriodSec' ? t.secondsPerCycle(value) : t.seconds(value);
}

function render() {
  const value = key => edits.get(key)?.value ?? config[key];
  byId('enabled').checked = value('enabled');
  byId('waiting').checked = !value('waitingCountsAsIdle');
  for (const key of segments) {
    for (const radio of byId(key).querySelectorAll('input')) radio.checked = radio.value === value(key);
  }
  for (const key of sliders) {
    const amount = value(key);
    byId(key).value = amount;
    output(key, amount);
  }
  renderStatus();
}

function send(message, callback = () => {}, { delay = 1500, attempts = 4 } = {}) {
  const reqId = Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16)).join('-');
  const frame = { ...message, reqId };
  let timer;
  const finish = issue => {
    clearTimeout(timer);
    waiting.delete(reqId);
    error = issue ?? null;
    callback(issue);
    render();
  };
  const post = () => {
    channel.postMessage(frame);
    timer = setTimeout(() => {
      if (--attempts > 0) {
        fetch('/wake').catch(() => {});
        post();
      } else finish({ code: 'disconnected' });
    }, delay);
  };
  waiting.set(reqId, finish);
  post();
}

function patch(key, value, debounce = 0) {
  clearTimeout(edits.get(key)?.timer);
  const edit = { value };
  edits.set(key, edit);
  edit.timer = setTimeout(() => {
    send({ type: 'patch-config', patch: { [key]: value } }, () => {
      if (edits.get(key) === edit) edits.delete(key);
    });
  }, debounce);
}

channel.onmessage = ({ data: message }) => {
  if (message?.type === 'host-context-changed') {
    receivedContext = true;
    setContext(message.context);
  } else if (message?.type === 'state-snapshot') {
    receivedState = true;
    if (message.context) {
      receivedContext = true;
      if (locale !== localeFor(message.context)) setContext(message.context);
    }
    config = normalizeConfig(message.config);
    status = message.status;
    waiting.get(message.reqId)?.(message.error);
  } else return;
  render();
};

byId('enabled').addEventListener('change', event => patch('enabled', event.target.checked));
byId('waiting').addEventListener('change', event => patch('waitingCountsAsIdle', !event.target.checked));
for (const key of segments) {
  byId(key).addEventListener('change', event => patch(key, event.target.value));
}
for (const key of sliders) {
  byId(key).addEventListener('input', event => {
    output(key, event.target.valueAsNumber);
    patch(key, event.target.valueAsNumber, 60);
  });
}
byId('snoozeMinutes').addEventListener('change', renderStatus);
byId('snooze').addEventListener('click', () => send({
  type: 'control', action: status.snoozeUntilMs > Date.now() ? 'resume' : 'snooze',
  snoozeMinutes: Number(byId('snoozeMinutes').value),
}));
byId('preview').addEventListener('click', () => send({
  type: 'control', action: status.isTesting ? 'stop_test' : 'test',
}, undefined, { delay: 1500, attempts: 31 }));
byId('retry').addEventListener('click', () => {
  fetch('/wake').catch(() => {});
  send({ type: 'retry-overlay' }, undefined, { delay: 1500, attempts: 31 });
});

const get = async url => {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error('Preference request failed.');
  return response.json();
};
setContext();
render();
get('/app-context').then(result => {
  if (!receivedContext && result?.ok) { setContext(result.context); render(); }
}).catch(() => {});
get('/kv').then(result => {
  if (!receivedState) { config = normalizeConfig(result); render(); }
}).catch(() => {});
fetch('/wake').catch(() => {});
send({ type: 'get-state' }, undefined, { delay: 500, attempts: 5 });
setInterval(renderStatus, 500);
