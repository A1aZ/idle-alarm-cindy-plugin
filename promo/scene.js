import { drawFilm } from './artwork.js';
import { createStudio } from './studio.js';
import { chapters, clamp, copy, duration, marks, sceneAt } from './timeline.js';

const modes = ['auto', 'edge', 'fullscreen'];
const mimeTypes = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
const $ = id => document.getElementById(id);
const canvas = $('film');
const context = canvas.getContext('2d', { alpha: false });
const buttons = [...document.querySelectorAll('button[data-scene]')];
const controls = $('controls');
const params = new URLSearchParams(location.search);
const initialTime = params.has('t') ? Number(params.get('t')) : NaN;
let language = params.get('lang') === 'en' ? 'en' : 'zh';
let mode = modes.includes(params.get('mode')) ? params.get('mode') : 'auto';
let time = Number.isFinite(initialTime) ? clamp(initialTime, 0, duration - .001) : 0;
let playing = !Number.isFinite(initialTime) && !matchMedia('(prefers-reduced-motion: reduce)').matches;
let lastDraw = performance.now();
let previousTime = -1;
let previousScene = -1;
let request = 0;
let recording;
let statusKey = '';
let studio;
try {
  if (context && document.createElement('canvas').getContext('webgl2')) studio = createStudio();
} catch (error) {
  console.error(error);
}
const mime = typeof MediaRecorder === 'function' && typeof canvas.captureStream === 'function'
  ? mimeTypes.find(type => MediaRecorder.isTypeSupported(type))
  : undefined;

function setStatus(key) {
  statusKey = key;
  const status = $('status');
  status.hidden = !key;
  status.textContent = key ? copy[language][key] : '';
}

function translate() {
  const strings = copy[language];
  document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en';
  document.title = strings.brand;
  canvas.setAttribute('aria-label', strings.film);
  controls.setAttribute('aria-label', strings.controls);
  $('chapters').setAttribute('aria-label', strings.chapters);
  buttons.forEach((button, index) => { button.querySelector('.chapter-name').textContent = strings.names[index]; });
  $('language').textContent = strings.language;
  $('language').title = language === 'zh' ? 'Switch to English' : '切换到中文';
  $('clean').textContent = strings.clean;
  $('exit-clean').firstChild.textContent = `${strings.exit} `;
  $('mode').textContent = strings.options[modes.indexOf(mode)];
  $('mode').title = strings.mode;
  $('export-label').textContent = strings.export;
  $('export').title = mime ? strings.export : strings.unsupported;
  $('unavailable').textContent = strings.webgl;
  if (statusKey) setStatus(statusKey);
  updatePlayButton();
}

function updatePlayButton() {
  const label = playing ? copy[language].pause : copy[language].play;
  $('play').title = label;
  $('play').setAttribute('aria-label', label);
  $('play-icon').setAttribute('d', playing ? 'M8 5h3v14H8zm5 0h3v14h-3z' : 'M8 5l12 7-12 7z');
}

function setClean(clean, focus = true) {
  controls.hidden = clean;
  $('exit-clean').hidden = !clean;
  document.body.classList.toggle('clean', clean);
  if (focus) $(clean ? 'exit-clean' : 'clean').focus({ preventScroll: true });
}

function updateProgress(t) {
  const index = sceneAt(t);
  if (index !== previousScene) {
    buttons.forEach((button, scene) => button.setAttribute('aria-current', scene === index ? 'step' : 'false'));
    previousScene = index;
  }
  buttons.forEach((button, scene) => {
    const fraction = (t - chapters[scene]) / (chapters[scene + 1] - chapters[scene]);
    button.style.setProperty('--fill', clamp(fraction).toFixed(3));
  });
  const seconds = Math.floor(t);
  if (seconds !== previousTime) {
    $('time').firstChild.textContent = `00:${String(seconds).padStart(2, '0')} `;
    previousTime = seconds;
  }
}

function paint(t, filmMode = mode) {
  studio.draw(t, filmMode, language);
  drawFilm(context, studio.canvas, t, language, filmMode);
  updateProgress(t);
}

function queueFrame() {
  if (!request) request = requestAnimationFrame(frame);
}

function frame(now) {
  request = 0;
  if (recording) {
    if (recording.recorder.state === 'inactive') return;
    const elapsed = recording.started ? Math.max(0, now - recording.started) : 0;
    if (elapsed >= duration * 1000) {
      recording.complete = true;
      recording.recorder.stop();
      return;
    }
    paint(elapsed / 1000, 'auto');
    const percent = Math.floor(elapsed / (duration * 10));
    if (percent !== recording.percent) {
      recording.percent = percent;
      $('export-label').textContent = `${copy[language].recording} ${percent}%`;
    }
    queueFrame();
    return;
  }

  if (playing) time = (time + Math.max(0, now - lastDraw) / 1000) % duration;
  lastDraw = now;
  paint(time);
  if (playing) queueFrame();
}

function togglePlay() {
  if (recording || !studio) return;
  playing = !playing;
  lastDraw = performance.now();
  updatePlayButton();
  queueFrame();
}

function seek(t) {
  time = t;
  lastDraw = performance.now();
  queueFrame();
}

function download(blob) {
  const source = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = source;
  link.download = `idle-alarm-${language === 'zh' ? 'zh-CN' : 'en'}-1080p.webm`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(source), 30_000);
}

function setRecordingControls(locked) {
  for (const button of [...buttons, $('play'), $('language'), $('mode'), $('export')]) button.disabled = locked;
  if (!locked) $('export-label').textContent = copy[language].export;
}

function exportFilm() {
  if (recording || !studio || !mime) return;
  let stream;
  try {
    paint(0, 'auto');
    stream = canvas.captureStream(60);
    const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 12_000_000 });
    const chunks = [];
    const job = { recorder, started: 0, complete: false, percent: -1, error: 'failed' };
    recorder.onstart = () => { job.started = performance.now(); };
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    recorder.onerror = () => { job.complete = false; };
    recorder.onstop = () => {
      stream.getTracks().forEach(track => track.stop());
      try {
        if (!job.complete || !chunks.length) {
          setStatus(job.error);
        } else {
          download(new Blob(chunks, { type: 'video/webm' }));
          setStatus('ready');
        }
      } catch {
        setStatus('failed');
      } finally {
        recording = undefined;
        lastDraw = performance.now();
        setRecordingControls(false);
        queueFrame();
      }
    };
    // Finalize the whole WebM in one pass so Chromium writes duration and seek metadata.
    recorder.start();
    recording = job;
    setStatus('');
    setRecordingControls(true);
    queueFrame();
  } catch {
    stream?.getTracks().forEach(track => track.stop());
    setStatus('failed');
    lastDraw = performance.now();
    queueFrame();
  }
}

translate();
if (!studio) {
  $('unavailable').hidden = false;
  setRecordingControls(true);
} else {
  canvas.hidden = false;
  $('export').disabled = !mime;
  if (!mime) setStatus('unsupported');
  if (params.get('clean') === '1') setClean(true, false);
  buttons.forEach((button, index) => button.addEventListener('click', () => seek(marks[index])));
  $('play').addEventListener('click', togglePlay);
  $('language').addEventListener('click', () => {
    language = language === 'zh' ? 'en' : 'zh';
    translate();
    queueFrame();
  });
  $('mode').addEventListener('click', () => {
    mode = modes[(modes.indexOf(mode) + 1) % modes.length];
    $('mode').textContent = copy[language].options[modes.indexOf(mode)];
    if (mode !== 'auto' && (time < 4.4 || time > 12.9)) seek(marks[1]);
    queueFrame();
  });
  $('clean').addEventListener('click', () => setClean(true));
  $('exit-clean').addEventListener('click', () => setClean(false));
  $('export').addEventListener('click', exportFilm);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && controls.hidden) setClean(false);
    if (event.code === 'Space' && event.target === document.body) {
      event.preventDefault();
      togglePlay();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && recording?.recorder.state === 'recording') {
      recording.error = 'background';
      recording.recorder.stop();
    }
    lastDraw = performance.now();
  });
  paint(time);
  if (playing) queueFrame();
}
