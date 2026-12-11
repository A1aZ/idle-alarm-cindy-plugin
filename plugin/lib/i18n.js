(() => {
  'use strict';

  const commonjs = typeof module === 'object' && module.exports;
  const en = {
    title: 'Idle Alarm', booting: 'Checking Cindy tasks…', uncertain: 'Task status unconfirmed',
    disabled: 'Alarm off', working: 'Working',
    alarming: 'Alarm flashing', grace: seconds => 'Alarm in ' + seconds + 's',
    snoozed: minutes => 'Snoozed · ' + minutes + ' min left',
    testing: seconds => 'Preview · ' + seconds + 's left', preparing: 'Preparing preview…',
    counts: (running, waiting) => running + ' running · ' + waiting + ' waiting',
    localCounts: 'This computer', remoteCounts: 'Other computers',
    remoteChecking: 'Checking remote computers…', remotePaused: 'Remote checks paused',
    remoteDiscoveryFailed: 'Could not discover remote computers',
    remotePartial: 'Some remote tasks could not be checked',
    remoteNoDevices: 'No remote computers found', remoteNoTasks: 'No running or waiting tasks found',
    remoteNoRecentTasks: 'No running or waiting tasks found among the recent tasks checked',
    enabled: 'Enable Idle Alarm', snooze: 'Snooze for 30 min', resume: 'Resume alarm',
    test: 'Test glow for 5 seconds', stop: 'Stop preview', retry: 'Retry check',
    visual: 'Glow', visualMode: 'Appearance', vignette: 'Edge glow', fullscreen: 'Full-screen tint',
    intensity: 'Brightness', breathPeriodSec: 'Breathing period', fast: 'Faster', slow: 'Slower',
    behavior: 'When and where', graceSeconds: 'Idle delay',
    graceHelp: 'Wait this long before the alarm starts when tasks go idle.',
    waiting: 'Treat waiting as work',
    waitingHelp: 'Keep the alarm off while a task is waiting for your approval or answer.',
    taskScope: 'Computers to monitor',
    'all-devices': 'All online computers (including teammates’ tasks)',
    'local-only': 'This computer only',
    displayScope: 'Displays', 'follow-cindy': 'Follow Cindy’s display', 'all-displays': 'All displays',
    seconds: number => number + ' s', secondsPerCycle: number => number.toFixed(1) + ' s per cycle',
    minutes: number => number + ' min',
    MAC_SWIFT_UNAVAILABLE: 'The macOS compiler is unavailable. Run xcode-select --install in Terminal, then retry.',
    WIN_COMPILER_UNAVAILABLE: '.NET Framework csc.exe could not be found.',
    UNSUPPORTED_PLATFORM: 'Idle Alarm is available on Windows and macOS.',
    OVERLAY_COMPILE_FAILED: 'The overlay could not be built.',
    KV_ERROR: 'Could not save or load preferences.',
    disconnected: 'Could not reach Idle Alarm. Reopen these settings or retry the check.',
  };

  const zh = {
    title: '摸鱼警报', booting: '正在检查 Cindy 任务…', uncertain: '任务状态待确认',
    disabled: '警报已关闭', working: '工作中',
    alarming: '警报闪烁中', grace: seconds => seconds + ' 秒后亮灯',
    snoozed: minutes => '已静音 · 剩余 ' + minutes + ' 分钟',
    testing: seconds => '测试预览 · 剩余 ' + seconds + ' 秒', preparing: '正在准备预览…',
    counts: (running, waiting) => '运行中 ' + running + ' · 等待操作 ' + waiting,
    localCounts: '本机', remoteCounts: '其他电脑',
    remoteChecking: '正在检查远端电脑…', remotePaused: '远端巡检已暂停',
    remoteDiscoveryFailed: '未能发现远端电脑',
    remotePartial: '部分远端任务未能确认',
    remoteNoDevices: '未查到远端电脑', remoteNoTasks: '已检查，未发现运行或等待中的任务',
    remoteNoRecentTasks: '已检查的近期任务中未发现运行或等待中的任务',
    enabled: '开启摸鱼警报', snooze: '静音 30 分钟', resume: '立即恢复',
    test: '测试闪烁 5 秒', stop: '停止测试', retry: '重新检测',
    visual: '视觉效果', visualMode: '显示形态', vignette: '边缘呼吸晕影', fullscreen: '全屏红光',
    intensity: '亮度', breathPeriodSec: '呼吸周期', fast: '急促', slow: '舒缓',
    behavior: '触发和显示范围', graceSeconds: '空闲宽限',
    graceHelp: '任务进入空闲后，等待这段时间再亮灯，避免任务衔接时误闪。',
    waiting: '等待审批或回答时保持熄灯',
    waitingHelp: '开启后，只要有任务在等待你审批或回答，警报就不会亮起。',
    taskScope: '任务统计范围',
    'all-devices': '统计全部在线电脑（含伙伴跨机任务）',
    'local-only': '仅统计本机',
    displayScope: '显示器范围', 'follow-cindy': '跟随 Cindy 所在显示器', 'all-displays': '所有显示器',
    seconds: number => number + ' 秒', secondsPerCycle: number => number.toFixed(1) + ' 秒/次',
    minutes: number => number + ' 分钟',
    MAC_SWIFT_UNAVAILABLE: '找不到 macOS 编译器。请在终端运行 xcode-select --install，再点击重新检测。',
    WIN_COMPILER_UNAVAILABLE: '找不到 .NET Framework 的 csc.exe 编译器。',
    UNSUPPORTED_PLATFORM: '摸鱼警报支持 Windows 和 macOS。',
    OVERLAY_COMPILE_FAILED: '无法编译桌面浮层。',
    KV_ERROR: '无法保存或读取偏好。',
    disconnected: '暂时无法连接摸鱼警报。请重新打开设置，或点击重新检测。',
  };

  function localeFor(context) {
    return /^zh(?:[-_]|$)/i.test(context?.uiLocale ?? context?.locale ?? '') ? 'zh-CN' : 'en';
  }

  function strings(locale) { return locale === 'zh-CN' ? zh : en; }

  const api = { localeFor, strings };
  if (commonjs) module.exports = api;
  else globalThis.IdleAlarmI18n = api;
})();
