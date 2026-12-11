# Idle Alarm architecture

The plugin package is the `plugin/` directory. It contains the Cindy manifest, localized settings and documentation, a resident controller, a Node worker, and native overlay sources. Tests and development scripts live outside the package.

## Task state and settings

The controller combines Cindy task-state events with a full local startup reconciliation and periodic checks of known local tasks. A local lookup failure or a gap in local events keeps the alarm off while local reconciliation recovers. Live events take precedence over snapshots already in flight. The state machine treats worktree provisioning as running and recognizes both permission and answer waits. The waiting preference, idle delay, snooze, and timed preview control when the overlay appears.

The settings page and control tool share `taskScope`. Existing preferences without this field default to `all-devices`. Switching to `local-only` drops remote entries immediately and invalidates pending remote responses. When all-device monitoring starts or resumes, the alarm waits for the initial remote check. Local reconciliation runs independently.

Remote discovery calls `list_sessions` with `device: 'all'` and reads each remote group separately. Each pass requests a single page of up to 12 records per device, ordered by activity over the last two hours. It probes newly discovered active tasks and still-known busy tasks, even when the latter age out of the list. A pass handles up to three remote devices concurrently, with one runtime request at a time per device. The next pass starts 25 seconds after the previous one finishes. Manual refresh shares the in-flight pass and a three-second minimum between discovery requests. Remote polling pauses during snooze and while the alarm is disabled.

Unavailable or absent groups lose their cached running and waiting tasks, and a failed device runtime request ends probing for that device for the pass. Already verified results can still count after a transient runtime error. Confirmed offline responses clear the device. An aggregate failure clears stale remote entries and leaves the local result usable. Status includes local and remote counts and a remote coverage summary. First-page and time bounds can miss older or buried tasks that have not previously been seen.

## Native overlay

The Node worker compiles the Windows or macOS source into a private, per-user cache. It checks source and executable digests before reusing a build and rejects links in the cache. The macOS build obtains its SDK from Xcode's command-line tools.

The native window is transparent to input and does not take focus. It either follows Cindy's display or covers all active displays. Windows uses a layered Win32 window, and macOS uses AppKit with Core Animation.

The worker and the overlay exchange newline-delimited messages. The overlay uses a single-instance lock and exits when its parent exits, its input pipe closes, or heartbeats stop. After the glow is hidden, the worker keeps the overlay warm briefly for a subsequent alert.
