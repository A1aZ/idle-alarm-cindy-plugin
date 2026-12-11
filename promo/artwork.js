import {
  alarmAt, chapters, clamp, copy, ease, modeAt, runningAt, sceneAt,
} from './timeline.js';
import { dot, gradient, measure, rect, rule, system, text } from './canvas.js';

export const width = 1920;
export const height = 1080;
const mint = '#a8eddb';
const red = '#ff7b83';

function mark(ctx, x, y, size, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 48, size / 48);
  rect(ctx, 0, 0, 48, 48, 13, '#131e24', '#516365');
  ctx.beginPath();
  ctx.moveTo(9, 25);
  ctx.lineTo(17, 25);
  ctx.lineTo(21, 16);
  ctx.lineTo(27, 32);
  ctx.lineTo(32, 25);
  ctx.lineTo(39, 25);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.3;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();
}

export function drawSideScreen(ctx, language) {
  const [title, activity, display, status] = copy[language].side;
  ctx.fillStyle = gradient(ctx, 640, 500, [[0, '#162932'], [1, '#0c151e']]);
  ctx.fillRect(0, 0, 640, 500);
  text(ctx, title, 34, 59, 27, '#d0dfe3', { weight: 650 });
  dot(ctx, 588, 49, 5, '#8cbbb9');
  rule(ctx, 34, 83, 606, '#49616b');
  text(ctx, activity, 35, 126, 19, '#96aeb7', { mono: true, tracking: 2 });
  rect(ctx, 34, 154, 572, 214, 16, '#15232c', '#3e5763');
  for (const y of [203, 255, 307]) rule(ctx, 53, y, 587, '#304752');
  ctx.beginPath();
  const values = [54, 58, 53, 66, 61, 77, 68, 78, 119, 71, 91, 65, 76, 75, 91, 83, 101, 93, 119, 104, 108];
  values.forEach((value, index) => ctx.lineTo(53 + index * 26.55, 356 - value * 1.32));
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#82b9b6';
  ctx.stroke();
  text(ctx, display, 36, 428, 22, '#aabfc8', { mono: true });
  text(ctx, status, 606, 428, 22, '#aabfc8', { mono: true, align: 'right' });
}

function fade(ctx, x, y, w, h, from, to, colors) {
  const shade = ctx.createLinearGradient(...from, ...to);
  for (const [offset, color] of colors) shade.addColorStop(offset, color);
  ctx.fillStyle = shade;
  ctx.fillRect(x, y, w, h);
}

function badge(ctx, label, right, y, accent) {
  ctx.font = `600 25px ${system}`;
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  const w = Math.ceil(ctx.measureText(label).width) + 76;
  rect(ctx, right - w, y, w, 47, 9, '#111b22', '#46545d');
  dot(ctx, right - w + 22, y + 24, 4, accent);
  text(ctx, label, right - w + 39, y + 32, 25, '#ecf3f3', { weight: 600 });
}

function modePanel(ctx, strings, fullscreen) {
  const labels = [strings.edge, strings.fullscreen];
  const slot = Math.max(228, ...labels.map(label => Math.ceil(measure(ctx, label, 18, { weight: 650 }) + 70)));
  const panelWidth = slot * 2 + 6;
  const x = 1854 - panelWidth;
  const y = 682;
  rect(ctx, x, y, panelWidth, 53, 10, '#101920', '#46545d');
  rect(ctx, x + (fullscreen ? slot + 4 : 4), y + 4, slot - 2, 45, 7, '#382329');
  for (const [index, label] of labels.entries()) {
    const dx = x + index * slot;
    const active = fullscreen === (index === 1);
    rect(ctx, dx + 20, y + 18, 22, 16, 3, index ? '#713943' : null, active ? red : '#93a1a9');
    text(ctx, label, dx + 53, y + 34, 18, active ? '#ffb7ba' : '#b5c3c9', { weight: 650 });
  }
}

function caption(ctx, strings, scene, alpha) {
  ctx.save();
  ctx.globalAlpha = alpha;
  text(ctx, strings.titles[scene], 64, 907, 75, '#f4f8f7', { weight: 680 });
  text(ctx, strings.subtitles[scene], 69, 966, 36, '#c3d0d5');
  ctx.restore();
}

export function drawFilm(ctx, studio, time, language, mode) {
  const strings = copy[language];
  const scene = sceneAt(time);
  const active = alarmAt(time);
  const accent = active > .2 ? red : mint;
  const brand = ease(13.64, 14.24, time) * (1 - ease(15.48, 15.98, time));
  const fadeIn = scene === 0 ? 1 : ease(chapters[scene], chapters[scene] + .22, time);
  const loop = ease(15.71, 16, time);
  ctx.drawImage(studio, 0, 0, width, height);
  fade(ctx, 0, 0, width, 210, [0, 0], [0, 210], [[0, '#080e14db'], [1, '#080e1400']]);
  fade(ctx, 0, 742, width, 338, [0, 742], [0, 1080], [[0, '#080e1400'], [.66, '#080e14dc'], [1, '#080e14']]);

  ctx.save();
  ctx.globalAlpha = 1 - brand;
  mark(ctx, 64, 54, 54, accent);
  text(ctx, strings.masthead, 136, 77, 23, '#edf3f3', { weight: 750, tracking: 3.4 });
  text(ctx, strings.mastheadByline, 137, 103, 16, '#a5b9c0', { mono: true, tracking: 1.45 });

  const topStatus = scene === 3 ? strings.restart :
    runningAt(time) ? strings.live : active < .2 ? strings.grace : strings.idle;
  text(ctx, topStatus, 1854, 89, 24, '#dfecee', { weight: 600, align: 'right' });
  dot(ctx, 1835 - ctx.measureText(topStatus).width, 81, 5.5, accent);
  ctx.restore();

  if (scene === 1 && active > .05) {
    ctx.save();
    ctx.globalAlpha = active * (1 - ease(8.22, 8.5, time));
    badge(ctx, strings.follow, 1854, 766, red);
    ctx.restore();
  }

  if (scene === 2) {
    ctx.save();
    ctx.globalAlpha = ease(8.57, 8.9, time) * (1 - ease(12.75, 13, time));
    modePanel(ctx, strings, modeAt(time, mode) > .5);
    badge(ctx, strings.native, 1854, 755, mint);
    badge(ctx, strings.protections, 1854, 812, mint);
    badge(ctx, strings.settings, 1854, 869, mint);
    ctx.restore();
  }

  caption(ctx, strings, scene, fadeIn * (1 - brand) * (1 - ease(15.62, 15.8, time)));
  if (loop > 0) caption(ctx, strings, 0, loop);

  if (brand > 0) {
    ctx.save();
    ctx.globalAlpha = brand;
    fade(ctx, 0, 0, 1210, height, [0, 0], [1210, 0], [[0, '#080e14f4'], [.49, '#080e14d7'], [1, '#080e1400']]);
    const rise = 24 * (1 - brand);
    mark(ctx, 75, 360 + rise, 75, mint);
    text(ctx, strings.brand, 72, 558 + rise, 108, '#f0f8f7', { weight: 720 });
    text(ctx, strings.brandByline, 80, 630 + rise, 34, '#c6d9dc', { weight: 550 });
    text(ctx, 'idle-alarm-cindy-plugin', 80, 685 + rise, 26, '#a9ddcf', { mono: true });
    ctx.restore();
  }

  for (let index = 0; index < 4; index++) {
    const start = chapters[index];
    const span = chapters[index + 1] - start;
    const unit = 1778 / 16;
    const x = 69 + unit * start;
    const length = unit * span - 7;
    rect(ctx, x, 1016, length, 3, 1.5, '#3f505a');
    const lengthFilled = length * clamp((time - start) / span);
    if (lengthFilled > 0) rect(ctx, x, 1016, lengthFilled, 3, 1.5, index === 1 || index === 2 ? red : mint);
  }
}
