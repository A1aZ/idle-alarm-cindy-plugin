import { dot, measure, rect, rule, text } from './canvas.js';
import { clamp, clickedAt, ease, lerp, runningAt } from './timeline.js';

export const desktopWidth = 1040;
export const desktopHeight = 624;
export const desktopScale = 1.25;
const clickTarget = { x: 962, y: 306 };

// The default dark theme of Cindy Desktop 0.1.172, adjusted for screen legibility.
const theme = {
  background: '#181818',
  input: '#1f1f1f',
  selected: '#3c3f43',
  border: '#343434',
  text: '#e4e4e4',
  secondary: '#b9b9ba',
  muted: '#98989a',
  action: '#eeeeee',
  focus: '#83aaf0',
  running: '#8ee0ad',
};

const demo = {
  zh: {
    newTask: '新建任务',
    search: '搜索',
    inbox: '收件箱',
    buddies: '伙伴',
    pinned: '置顶',
    projects: '项目',
    plugins: '插件',
    settings: '设置',
    docs: '更新文档',
    tests: '运行单元测试',
    header: '重构页头',
    prompt: '请更新 README 里的快速开始部分。',
    nextPrompt: '请运行单元测试并汇总结果。',
    docsStart: '我先查看 README，确认快速开始的步骤。',
    docsDone: '已更新快速开始，现在可以按步骤启动示例。',
    testsStart: '我会运行测试，然后汇总结果。',
    edit: '编辑了 1 个文件',
    read: '读取了 1 个文件',
    run: '正在运行测试',
    editResult: '已精简快速开始步骤',
    working: '正在执行',
    idle: '已完成',
    continue: '继续对话…',
    model: '示例模型',
    local: '本地',
  },
  en: {
    newTask: 'New task',
    search: 'Search',
    inbox: 'Inbox',
    buddies: 'Buddies',
    pinned: 'Pinned',
    projects: 'Projects',
    plugins: 'Plugins',
    settings: 'Settings',
    docs: 'Update docs',
    tests: 'Run unit tests',
    header: 'Refactor header',
    prompt: 'Update the quick start section in the README.',
    nextPrompt: 'Run the unit tests and summarize the results.',
    docsStart: 'I’ll check the quick start steps in the README.',
    docsDone: 'The quick start is updated with steps to launch the demo.',
    testsStart: 'I’ll run the tests, then summarize the results.',
    edit: 'Edited 1 file',
    read: 'Read 1 file',
    run: 'Running tests',
    editResult: 'Simplified quick start steps',
    working: 'Working',
    idle: 'Completed',
    continue: 'Continue chatting…',
    model: 'Demo model',
    local: 'Local',
  },
};

const icons = Object.fromEntries(Object.entries({
  sidebar: 'M3 5h18v14H3z M9 5v14',
  compose: 'M13 6H5v14h14v-8 M11 14l1-4 7-7 3 3-7 7z',
  plus: 'M12 5v14 M5 12h14',
  search: 'M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0m-1 5 5 5',
  inbox: 'm4 5-2 9v5h20v-5l-2-9z M2 14h6l2 3h4l2-3h6',
  buddies: 'M14 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M3 20v-2q0-4 7-4t7 4v2 M17 4q5 2 2 7m0 3q3 1 3 4v2',
  folder: 'M3 6h7l2 2h9v11H3z',
  plugin: 'M4 8h6a3 3 0 1 1 4 0h6v5a3 3 0 1 0 0 4v4H4v-6a3 3 0 1 0 0-4z',
  settings: 'M9.5 3h5l.7 3 2 1.2 3-.9 2.4 4.2-2.3 2.1v2.3l2.3 2.2-2.4 4.1-3-.9-2 1.2-.7 2.5h-5l-.7-2.5-2-1.2-3 .9-2.4-4.1 2.3-2.2v-2.3l-2.3-2.1 2.4-4.2 3 .9 2-1.2z M15 13.5a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  chat: 'M4 4h16v13H9l-5 4z',
  chevron: 'm9 6 6 6-6 6',
  down: 'm6 9 6 6 6-6',
  panel: 'M3 5h18v14H3z M15 5v14',
  terminal: 'M3 5h18v14H3z M6 9l3 3-3 3 M12 15h5',
  more: 'M5 12h.1 M12 12h.1 M19 12h.1',
  check: 'm5 12 4 4L19 6',
  attach: 'm8 13 7-7a3 3 0 0 1 4 4L10 20a5 5 0 0 1-7-7l9-9',
  bolt: 'm13 2-9 12h7l-1 8 10-12h-7z',
  mic: 'M9 8v3a3 3 0 0 0 6 0V6a3 3 0 0 0-6 0z M5 11a7 7 0 0 0 14 0 M12 18v4',
  arrow: 'M12 19V5 M6 11l6-6 6 6',
  file: 'M5 3h9l5 5v13H5z M14 3v6h5 M8 13h8 M8 17h7',
  copy: 'M8 8h12v13H8z M16 8V3H3v13h5',
  sparkle: 'M12 2q0 10 10 10-10 0-10 10 0-10-10-10 10 0 10-10z',
}).map(([name, path]) => [name, new Path2D(path)]));

function icon(ctx, name, x, y, size, color = theme.secondary) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 24, size / 24);
  ctx.strokeStyle = color;
  ctx.lineWidth = name === 'more' ? 3 : 1.65;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke(icons[name]);
  ctx.restore();
}

function pulse(ctx, x, y, time) {
  const opacity = .17 + .11 * Math.sin(time * 6);
  dot(ctx, x, y, 10, `rgba(142,224,173,${opacity})`);
  dot(ctx, x, y, 4.25, theme.running);
}

function label(ctx, value, x, y, size = 18, color = theme.text, weight = 500) {
  text(ctx, value, x, y, size, color, { weight });
}

function sidebarItem(ctx, labelText, glyph, y) {
  icon(ctx, glyph, 39, y - 18, 21);
  label(ctx, labelText, 75, y, 20);
}

function taskRow(ctx, title, y, time, selected, running) {
  if (selected) rect(ctx, 29, y - 24, 207, 34, 16, theme.selected);
  if (running) pulse(ctx, 49, y - 6, time);
  else icon(ctx, 'chat', 41, y - 15, 16, theme.muted);
  label(ctx, title, 68, y, 17, selected ? theme.text : theme.secondary, selected ? 650 : 500);
}

function sidebar(ctx, data, time, next, running) {
  rect(ctx, 30, 80, 205, 36, 18, '#272727', theme.border);
  icon(ctx, 'compose', 40, 88, 21, theme.action);
  label(ctx, data.newTask, 75, 105, 20, theme.action, 650);

  sidebarItem(ctx, data.search, 'search', 144);
  sidebarItem(ctx, data.inbox, 'inbox', 178);
  sidebarItem(ctx, data.buddies, 'buddies', 212);

  label(ctx, data.pinned, 40, 260, 15, theme.muted, 650);
  taskRow(ctx, data.header, 292, time, false, false);

  label(ctx, data.projects, 40, 340, 15, theme.muted, 650);
  icon(ctx, 'plus', 207, 326, 16, theme.muted);
  icon(ctx, 'down', 33, 355, 15, theme.secondary);
  icon(ctx, 'folder', 54, 352, 20, theme.secondary);
  label(ctx, 'demo-app', 81, 369, 18, theme.text, 650);
  taskRow(ctx, next ? data.tests : data.docs, 408, time, true, running);
  taskRow(ctx, next ? data.docs : data.tests, 444, time, false, false);

  rule(ctx, 29, 528, 236, theme.border);
  sidebarItem(ctx, data.plugins, 'plugin', 559);
  sidebarItem(ctx, data.settings, 'settings', 590);
}

function chrome(ctx, data, next) {
  for (const [index, color] of ['#ff5f57', '#febc2e', '#28c840'].entries()) {
    dot(ctx, 36 + index * 20, 43, 6, color);
  }
  icon(ctx, 'sidebar', 103, 33, 22, theme.secondary);
  label(ctx, 'Cindy', 140, 50, 21, theme.text, 700);
  label(ctx, next ? data.tests : data.docs, 278, 51, 23, theme.action, 680);
  icon(ctx, 'more', 895, 33, 20);
  icon(ctx, 'terminal', 933, 33, 21);
  icon(ctx, 'panel', 974, 33, 21);
  rule(ctx, 15, 68, 1025, theme.border);
}

function conversation(ctx, data, time, next, running) {
  const userMessage = next ? data.nextPrompt : data.prompt;
  const messageX = 995 - Math.ceil(measure(ctx, userMessage, 21, { weight: 550 }) + 36);
  rect(ctx, messageX, 109, 995 - messageX, 59, 13, theme.input, theme.border);
  label(ctx, userMessage, messageX + 18, 145, 21, theme.action, 550);

  icon(ctx, 'sparkle', 279, 193, 19, theme.text);
  label(ctx, 'Cindy', 307, 210, 19, theme.text, 700);
  const intro = next ? data.testsStart : data.docsStart;
  const streamed = next ? ease(13.06, 13.59, time) : ease(0, 1.25, time);
  const answer = intro.slice(0, Math.ceil(intro.length * streamed));
  label(ctx, answer, 307, 248, 21);
  if (running && streamed < 1 && Math.floor(time * 5) % 2 === 0) {
    rect(ctx, 311 + measure(ctx, answer, 21), 231, 2, 20, 1, theme.focus);
  }

  const expanded = next ? 0 : ease(clickedAt, clickedAt + .25, time);
  const hasEdited = !running || time >= 1.35;
  const action = next ? data.run : hasEdited ? data.edit : data.read;
  const rowTop = 282;
  const rowHeight = 48;
  const resultHeight = 71;
  rect(ctx, 304, rowTop, 688, rowHeight, 8, expanded ? '#282a2d' : theme.input, expanded ? '#52627b' : theme.border);
  icon(ctx, next ? 'terminal' : 'file', 320, 296, 20, theme.secondary);
  label(ctx, action, 352, 313, 19, theme.text, 640);
  label(ctx, next ? 'npm test' : 'README.md', 562, 312, 17, theme.muted);
  if (running) pulse(ctx, 920, 306, time);
  else icon(ctx, 'check', 910, 296, 20, theme.running);
  icon(ctx, expanded > .5 ? 'down' : 'chevron', clickTarget.x - 10, clickTarget.y - 10, 20,
    expanded ? theme.focus : theme.secondary);

  if (expanded > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(304, rowTop + rowHeight, 688, resultHeight * expanded);
    ctx.clip();
    const resultTop = rowTop + rowHeight + 7;
    rect(ctx, 321, resultTop, 671, 57, 8, '#212223', theme.border);
    rule(ctx, 322, resultTop + 28, 991, theme.border);
    text(ctx, 'README.md', 338, resultTop + 20, 16, theme.secondary, { mono: true });
    icon(ctx, 'check', 337, resultTop + 35, 15, theme.running);
    label(ctx, data.editResult, 360, resultTop + 49, 17, theme.text);
    ctx.restore();
  }

  const statusY = 374 + resultHeight * expanded;
  if (running) {
    pulse(ctx, 316, statusY - 6, time);
    label(ctx, data.working, 336, statusY, 19, theme.running, 600);
    for (let index = 0; index < 3; index++) {
      const alpha = .43 + .32 * Math.sin(time * 7 - index);
      dot(ctx, 475 + index * 11, statusY - 6, 2.5, `rgba(142,224,173,${alpha})`);
    }
  } else {
    label(ctx, data.docsDone, 307, statusY, 20);
    icon(ctx, 'copy', 309, statusY + 13, 17, theme.muted);
    icon(ctx, 'check', 341, statusY + 12, 18, theme.running);
    label(ctx, data.idle, 367, statusY + 28, 15, theme.muted);
  }
}

function composer(ctx, data, time, running) {
  const typing = time >= 12.56 && time < 13;
  const length = Math.ceil(data.nextPrompt.length * ease(12.53, 12.92, time));
  rect(ctx, 275, 499, 723, 92, 17, theme.input, typing ? '#656a72' : theme.border);
  label(ctx, typing ? data.nextPrompt.slice(0, length) : data.continue, 296, 534, 20,
    typing ? theme.text : theme.muted);
  icon(ctx, 'plus', 296, 552, 21);
  icon(ctx, 'attach', 332, 553, 19);
  rect(ctx, 370, 550, 66, 27, 13, '#272727');
  icon(ctx, 'bolt', 380, 555, 16);
  label(ctx, data.local, 400, 569, 13, theme.secondary, 630);
  icon(ctx, 'mic', 922, 551, 20, theme.secondary);
  const modelWidth = Math.ceil(measure(ctx, data.model, 17, { weight: 550 }) + 48);
  const modelX = 909 - modelWidth;
  rect(ctx, modelX, 547, modelWidth, 32, 16, '#272727');
  label(ctx, data.model, modelX + 14, 569, 17, theme.secondary, 550);
  icon(ctx, 'down', 882, 555, 16, theme.muted);

  const active = running || typing;
  rect(ctx, 955, 545, 32, 32, 11, active ? theme.action : '#323232');
  if (running) rect(ctx, 965, 555, 12, 12, 2, theme.background);
  else icon(ctx, 'arrow', 963, 553, 16, active ? theme.background : '#7c7c7d');
}

export function drawDesktop(ctx, time, language) {
  const data = demo[language];
  const running = runningAt(time);
  const next = time >= 13;
  ctx.save();
  ctx.scale(desktopScale, desktopScale);
  ctx.fillStyle = '#111113';
  ctx.fillRect(0, 0, desktopWidth, desktopHeight);
  rect(ctx, 14, 16, 1012, 590, 14, theme.background, '#414143');
  rect(ctx, 16, 69, 231, 535, [0, 0, 0, 12], '#191919');
  ctx.fillStyle = theme.border;
  ctx.fillRect(247, 17, 1, 588);
  chrome(ctx, data, next);
  sidebar(ctx, data, time, next, running);
  conversation(ctx, data, time, next, running);
  composer(ctx, data, time, running);
  ctx.restore();
}

export function drawDesktopPointer(ctx, time) {
  ctx.clearRect(0, 0, desktopWidth * desktopScale, desktopHeight * desktopScale);
  if (time < 8.72 || time >= 10.76) return;

  ctx.save();
  ctx.scale(desktopScale, desktopScale);
  const travel = ease(8.78, clickedAt, time);
  const exit = ease(10.24, 10.76, time);
  const x = lerp(desktopWidth - 2, clickTarget.x, travel) - 10 * exit;
  const y = lerp(370, clickTarget.y, travel) + 9 * exit;
  const ripple = clamp((time - clickedAt) / .82);

  if (time >= clickedAt && ripple < 1) {
    ctx.beginPath();
    ctx.arc(clickTarget.x, clickTarget.y, 7 + 46 * ripple, 0, Math.PI * 2);
    ctx.lineWidth = 3.8 - ripple * 1.8;
    ctx.strokeStyle = `rgba(169,206,255,${.92 * (1 - ripple)})`;
    ctx.stroke();
  }
  ctx.translate(x, y);
  ctx.globalAlpha = 1 - exit;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(4, 34);
  ctx.lineTo(12, 25);
  ctx.lineTo(20, 38);
  ctx.lineTo(26, 34);
  ctx.lineTo(18, 21);
  ctx.lineTo(31, 19);
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#121217';
  ctx.lineWidth = 3.6;
  ctx.fillStyle = '#f2f7ff';
  ctx.stroke();
  ctx.fill();
  ctx.restore();
}
