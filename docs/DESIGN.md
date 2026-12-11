# Idle Alarm architecture

The plugin package is the `plugin/` directory. It contains the Cindy manifest, localized settings and documentation, a resident controller, a Node worker, and native overlay sources. Tests and development scripts live outside the package.

## Task state and settings

The controller combines Cindy task-state events with a full local startup reconciliation and periodic checks of known local tasks. A local lookup failure or a task-event queue gap keeps the alarm off while local reconciliation recovers. A queue gap also requests another remote check when remote monitoring is active. Live events take precedence over snapshots already in flight. The state machine treats worktree provisioning as running and recognizes both permission and answer waits. The waiting preference, idle delay, snooze, and timed preview control when the overlay appears.

The settings page and control tool share `taskScope`. Existing preferences without this field default to `all-devices`. Switching to `local-only` drops remote entries immediately and invalidates pending remote responses. When all-device monitoring starts or resumes, the alarm waits for the initial remote check. Local reconciliation runs independently.

Remote discovery calls `list_sessions` with `device: 'all'` and reads each remote group separately. Each pass requests a single page of up to 12 records per device, ordered by activity over the last two hours. It probes newly discovered active tasks and still-known busy tasks, even when the latter age out of the list. A pass handles up to three remote devices concurrently, with one runtime request at a time per device and a 12-second probing budget per device. Each device may use its first probe to refresh the oldest busy entry that could age out before the next pass. The remaining budget advances the regular rotation. A task deferred with fewer than 4.5 seconds remaining starts that rotation on the next pass. A device-level error ends that device's probes for the pass. Failures for individual tasks leave the remaining budget available to other tasks. The next regular pass starts 25 seconds after the previous one finishes. Manual refresh shares the in-flight pass and a three-second minimum between discovery requests. Remote polling pauses during snooze and while the alarm is disabled.

After a lookup or discovery failure, a known task can keep its busy count for up to 90 seconds after its last confirmed state. A budget deferral preserves the last lookup result. Confirmed offline devices stop counting when the result is applied. The controller drops entries more than 24 hours past their last confirmation before building the next recheck list. Both thresholds include time spent paused. A list record marked archived or deleted remains valid evidence if the runtime probe fails. Any remote snapshot that started before an event queue gap is discarded before the recovery pass. Status includes local and remote counts, incomplete coverage, and discovery failures. The settings page qualifies a zero count when some remote pages were skipped.

## Native overlay

The Node worker compiles the Windows or macOS source into a private, per-user cache. It checks source and executable digests before reusing a build and rejects links in the cache. The macOS build obtains its SDK from Xcode's command-line tools.

The native window is transparent to input and does not take focus. It either follows Cindy's display or covers all active displays. Windows uses a layered Win32 window, and macOS uses AppKit with Core Animation.

The worker and the overlay exchange newline-delimited messages. The overlay uses a single-instance lock and exits when its parent exits, its input pipe closes, or heartbeats stop. After the glow is hidden, the worker keeps the overlay warm briefly for a subsequent alert.
