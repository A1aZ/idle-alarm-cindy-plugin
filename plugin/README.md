# Idle Alarm

This plugin uses the `idle-alarm-cindy-plugin` ID. [Source and development guide](https://github.com/A1aZ/idle-alarm-cindy-plugin)

Idle Alarm breathes red around the desktop edges when Cindy has no running tasks in the selected scope. By default it checks this computer and recent tasks on online computers authorized for the same account, including tasks your teammates dispatched there. Select **This computer only** in plugin settings to limit the check to this computer.

Remote discovery checks the latest page of tasks active within the past two hours. Previously confirmed running or waiting tasks stay on the recheck list after they leave that page. During temporary lookup failures, their last confirmed status can count for 90 seconds. When a check confirms a computer is offline, its tasks stop counting and can be checked again on reconnect. Tasks leave the recheck list once they finish or go unconfirmed for 24 hours.

The glow appears on the computer running the plugin and lets you continue clicking and typing normally.

In the plugin settings, choose an edge glow or a full-screen tint, adjust brightness and breathing period, and set the idle delay. By default, tasks waiting for approval or an answer allow the alarm to fire. Switch on **Treat waiting as work** to keep the alarm off while any task waits for you.

The glow follows Cindy's display by default. You can use all displays, preview the glow for five seconds, snooze it, or turn it off entirely.

If a larger secondary Cindy window on another monitor draws the glow away from your main window, choose **All displays**.

The plugin needs Cindy 0.1.168 or later and runs on Windows and macOS. Its native overlay builds locally. If macOS reports that the compiler is unavailable, run `xcode-select --install` in Terminal and click **Retry check** in plugin settings.
