export const duration = 16;
export const chapters = [0, 3.5, 8.5, 13, duration];
export const marks = [2.25, 5.55, 10.15, 14.65];
export const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, value));
export const lerp = (a, b, fraction) => a + (b - a) * fraction;
export function ease(from, to, value) {
  const fraction = clamp((value - from) / (to - from));
  return fraction * fraction * (3 - 2 * fraction);
}

export const runningAt = time => time < chapters[1] || time >= chapters[3];
export const sceneAt = time => chapters.slice(1, -1).filter(mark => time >= mark).length;
export const alarmAt = time => ease(4.17, 4.37, time) * (1 - ease(13, 13.16, time));
export const breathAt = time => .72 + .28 * Math.cos((time - 5.55) * (2 * Math.PI / 2.2));
export function modeAt(time, mode) {
  if (mode === 'fullscreen') return 1;
  if (mode === 'edge') return 0;
  return ease(10.62, 11.12, time) * (1 - ease(12.08, 12.52, time));
}
export const clickedAt = 9.73;

export const copy = {
  zh: {
    language: 'English',
    native: 'Windows 与 macOS 原生',
    protections: '4 层防孤儿红框',
    settings: '双语明暗设置',
    names: ['干活中', '警报响起', '穿透与模式', '恢复工作'],
    titles: ['Cindy 正在干活', '一旦 Cindy 闲下来', '100% 点击穿透', '新任务，红光秒熄'],
    subtitles: ['桌面安静无打扰', '所在桌面立刻亮起红色呼吸警报', '不抢焦点、不挡文字', 'Cindy 继续工作，桌面恢复安静'],
    brand: '摸鱼警报',
    masthead: '摸鱼警报',
    mastheadByline: 'Cindy 社区插件',
    brandByline: 'Cindy 社区插件',
    side: ['副屏', '系统活动', '显示器 02', '在线'],
    edge: '边缘呼吸晕影',
    fullscreen: '全屏淡红呼吸',
    restart: '新任务已启动',
    live: '正在运行',
    idle: '当前空闲',
    grace: '空闲宽限中',
    follow: '仅 Cindy 所在屏',
    play: '播放',
    pause: '暂停',
    controls: '影片控制',
    chapters: '四幕分镜',
    clean: '纯净模式',
    exit: '退出纯净模式',
    mode: '切换呼吸模式',
    options: ['模式 · 自动', '模式 · 边缘', '模式 · 全屏'],
    export: '导出 WebM',
    recording: '录制中',
    ready: 'WebM 已下载',
    unsupported: '当前浏览器暂不支持 WebM 录制，可在 Chrome 或 Edge 中导出。',
    failed: '导出失败，请保持页面在前台后重试。',
    background: '页面离开前台，录制已停止。请回到此页后重试。',
    webgl: '无法启动 WebGL。请在启用图形加速的浏览器中打开。',
    film: '摸鱼警报的四幕动画',
  },
  en: {
    language: '中文',
    native: 'Native Windows & macOS',
    protections: '4 safeguards against stuck overlays',
    settings: 'Bilingual light & dark settings',
    names: ['Working', 'Alarm', 'Click-through & modes', 'Back to work'],
    titles: ['Cindy is working', 'When Cindy goes idle', '100% click-through', 'New task. Alarm off.'],
    subtitles: ['Your desktop stays quiet.', 'A breathing red glow lights up Cindy’s display.', 'Keeps keyboard focus and text readable.', 'Cindy gets back to work. The desktop goes quiet.'],
    brand: 'Idle Alarm',
    masthead: 'IDLE ALARM',
    mastheadByline: 'CINDY COMMUNITY PLUGIN',
    brandByline: 'Cindy Community Plugin',
    side: ['Secondary display', 'SYSTEM ACTIVITY', 'Display 02', 'Online'],
    edge: 'Breathing edge glow',
    fullscreen: 'Soft full-screen pulse',
    restart: 'NEW TASK STARTED',
    live: 'IN PROGRESS',
    idle: 'IDLE',
    grace: 'GRACE PERIOD',
    follow: 'CINDY DISPLAY ONLY',
    play: 'Play',
    pause: 'Pause',
    controls: 'Film controls',
    chapters: 'Four scenes',
    clean: 'Clean view',
    exit: 'Exit clean view',
    mode: 'Switch alarm mode',
    options: ['Mode · Auto', 'Mode · Edge', 'Mode · Fullscreen'],
    export: 'Export WebM',
    recording: 'Recording',
    ready: 'WebM downloaded',
    unsupported: 'WebM recording is unavailable in this browser. Open in Chrome or Edge to export.',
    failed: 'Export failed. Keep this tab in the foreground and retry.',
    background: 'Recording stopped when the tab went into the background. Return to this tab and retry.',
    webgl: 'Could not start WebGL. Open this page in a browser with hardware acceleration enabled.',
    film: 'The Idle Alarm animation in four scenes',
  },
};
