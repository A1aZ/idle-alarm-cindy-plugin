# Idle Alarm

[简体中文](README.zh-CN.md) · [GitHub](https://github.com/A1aZ/idle-alarm-cindy-plugin)

Idle Alarm adds a red breathing glow when Cindy has no running tasks on the current desktop. Choose an edge vignette or a full-screen tint, follow Cindy's display or use every display, and adjust the brightness and idle delay. The overlay lets clicks through and keeps keyboard focus in the current app. Plugin settings provide a five-second preview and a temporary snooze.

## Watch the demo

[![Idle Alarm lights up Cindy’s display while the second display stays quiet](promo/preview/en/02-alarm.webp)](https://raw.githubusercontent.com/A1aZ/idle-alarm-cindy-plugin/main/promo/video/idle-alarm-promo-en.mp4)

[Download the 16-second English demo (1080p MP4)](https://raw.githubusercontent.com/A1aZ/idle-alarm-cindy-plugin/main/promo/video/idle-alarm-promo-en.mp4)

## Install

- Use Cindy 0.1.168 or later on Windows or macOS.
- For a local development install, clone this repository, open a Cindy task in the checkout, and ask Cindy to install the `plugin/` directory as a local development plugin. Review the permissions on the installation card.
- The overlay compiles locally. On Windows it uses the .NET Framework 4.x C# compiler. On macOS it uses Xcode or the Xcode Command Line Tools and the active macOS SDK. If the compiler is missing on macOS, run `xcode-select --install` and select **Retry check** in the plugin settings.

## Permissions

The plugin subscribes to local Cindy task state and uses the host's History and Control permissions to read task and activity status. A resident Node worker builds and manages the native overlay. The plugin does not declare network access, and the macOS overlay does not request Screen Recording permission.

## Development

```sh
git clone https://github.com/A1aZ/idle-alarm-cindy-plugin.git
cd idle-alarm-cindy-plugin
npm test
```

Tests need Node.js 22 or later. Browser settings tests use an installed Chromium-based browser. Windows integration tests run on Windows, and macOS developers can check the native compiler and cache with `sh scripts/check-mac-swift.sh`.

See [the architecture notes](docs/DESIGN.md) and [MIT license](LICENSE).
