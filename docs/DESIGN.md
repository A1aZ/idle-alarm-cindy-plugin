# Idle Alarm architecture

The plugin package is the `plugin/` directory. It contains the Cindy manifest, localized settings and documentation, a resident controller, a Node worker, and native overlay sources. Tests and development scripts live outside the package.

## Task state and settings

The controller combines Cindy task-state events with a startup reconciliation against the local task list and runtime status. It keeps the alarm off until preferences and task state are known. The state machine also handles an idle delay, optional treatment of waiting tasks as active work, snooze, and a time-limited preview. The settings page reads and updates the plugin's preferences through Cindy.

## Native overlay

The Node worker compiles the Windows or macOS source into a private, per-user cache. It checks source and executable digests before reusing a build and rejects links in the cache. The macOS build obtains its SDK from Xcode's command-line tools.

The native window is transparent to input and does not take focus. It either follows Cindy's display or covers all active displays. Windows uses a layered Win32 window, and macOS uses AppKit with Core Animation.

The worker and the overlay exchange newline-delimited messages. The overlay uses a single-instance lock and exits when its parent exits, its input pipe closes, or heartbeats stop. After the glow is hidden, the worker keeps the overlay warm briefly for a subsequent alert.
