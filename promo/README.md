# 摸鱼警报 · Idle Alarm

Cindy 社区插件的 16 秒 3D 推广短片。四幕依次展示任务运行、主屏呼吸警报、点击穿透和两种红光模式、新任务启动与品牌片尾。

主屏参照 Cindy Desktop 0.1.172 的默认深色界面，用 Canvas 重绘窗口、任务侧栏、对话、折叠的工具结果和输入框。项目、任务、模型和对话均来自短片内置的中英文虚构示例。播放与录制完全在浏览器中合成。

## 预览与导出

双击 [index.html](index.html) 即可离线打开。也可以在仓库根目录运行：

```sh
python3 -m http.server 8769 --bind 127.0.0.1 --directory promo
```

然后访问 [http://127.0.0.1:8769/](http://127.0.0.1:8769/)。静态目录包含 Three.js 和所有素材，无需 CDN 或构建。

- 点四段进度条跳到对应幕，播放键可暂停。页面未聚焦到按钮时，空格也可切换播放。
- 点 **English / 中文** 切换影片字幕、片尾和控制。点模式按钮循环切换自动、边缘晕影、全屏呼吸。
- 点 **纯净模式** 收起控制条。按 Esc 或选「退出纯净模式」返回。
- 点 **导出 WebM**，让页面在前台完成 16 秒录制。下载 1920 × 1080 无声视频，包含当前语言的字幕和完整四幕，并使用自动切换模式。建议用启用了图形加速的 Chrome 或 Edge。捕获上限为 60 fps，实际帧率取决于浏览器和硬件。

定格链接可用 `?t=5.55&clean=1`。时间单位为秒。可加 `&lang=en`、`&mode=edge` 或 `&mode=fullscreen`。四张关键帧在 [preview/](preview/)。

## 修改短片

`scene.js` 是 ES Module 入口，`studio.js` 管理 Three.js 布景和着色器，`timeline.js` 定义分镜和双语字幕，`desktop.js` 绘制 Cindy 工作区与光标，`artwork.js` 绘制副屏和片中字幕。更新源码后重新生成随仓库提供的浏览器脚本：

```sh
npm ci --prefix promo
npm run build --prefix promo
```

本地预览加载 `promo.min.js`，让静态服务和 `file://` 共用同一份脚本。第三方许可见 [THIRD-PARTY-LICENSES.txt](THIRD-PARTY-LICENSES.txt)。
