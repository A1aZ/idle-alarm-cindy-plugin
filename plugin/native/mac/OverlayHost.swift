import AppKit
import CoreGraphics
import Darwin
import Dispatch
import QuartzCore

private final class OverlayWindow: NSWindow {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}

@MainActor
private struct Display {
    let screen: NSScreen
    var id: UInt32 {
        (screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value ?? 0
    }
    var scale: CGFloat { screen.backingScaleFactor }
    var frame: CGRect { screen.frame }
    var width: Int { max(1, Int((frame.width * scale).rounded())) }
    var height: Int { max(1, Int((frame.height * scale).rounded())) }
    var json: [String: Any] {
        ["id": String(id), "name": screen.localizedName, "width": width, "height": height,
         "scale": scale, "isPrimary": screen == NSScreen.screens.first]
    }
}

private struct Appearance: Equatable {
    var fullscreen = false
    var intensity = 65.0
    var period = 2.2
    var allDisplays = false

    var peak: Double {
        let unit = (intensity - 10) / 90
        return fullscreen ? min(0.42, 0.08 + 0.34 * unit) : 0.22 + 0.63 * unit
    }
}

private func makeImage(width: Int, height: Int, fullscreen: Bool) -> CGImage? {
    let w = fullscreen ? 1 : width
    let h = fullscreen ? 1 : height
    let smaller = min(w, h)
    let band = max(1, min(max(56, min(140, Int((Double(smaller) * 0.085).rounded()))), smaller / 3))
    let radius = (Double(band) * 0.65).rounded()
    let cx = Double(w) / 2, cy = Double(h) / 2
    let hx = max(0, cx - Double(band) - radius), hy = max(0, cy - Double(band) - radius)
    let xDistances = (0..<w).map { max(0, abs(Double($0) + 0.5 - cx) - hx) }
    var pixels = Data(repeating: 0, count: 4 * w * h)
    pixels.withUnsafeMutableBytes { (buffer: UnsafeMutableRawBufferPointer) in
        for y in 0..<h {
            let qy = max(0, abs(Double(y) + 0.5 - cy) - hy)
            for x in 0..<w {
                let qx = xDistances[x]
                if !fullscreen && qx <= 0 && qy <= 0 { continue }
                let rim = x < 3 || w - x <= 3 || y < 3 || h - y <= 3
                let distance = max(0, (qx * qx + qy * qy).squareRoot() - radius)
                let base = pow(min(1, distance / Double(band)), 2.2)
                let alpha = fullscreen ? 1 : min(1, base + (rim ? 0.22 : 0))
                let index = 4 * (y * w + x)
                buffer[index] = UInt8((255 * alpha).rounded())
                buffer[index + 1] = UInt8(((fullscreen ? 30 : rim ? 59 : 36) * alpha).rounded())
                buffer[index + 2] = UInt8(((fullscreen ? 45 : rim ? 69 : 48) * alpha).rounded())
                buffer[index + 3] = buffer[index]
            }
        }
    }
    guard let provider = CGDataProvider(data: pixels as CFData) else { return nil }
    return CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: 4 * w,
                   space: CGColorSpaceCreateDeviceRGB(),
                   bitmapInfo: [.byteOrder32Big, CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue)],
                   provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
}

@MainActor
private final class Surface {
    let display: Display
    let frame: CGRect
    let scale: CGFloat
    let fullscreen: Bool
    let window: OverlayWindow
    let layer = CALayer()

    init?(display: Display, fullscreen: Bool) {
        self.display = display
        self.frame = display.frame
        self.scale = display.scale
        self.fullscreen = fullscreen
        guard let image = makeImage(width: display.width, height: display.height, fullscreen: fullscreen) else { return nil }
        window = OverlayWindow(contentRect: frame, styleMask: [.borderless], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.isOpaque = false
        window.backgroundColor = .clear
        window.hasShadow = false
        window.ignoresMouseEvents = true
        window.level = .statusBar
        window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        let view = NSView(frame: CGRect(origin: .zero, size: frame.size))
        view.wantsLayer = true
        view.layer = layer
        window.contentView = view
        layer.contentsScale = scale
        layer.contents = image
    }

    func breathe(_ appearance: Appearance, since start: CFTimeInterval) {
        let peak = appearance.peak
        let trough = peak * (appearance.fullscreen ? 0.16 : 0.14)
        let animation = CABasicAnimation(keyPath: "opacity")
        animation.fromValue = trough
        animation.toValue = peak
        animation.duration = appearance.period / 2
        animation.beginTime = layer.convertTime(start, from: nil)
        animation.autoreverses = true
        animation.repeatCount = .infinity
        animation.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
        animation.isRemovedOnCompletion = false
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        layer.opacity = Float(trough)
        layer.add(animation, forKey: "idle-breath")
        CATransaction.commit()
    }

    func hide() {
        window.orderOut(nil)
        layer.removeAllAnimations()
    }
}

private func send(_ frame: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: frame) else { return }
    FileHandle.standardOutput.write(data + Data([10]))
}

@MainActor
private final class Overlay {
    let hostPid: pid_t
    var lastDisplay: UInt32?
    var windowState = "unavailable"
    var surfaces: [UInt32: Surface] = [:]
    var appearance = Appearance()
    var visible = false
    var began = CACurrentMediaTime()
    var timer: Timer?
    var screenObserver: NSObjectProtocol?

    init(hostPid: pid_t) { self.hostPid = hostPid }

    func follow(_ displays: [Display]) -> Display? {
        guard let primary = displays.first else { return nil }
        let host = NSRunningApplication(processIdentifier: hostPid)
        let targets: Set<pid_t>
        if let host = host, host.localizedName?.localizedCaseInsensitiveContains("Cindy") == true {
            targets = [hostPid]
        } else {
            targets = Set(NSWorkspace.shared.runningApplications.filter {
                $0.localizedName == "Cindy" || $0.bundleIdentifier == "com.xd.cindy"
            }.map { $0.processIdentifier })
        }
        let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
            as? [[String: Any]] ?? []
        let frame = windows.compactMap { info -> CGRect? in
            guard let pid = info[kCGWindowOwnerPID as String] as? pid_t, targets.contains(pid),
                  info[kCGWindowLayer as String] as? Int == 0,
                  let bounds = info[kCGWindowBounds as String] as? [String: Any],
                  let rect = CGRect(dictionaryRepresentation: bounds as CFDictionary),
                  rect.width >= 500, rect.height >= 400 else { return nil }
            return CGRect(x: rect.minX, y: primary.frame.maxY - rect.maxY, width: rect.width, height: rect.height)
        }.max { $0.width * $0.height < $1.width * $1.height }
        if let frame = frame {
            let area: (Display) -> CGFloat = { display in
                let overlap = display.frame.intersection(frame)
                return overlap.isNull ? 0 : overlap.width * overlap.height
            }
            if let display = displays.max(by: { area($0) < area($1) }), area(display) > 0 {
                windowState = "visible"
                lastDisplay = display.id
                return display
            }
        }
        windowState = lastDisplay == nil ? "unavailable" : "hidden"
        return displays.first { $0.id == lastDisplay } ?? primary
    }

    func state(_ ts: Int64) {
        send(["type": "state", "ts": ts, "visible": visible,
              "displayScope": appearance.allDisplays ? "all-displays" : "follow-cindy",
              "lockedDisplays": visible ? surfaces.values.map { $0.display.json } : [],
              "cindyWindowState": windowState])
    }

    @discardableResult
    func refresh(restart: Bool = false) -> Bool {
        guard visible else { return false }
        let displays = NSScreen.screens.map { Display(screen: $0) }
        let previousState = windowState
        let selected = follow(displays)
        let targets = appearance.allDisplays ? displays : selected.map { [$0] } ?? []
        guard !targets.isEmpty else {
            send(["type":"error", "code":"MONITOR_ENUM_FAILED", "message":"No active macOS display was found."])
            stop()
            Darwin.exit(1)
        }
        var changed = previousState != windowState
        for id in Array(surfaces.keys) {
            guard let surface = surfaces[id] else { continue }
            let display = targets.first { $0.id == id }
            if display?.frame == surface.frame && display?.scale == surface.scale &&
                appearance.fullscreen == surface.fullscreen { continue }
            surface.hide()
            surfaces[id] = nil
            changed = true
        }
        for display in targets {
            if let surface = surfaces[display.id] {
                if restart {
                    surface.breathe(appearance, since: began)
                    surface.window.orderFrontRegardless()
                }
            } else {
                guard let surface = Surface(display: display, fullscreen: appearance.fullscreen) else {
                    send(["type":"error", "code":"OVERLAY_RENDER_FAILED", "message":"Could not allocate overlay pixels."])
                    stop()
                    Darwin.exit(1)
                }
                surfaces[display.id] = surface
                surface.breathe(appearance, since: began)
                surface.window.orderFrontRegardless()
                changed = true
            }
        }
        return changed
    }

    func apply(_ command: [String: Any]) {
        let wasVisible = visible
        visible = command["visible"] as? Bool == true
        let next = Appearance(
            fullscreen: command["visualMode"] as? String == "fullscreen",
            intensity: max(10, min(100, command["intensity"] as? Double ?? 65)),
            period: max(0.8, min(6, command["breathPeriodSec"] as? Double ?? 2.2)),
            allDisplays: command["displayScope"] as? String == "all-displays")
        let restart = !wasVisible || appearance.period != next.period || appearance.peak != next.peak
            || appearance.fullscreen != next.fullscreen
        if !wasVisible { began = CACurrentMediaTime() }
        else if appearance.period != next.period {
            let now = CACurrentMediaTime()
            let progress = (now - began).truncatingRemainder(dividingBy: appearance.period) / appearance.period
            began = now - progress * next.period
        }
        appearance = next
        if visible {
            refresh(restart: restart)
            if timer == nil {
                timer = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in
                    DispatchQueue.main.async { self?.refreshAndReport() }
                }
            }
        } else {
            timer?.invalidate()
            timer = nil
            surfaces.values.forEach { $0.hide() }
        }
        state((command["ts"] as? NSNumber)?.int64Value ?? 0)
    }

    func refreshAndReport() {
        if refresh() { state(0) }
    }

    func stop() {
        timer?.invalidate()
        if let observer = screenObserver { NotificationCenter.default.removeObserver(observer) }
        surfaces.values.forEach { $0.hide() }
        surfaces.removeAll()
    }
}

private final class Watchdog: @unchecked Sendable {
    private let lock = NSLock()
    private var lastMessage = ProcessInfo.processInfo.systemUptime
    private var stopping = false
    private let ttl: Double
    private let overlay: Overlay
    private var parentExit: DispatchSourceProcess?
    private var watchdog: DispatchSourceTimer?

    init(overlay: Overlay, ttl: Double) {
        self.overlay = overlay
        self.ttl = ttl
    }

    func shutdown() {
        lock.lock()
        let alreadyStopping = stopping
        stopping = true
        lock.unlock()
        guard !alreadyStopping else { return }
        DispatchQueue.main.async {
            self.overlay.stop()
            Darwin.exit(0)
        }
        DispatchQueue.global().asyncAfter(deadline: .now() + .milliseconds(120)) { Darwin._exit(0) }
    }

    private func heard() {
        lock.lock()
        lastMessage = ProcessInfo.processInfo.systemUptime
        lock.unlock()
    }

    func start(parent: pid_t) -> Bool {
        guard kill(parent, 0) == 0 else { return false }
        let exitSignal = DispatchSource.makeProcessSource(identifier: parent, eventMask: .exit, queue: .global())
        exitSignal.setEventHandler { [weak self] in self?.shutdown() }
        parentExit = exitSignal
        exitSignal.activate()
        guard kill(parent, 0) == 0 else { return false }

        let clock = DispatchSource.makeTimerSource(queue: .global())
        clock.schedule(deadline: .now() + .milliseconds(50), repeating: .milliseconds(50), leeway: .milliseconds(10))
        clock.setEventHandler { [weak self] in
            guard let self = self else { return }
            self.lock.lock()
            let expired = ProcessInfo.processInfo.systemUptime - self.lastMessage >= self.ttl
            self.lock.unlock()
            if expired { self.shutdown() }
        }
        watchdog = clock
        clock.activate()

        DispatchQueue.global().async {
            while let line = readLine() {
                guard line.utf8.count <= 65536,
                      let command = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any],
                      let type = command["type"] as? String else { continue }
                if type == "shutdown" { break }
                if type == "heartbeat" { self.heard() }
                if type == "apply", command["visible"] is Bool {
                    self.heard()
                    DispatchQueue.main.async {
                        self.lock.lock()
                        let stopping = self.stopping
                        self.lock.unlock()
                        if !stopping { self.overlay.apply(command) }
                    }
                }
            }
            self.shutdown()
        }
        return true
    }
}

private func argument(_ key: String) -> String? {
    let args = CommandLine.arguments
    guard let index = args.firstIndex(of: key), index + 1 < args.count else { return nil }
    return args[index + 1]
}

@MainActor
private func run() {
    guard let parent = pid_t(argument("--parent-pid") ?? ""), parent > 0,
          let key = argument("--instance-key"),
          key.range(of: "^[A-Za-z0-9_-]{1,64}$", options: .regularExpression) != nil else { Darwin.exit(2) }
    let host = pid_t(argument("--host-pid") ?? "") ?? 0
    let ttl = max(1000, min(6000, Int(argument("--heartbeat-ttl-ms") ?? "") ?? 6000))

    let cache = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Caches/idle-alarm-cindy-plugin")
    try? FileManager.default.createDirectory(at: cache, withIntermediateDirectories: true,
                                             attributes: [.posixPermissions: 0o700])
    let lockPath = cache.appendingPathComponent("overlay-" + key + ".lock").path
    let fd = open(lockPath, O_CREAT | O_RDWR | O_NOFOLLOW, S_IRUSR | S_IWUSR)
    guard fd >= 0 else {
        send(["type":"error", "code":"OVERLAY_LOCK_FAILED", "message":"Could not open the overlay lock."])
        Darwin.exit(3)
    }
    defer { close(fd) }
    let deadline = ProcessInfo.processInfo.systemUptime + 0.3
    while flock(fd, LOCK_EX | LOCK_NB) != 0 {
        guard errno == EWOULDBLOCK, ProcessInfo.processInfo.systemUptime < deadline else {
            send(["type":"error", "code":"OVERLAY_ALREADY_RUNNING", "message":"An overlay is already running for this desktop."])
            Darwin.exit(3)
        }
        usleep(20_000)
    }

    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    let overlay = Overlay(hostPid: host)
    let guardrail = Watchdog(overlay: overlay, ttl: Double(ttl) / 1000)
    guard guardrail.start(parent: parent) else { return }
    overlay.screenObserver = NotificationCenter.default.addObserver(
        forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main
    ) { [weak overlay] _ in
        DispatchQueue.main.async { overlay?.refreshAndReport() }
    }
    send(["type": "ready", "pid": getpid(), "platform": "darwin", "displays": NSScreen.screens.map { Display(screen: $0).json }])
    withExtendedLifetime(guardrail) { app.run() }
    overlay.stop()
}

@main
private struct IdleAlarmMain {
    @MainActor static func main() { run() }
}
