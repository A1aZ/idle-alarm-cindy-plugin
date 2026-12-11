# 摸鱼警报

[English](README.md) · [GitHub](https://github.com/A1aZ/idle-alarm-cindy-plugin)

当前桌面的 Cindy 没有运行中的任务时，摸鱼警报会显示红色呼吸浮层。支持边缘晕影、全屏红光、跟随 Cindy 所在屏幕、所有显示器、亮度和空闲宽限调节。鼠标点击可穿过浮层，键盘焦点保持在原应用。设置页提供五秒预览和临时静音。

## 观看演示

[![摸鱼警报在 Cindy 所在屏幕亮起红色呼吸光，副屏保持安静](promo/preview/zh/02-alarm.webp)](https://raw.githubusercontent.com/A1aZ/idle-alarm-cindy-plugin/main/promo/video/idle-alarm-promo-zh.mp4)

[下载 16 秒中文版演示（1080p MP4）](https://raw.githubusercontent.com/A1aZ/idle-alarm-cindy-plugin/main/promo/video/idle-alarm-promo-zh.mp4)

## 安装

- 支持 Windows 和 macOS，需要 Cindy 0.1.168 或更高版本。
- 本地开发安装时，克隆仓库后在该目录打开 Cindy 任务，请 Cindy 将 `plugin/` 目录安装为本地开发插件，并核对安装卡上的权限。
- 浮层在本机编译。Windows 使用 .NET Framework 4.x 的 C# 编译器，macOS 使用 Xcode 或 Xcode 命令行工具及当前的 macOS SDK。如果 macOS 找不到编译器，请运行 `xcode-select --install`，然后在插件设置里点「重新检测」。

## 权限

插件订阅本机 Cindy 的任务状态，通过宿主的历史和控制权限读取任务及运行状态。常驻 Node Worker 负责编译并管理原生浮层。插件未声明联网权限，macOS 浮层无需申请屏幕录制权限。

## 开发测试

```sh
git clone https://github.com/A1aZ/idle-alarm-cindy-plugin.git
cd idle-alarm-cindy-plugin
npm test
```

测试需要 Node.js 22 或更高版本。设置页测试使用系统已安装的 Chromium 系浏览器。Windows 集成测试在 Windows 上运行，macOS 可运行 `sh scripts/check-mac-swift.sh` 检查原生编译和缓存。

参见[架构说明](docs/DESIGN.md)和 [MIT 许可证](LICENSE)。
