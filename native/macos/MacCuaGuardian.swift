import Foundation
import AppKit
import CoreGraphics
import Darwin

// MARK: - Runtime Paths (Isolated via MAC_CUA_STATE_DIR / PLUGIN_DATA)

let stateDir: String = {
    let env = ProcessInfo.processInfo.environment
    if let d = env["CUA_REPL_STATE_DIR"], !d.isEmpty { return d }
    if let d = env["MAC_CUA_STATE_DIR"], !d.isEmpty { return d }
    if let d = env["PLUGIN_DATA"], !d.isEmpty { return d }
    return (NSHomeDirectory() as NSString).appendingPathComponent(".computer-use-repl")
}()

let bannerPrefix: String = {
    let env = ProcessInfo.processInfo.environment
    if let label = env["MAC_CUA_BANNER_LABEL"], !label.isEmpty { return label }
    return "Computer Use"
}()

let socketPath = (stateDir as NSString).appendingPathComponent("guardian.sock")
let cancelFlagPath = (stateDir as NSString).appendingPathComponent("cancel.flag")
let pidFilePath = (stateDir as NSString).appendingPathComponent("guardian.pid")

func ensureRuntimeDir() {
    try? FileManager.default.createDirectory(atPath: stateDir, withIntermediateDirectories: true)
}

// MARK: - Custom Views

class PillBannerView: NSView {
    private let dotLayer = CALayer()
    private let label = NSTextField(labelWithString: "\(bannerPrefix) active · Esc to cancel")

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        layer?.cornerRadius = frameRect.height / 2
        layer?.backgroundColor = NSColor(calibratedRed: 0.09, green: 0.10, blue: 0.14, alpha: 0.90).cgColor
        layer?.borderWidth = 1.0
        layer?.borderColor = NSColor(calibratedRed: 0.42, green: 0.56, blue: 0.98, alpha: 0.55).cgColor

        dotLayer.frame = CGRect(x: 14, y: (frameRect.height - 10) / 2, width: 10, height: 10)
        dotLayer.cornerRadius = 5
        dotLayer.backgroundColor = NSColor(calibratedRed: 0.35, green: 0.62, blue: 1.0, alpha: 1.0).cgColor
        layer?.addSublayer(dotLayer)

        label.font = NSFont.systemFont(ofSize: 12.5, weight: .medium)
        label.textColor = NSColor.white
        label.lineBreakMode = .byTruncatingTail
        label.frame = NSRect(x: 32, y: (frameRect.height - 18) / 2, width: frameRect.width - 46, height: 18)
        addSubview(label)
    }

    required init?(coder: NSCoder) { fatalError() }

    func updateText(_ text: String, accent: NSColor? = nil) {
        label.stringValue = text
        if let accent = accent {
            dotLayer.backgroundColor = accent.cgColor
        }
    }
}

class AgentCursorView: NSView {
    private let ringLayer = CAShapeLayer()
    private let dotLayer = CALayer()

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true

        let center = CGPoint(x: frameRect.width / 2, y: frameRect.height / 2)
        let ringRect = CGRect(x: center.x - 14, y: center.y - 14, width: 28, height: 28)
        ringLayer.path = CGPath(ellipseIn: ringRect, transform: nil)
        ringLayer.fillColor = NSColor(calibratedRed: 0.35, green: 0.62, blue: 1.0, alpha: 0.18).cgColor
        ringLayer.strokeColor = NSColor(calibratedRed: 0.35, green: 0.62, blue: 1.0, alpha: 0.95).cgColor
        ringLayer.lineWidth = 2.0
        layer?.addSublayer(ringLayer)

        dotLayer.frame = CGRect(x: center.x - 4, y: center.y - 4, width: 8, height: 8)
        dotLayer.cornerRadius = 4
        dotLayer.backgroundColor = NSColor(calibratedRed: 0.25, green: 0.54, blue: 1.0, alpha: 1.0).cgColor
        layer?.addSublayer(dotLayer)
    }

    required init?(coder: NSCoder) { fatalError() }

    func pulseClick() {
        let pulse = CABasicAnimation(keyPath: "transform.scale")
        pulse.fromValue = 0.85
        pulse.toValue = 1.55
        pulse.duration = 0.24
        pulse.autoreverses = true
        pulse.timingFunction = CAMediaTimingFunction(name: .easeOut)
        ringLayer.position = CGPoint(x: bounds.midX, y: bounds.midY)
        ringLayer.anchorPoint = CGPoint(x: 0.5, y: 0.5)
        ringLayer.bounds = bounds
        ringLayer.add(pulse, forKey: "cuaClickPulse")
    }
}

// MARK: - Guardian Controller

class GuardianAppDelegate: NSObject, NSApplicationDelegate {
    private var bannerPanel: NSPanel!
    private var bannerView: PillBannerView!
    private var cursorPanel: NSPanel!
    private var cursorView: AgentCursorView!

    private var isActive = false
    private var escMonitor: Any? = nil
    private var idleTimer: Timer? = nil
    private var cursorHideTimer: Timer? = nil
    private var serverSocket: Int32 = -1
    private var currentCursorTopLeft = CGPoint(x: 200, y: 200)

    func applicationDidFinishLaunching(_ notification: Notification) {
        ensureRuntimeDir()
        writePidFile()
        setupPanels()
        startUnixSocketServer()
    }

    func applicationWillTerminate(_ notification: Notification) {
        deactivateSession()
        if serverSocket >= 0 { close(serverSocket) }
        unlink(socketPath)
        try? FileManager.default.removeItem(atPath: pidFilePath)
    }

    private func writePidFile() {
        let pidStr = "\(ProcessInfo.processInfo.processIdentifier)\n"
        try? pidStr.write(toFile: pidFilePath, atomically: true, encoding: .utf8)
    }

    private func setupPanels() {
        let bannerWidth: CGFloat = 430
        let bannerHeight: CGFloat = 34
        let screenFrame = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        let bx = screenFrame.midX - bannerWidth / 2
        let by = screenFrame.maxY - bannerHeight - 12

        bannerPanel = NSPanel(
            contentRect: NSRect(x: bx, y: by, width: bannerWidth, height: bannerHeight),
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        bannerPanel.isOpaque = false
        bannerPanel.backgroundColor = .clear
        bannerPanel.hasShadow = true
        bannerPanel.level = .statusBar
        bannerPanel.ignoresMouseEvents = true
        bannerPanel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        bannerView = PillBannerView(frame: NSRect(x: 0, y: 0, width: bannerWidth, height: bannerHeight))
        bannerPanel.contentView = bannerView

        cursorPanel = NSPanel(
            contentRect: NSRect(x: 100, y: 100, width: 48, height: 48),
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        cursorPanel.isOpaque = false
        cursorPanel.backgroundColor = .clear
        cursorPanel.hasShadow = false
        cursorPanel.level = .normal
        cursorPanel.ignoresMouseEvents = true
        cursorPanel.collectionBehavior = [.ignoresCycle]
        cursorView = AgentCursorView(frame: NSRect(x: 0, y: 0, width: 48, height: 48))
        cursorPanel.contentView = cursorView
    }

    private func topLeftToAppKit(_ pt: CGPoint, panelSize: CGSize) -> NSPoint {
        let primaryHeight = NSScreen.screens.first?.frame.height ?? 900
        let appKitX = pt.x - panelSize.width / 2
        let appKitY = primaryHeight - pt.y - panelSize.height / 2
        return NSPoint(x: appKitX, y: appKitY)
    }

    private func resetIdleTimer() {
        idleTimer?.invalidate()
        idleTimer = Timer.scheduledTimer(withTimeInterval: 60.0, repeats: false) { [weak self] _ in
            self?.deactivateSession()
        }
    }

    private func activateSession(title: String?) {
        try? FileManager.default.removeItem(atPath: cancelFlagPath)

        let displayMsg: String
        if let t = title, !t.isEmpty {
            displayMsg = "\(bannerPrefix) · \(t) · Esc to cancel"
        } else {
            displayMsg = "\(bannerPrefix) active · Esc to cancel"
        }
        bannerView.updateText(displayMsg, accent: NSColor(calibratedRed: 0.35, green: 0.62, blue: 1.0, alpha: 1.0))

        if let sf = NSScreen.main?.visibleFrame {
            let bx = sf.midX - bannerPanel.frame.width / 2
            let by = sf.maxY - bannerPanel.frame.height - 12
            bannerPanel.setFrameOrigin(NSPoint(x: bx, y: by))
        }
        bannerPanel.orderFrontRegardless()

        if !isActive {
            isActive = true
            // Listen for Esc only while an active turn is running
            escMonitor = NSEvent.addGlobalMonitorForEvents(matching: .keyDown) { [weak self] event in
                if event.keyCode == 53 {
                    DispatchQueue.main.async {
                        self?.triggerCancel()
                    }
                }
            }
        }
        resetIdleTimer()
    }

    private func triggerCancel() {
        guard isActive else { return }
        let payload = "{\"canceled\":true,\"timestamp\":\(Date().timeIntervalSince1970)}\n"
        try? payload.write(toFile: cancelFlagPath, atomically: true, encoding: .utf8)
        bannerView.updateText("\(bannerPrefix) canceled (Esc)", accent: NSColor.systemOrange)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.65) { [weak self] in
            self?.deactivateSession()
        }
    }

    private func resetCursorHideTimer() {
        cursorHideTimer?.invalidate()
        cursorHideTimer = Timer.scheduledTimer(withTimeInterval: 2.5, repeats: false) { [weak self] _ in
            self?.cursorPanel.orderOut(nil)
        }
    }

    private func extractAppName(from title: String?) -> String? {
        guard let t = title?.trimmingCharacters(in: .whitespacesAndNewlines), !t.isEmpty else { return nil }
        for prefix in ["Clicking ", "Scrolling ", "Moving in ", "Dragging in "] {
            if t.hasPrefix(prefix) {
                let name = String(t.dropFirst(prefix.count)).trimmingCharacters(in: .whitespacesAndNewlines)
                if !name.isEmpty { return name }
            }
        }
        return nil
    }

    private func resolveTargetWindow(windowId: Int?, pid: Int?, title: String?, point: CGPoint) -> (Int, Int)? {
        guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else {
            return nil
        }
        let myWinNum = cursorPanel.windowNumber
        let bannerWinNum = bannerPanel.windowNumber

        func boundsContains(_ info: [String: Any], _ pt: CGPoint) -> Bool {
            guard let b = info[kCGWindowBounds as String] as? [String: Any],
                  let x = (b["X"] as? NSNumber)?.doubleValue,
                  let y = (b["Y"] as? NSNumber)?.doubleValue,
                  let w = (b["Width"] as? NSNumber)?.doubleValue,
                  let h = (b["Height"] as? NSNumber)?.doubleValue,
                  w >= 16, h >= 16 else { return false }
            return Double(pt.x) >= x && Double(pt.x) <= x + w && Double(pt.y) >= y && Double(pt.y) <= y + h
        }

        func validEntry(_ info: [String: Any]) -> (Int, Int, Int, String)? {
            guard let num = (info[kCGWindowNumber as String] as? NSNumber)?.intValue,
                  num > 0, num != myWinNum, num != bannerWinNum else { return nil }
            let layer = (info[kCGWindowLayer as String] as? NSNumber)?.intValue ?? 0
            let ownerPid = (info[kCGWindowOwnerPID as String] as? NSNumber)?.intValue ?? 0
            let ownerName = (info[kCGWindowOwnerName as String] as? String) ?? ""
            guard let b = info[kCGWindowBounds as String] as? [String: Any],
                  let w = (b["Width"] as? NSNumber)?.doubleValue,
                  let h = (b["Height"] as? NSNumber)?.doubleValue,
                  w >= 16, h >= 16 else { return nil }
            return (num, layer, ownerPid, ownerName)
        }

        if let wid = windowId, wid > 0 {
            for info in list {
                if let (num, layer, _, _) = validEntry(info), num == wid {
                    return (num, layer)
                }
            }
        }

        if let targetPid = pid, targetPid > 0 {
            var firstPidMatch: (Int, Int)? = nil
            for info in list {
                guard let (num, layer, ownerPid, _) = validEntry(info), ownerPid == targetPid, layer >= 0 else { continue }
                if boundsContains(info, point) { return (num, layer) }
                if firstPidMatch == nil { firstPidMatch = (num, layer) }
            }
            if let hit = firstPidMatch { return hit }
        }

        if let appName = extractAppName(from: title) {
            var firstNameMatch: (Int, Int)? = nil
            for info in list {
                guard let (num, layer, _, ownerName) = validEntry(info),
                      layer >= 0,
                      ownerName.caseInsensitiveCompare(appName) == .orderedSame else { continue }
                if boundsContains(info, point) { return (num, layer) }
                if firstNameMatch == nil { firstNameMatch = (num, layer) }
            }
            if let hit = firstNameMatch { return hit }
        }

        return nil
    }

    private func deactivateSession() {
        isActive = false
        idleTimer?.invalidate()
        idleTimer = nil
        cursorHideTimer?.invalidate()
        cursorHideTimer = nil
        if let monitor = escMonitor {
            NSEvent.removeMonitor(monitor)
            escMonitor = nil
        }
        bannerPanel.orderOut(nil)
        cursorPanel.orderOut(nil)
    }

    private func glideCursor(to x: CGFloat, y: CGFloat, pulse: Bool, windowId: Int?, pid: Int?, title: String?) {
        let target = CGPoint(x: x, y: y)
        guard let (targetWinNum, targetLayer) = resolveTargetWindow(windowId: windowId, pid: pid, title: title, point: target) else {
            cursorPanel.orderOut(nil)
            resetIdleTimer()
            return
        }

        let maxLayer = Int(CGWindowLevelForKey(.floatingWindow))
        cursorPanel.level = NSWindow.Level(rawValue: min(max(0, targetLayer), maxLayer))

        let origin = topLeftToAppKit(target, panelSize: cursorPanel.frame.size)
        if !cursorPanel.isVisible {
            cursorPanel.setFrameOrigin(origin)
        } else {
            NSAnimationContext.runAnimationGroup { ctx in
                ctx.duration = 0.16
                ctx.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
                cursorPanel.animator().setFrameOrigin(origin)
            }
        }
        // Sandwich cursor directly above the target window (behind any window in front of it, including the user's active window)
        cursorPanel.order(.above, relativeTo: targetWinNum)
        currentCursorTopLeft = target
        if pulse {
            cursorView.pulseClick()
        }
        resetCursorHideTimer()
        resetIdleTimer()
    }

    private func handleCommand(_ dict: [String: Any]) -> [String: Any] {
        let cmd = (dict["cmd"] as? String) ?? ""
        switch cmd {
        case "ping":
            if isActive { resetIdleTimer() }
            return ["ok": true, "pid": Int(ProcessInfo.processInfo.processIdentifier), "active": isActive]
        case "session_start", "status":
            let title = dict["title"] as? String
            activateSession(title: title)
            return ["ok": true, "active": true]
        case "cursor_move":
            let x = CGFloat((dict["x"] as? Double) ?? Double(currentCursorTopLeft.x))
            let y = CGFloat((dict["y"] as? Double) ?? Double(currentCursorTopLeft.y))
            let windowId = (dict["windowId"] as? NSNumber)?.intValue
            let pid = (dict["pid"] as? NSNumber)?.intValue
            let title = dict["title"] as? String
            if !isActive { activateSession(title: title) }
            glideCursor(to: x, y: y, pulse: false, windowId: windowId, pid: pid, title: title)
            return ["ok": true]
        case "cursor_click":
            let x = CGFloat((dict["x"] as? Double) ?? Double(currentCursorTopLeft.x))
            let y = CGFloat((dict["y"] as? Double) ?? Double(currentCursorTopLeft.y))
            let windowId = (dict["windowId"] as? NSNumber)?.intValue
            let pid = (dict["pid"] as? NSNumber)?.intValue
            let title = dict["title"] as? String
            if !isActive { activateSession(title: title) }
            glideCursor(to: x, y: y, pulse: true, windowId: windowId, pid: pid, title: title)
            return ["ok": true]
        case "turn_ended", "hide":
            deactivateSession()
            return ["ok": true, "active": false]
        case "shutdown":
            deactivateSession()
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
                NSApp.terminate(nil)
            }
            return ["ok": true, "shuttingDown": true]
        default:
            return ["ok": false, "error": "Unknown guardian cmd: \(cmd)"]
        }
    }

    // MARK: - Unix Domain Socket Server

    private func startUnixSocketServer() {
        unlink(socketPath)
        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else { return }
        serverSocket = fd

        var addr = sockaddr_un()
        addr.sun_family = sa_family_t(AF_UNIX)
        let pathBytes = Array(socketPath.utf8CString)
        let maxLen = MemoryLayout.size(ofValue: addr.sun_path)
        if pathBytes.count >= maxLen { close(fd); return }
        withUnsafeMutableBytes(of: &addr.sun_path) { buf in
            for i in 0..<pathBytes.count {
                buf[i] = UInt8(bitPattern: pathBytes[i])
            }
        }

        let bindRes = withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                Darwin.bind(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size))
            }
        }
        guard bindRes == 0 else { close(fd); return }
        chmod(socketPath, 0o600)
        guard listen(fd, 16) == 0 else { close(fd); return }

        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            while let self = self {
                let client = accept(fd, nil, nil)
                if client < 0 { break }
                var data = Data()
                var buf = [UInt8](repeating: 0, count: 4096)
                while true {
                    let n = read(client, &buf, buf.count)
                    if n <= 0 { break }
                    data.append(contentsOf: buf[0..<n])
                    if data.contains(UInt8(ascii: "\n")) || data.count > 65536 { break }
                }

                var response: [String: Any] = ["ok": false, "error": "Invalid JSON"]
                if let obj = try? JSONSerialization.jsonObject(with: data, options: []),
                   let dict = obj as? [String: Any] {
                    let sem = DispatchSemaphore(value: 0)
                    DispatchQueue.main.async {
                        response = self.handleCommand(dict)
                        sem.signal()
                    }
                    _ = sem.wait(timeout: .now() + 3)
                }

                if let out = try? JSONSerialization.data(withJSONObject: response, options: []) {
                    var line = out
                    line.append(UInt8(ascii: "\n"))
                    line.withUnsafeBytes { ptr in
                        if let base = ptr.baseAddress {
                            _ = write(client, base, line.count)
                        }
                    }
                }
                close(client)
            }
        }
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let delegate = GuardianAppDelegate()
app.delegate = delegate
app.run()
