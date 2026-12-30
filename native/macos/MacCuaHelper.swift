import Foundation
import Darwin
import AppKit
import ApplicationServices
import CoreGraphics
import ScreenCaptureKit
import CoreImage
import Vision

// MARK: - JSON Helpers

func jsonOrNull<T>(_ value: T?) -> Any {
    if let v = value { return v }
    return NSNull()
}

func readStdinJSON() -> [String: Any] {
    let data = FileHandle.standardInput.readDataToEndOfFile()
    guard !data.isEmpty,
          let obj = try? JSONSerialization.jsonObject(with: data, options: []),
          let dict = obj as? [String: Any] else {
        return [:]
    }
    return dict
}

private let enhancedUIRestoreLock = NSLock()
private var enhancedUIRestoreApps: [(pid: pid_t, element: AXUIElement)] = []
private var enhancedUIRestorePids: Set<pid_t> = []

func restoreEnhancedUI() {
    enhancedUIRestoreLock.lock()
    guard !enhancedUIRestoreApps.isEmpty else {
        enhancedUIRestoreLock.unlock()
        return
    }
    let toRestore = enhancedUIRestoreApps
    enhancedUIRestoreApps.removeAll()
    enhancedUIRestorePids.removeAll()
    enhancedUIRestoreLock.unlock()
    for entry in toRestore {
        _ = AXUIElementSetAttributeValue(entry.element, "AXEnhancedUserInterface" as CFString, kCFBooleanFalse)
        // Re-assert AXManualAccessibility so Electron <= 36 (where AXEnhancedUserInterface=false calls DisableAccessibility) stays accessible
        _ = AXUIElementSetAttributeValue(entry.element, "AXManualAccessibility" as CFString, kCFBooleanTrue)
    }
}

func emitJSON(_ value: Any, exitCode: Int32 = 0) -> Never {
    restoreEnhancedUI()
    if JSONSerialization.isValidJSONObject(value),
       let data = try? JSONSerialization.data(withJSONObject: value, options: []),
       let str = String(data: data, encoding: .utf8) {
        print(str)
    } else {
        print("{\"ok\":false,\"error\":\"JSON serialization failed\"}")
    }
    fflush(stdout)
    exit(exitCode)
}

func emitError(_ message: String, code: String = "ERR_HELPER", details: [String: Any]? = nil) -> Never {
    var payload: [String: Any] = ["ok": false, "code": code, "error": message]
    if let details = details {
        payload["details"] = details
    }
    emitJSON(payload, exitCode: 0)
}

// MARK: - Accessibility Helpers

func axCopyAttr(_ element: AXUIElement, _ attr: String) -> AnyObject? {
    var value: CFTypeRef?
    let err = AXUIElementCopyAttributeValue(element, attr as CFString, &value)
    guard err == .success, let v = value else { return nil }
    return v
}

let snapshotBatchAttrs: [String] = [
    kAXRoleAttribute,
    kAXSubroleAttribute,
    kAXTitleAttribute,
    kAXDescriptionAttribute,
    kAXValueAttribute,
    kAXPlaceholderValueAttribute,
    kAXIdentifierAttribute,
    kAXEnabledAttribute,
    kAXFocusedAttribute,
    kAXPositionAttribute,
    kAXSizeAttribute
]

func axCopyMultiAttrs(_ element: AXUIElement, _ attrs: [String]) -> [String: AnyObject]? {
    var valuesRef: CFArray?
    let err = AXUIElementCopyMultipleAttributeValues(element, attrs as CFArray, [], &valuesRef)
    guard err == .success, let arr = valuesRef as? [AnyObject], arr.count == attrs.count else {
        return nil
    }
    var out: [String: AnyObject] = [:]
    out.reserveCapacity(attrs.count)
    for (i, raw) in arr.enumerated() {
        if CFGetTypeID(raw) == AXValueGetTypeID() && AXValueGetType(raw as! AXValue) == .axError {
            continue
        }
        if raw is NSNull { continue }
        out[attrs[i]] = raw
    }
    return out
}

func extractString(_ val: AnyObject?) -> String? {
    guard let v = val else { return nil }
    if let s = v as? String { return s.isEmpty ? nil : s }
    if let n = v as? NSNumber { return n.stringValue }
    return nil
}

func extractBool(_ val: AnyObject?) -> Bool? {
    guard let n = val as? NSNumber else { return nil }
    return n.boolValue
}

func extractFrame(_ posRef: AnyObject?, _ sizeRef: AnyObject?) -> [String: Double]? {
    guard let p = posRef, let s = sizeRef,
          CFGetTypeID(p) == AXValueGetTypeID(),
          CFGetTypeID(s) == AXValueGetTypeID() else {
        return nil
    }
    var point = CGPoint.zero
    var size = CGSize.zero
    guard AXValueGetValue(p as! AXValue, .cgPoint, &point),
          AXValueGetValue(s as! AXValue, .cgSize, &size) else {
        return nil
    }
    if !point.x.isFinite || !point.y.isFinite || !size.width.isFinite || !size.height.isFinite {
        return nil
    }
    return [
        "x": Double(round(point.x * 10) / 10),
        "y": Double(round(point.y * 10) / 10),
        "width": Double(round(size.width * 10) / 10),
        "height": Double(round(size.height * 10) / 10)
    ]
}

func axStringAttr(_ element: AXUIElement, _ attr: String) -> String? {
    guard let val = axCopyAttr(element, attr) else { return nil }
    if let s = val as? String { return s.isEmpty ? nil : s }
    if let n = val as? NSNumber { return n.stringValue }
    return nil
}

func axBoolAttr(_ element: AXUIElement, _ attr: String) -> Bool? {
    guard let val = axCopyAttr(element, attr) as? NSNumber else { return nil }
    return val.boolValue
}

func axFrame(_ element: AXUIElement) -> [String: Double]? {
    guard let posRef = axCopyAttr(element, kAXPositionAttribute),
          let sizeRef = axCopyAttr(element, kAXSizeAttribute),
          CFGetTypeID(posRef) == AXValueGetTypeID(),
          CFGetTypeID(sizeRef) == AXValueGetTypeID() else {
        return nil
    }
    var point = CGPoint.zero
    var size = CGSize.zero
    AXValueGetValue(posRef as! AXValue, .cgPoint, &point)
    AXValueGetValue(sizeRef as! AXValue, .cgSize, &size)
    if !point.x.isFinite || !point.y.isFinite || !size.width.isFinite || !size.height.isFinite {
        return nil
    }
    return [
        "x": Double(round(point.x * 10) / 10),
        "y": Double(round(point.y * 10) / 10),
        "width": Double(round(size.width * 10) / 10),
        "height": Double(round(size.height * 10) / 10)
    ]
}

func axActions(_ element: AXUIElement) -> [String] {
    var names: CFArray?
    let err = AXUIElementCopyActionNames(element, &names)
    guard err == .success, let arr = names as? [String] else { return [] }
    return arr
}

func axChildren(_ element: AXUIElement) -> [AXUIElement] {
    if let visible = axCopyAttr(element, kAXVisibleChildrenAttribute) as? [AXUIElement], !visible.isEmpty {
        return visible
    }
    if let children = axCopyAttr(element, kAXChildrenAttribute) as? [AXUIElement] {
        return children
    }
    return []
}

@discardableResult
func enableElectronAccessibility(_ appEl: AXUIElement, pid: pid_t, allowEnhancedFallback: Bool = false) -> Bool {
    // Prefer AXManualAccessibility (Electron opt-in) + reading AXRole (Chromium kAXModeBasic opt-in)
    // without mutating AppKit AXEnhancedUserInterface behavior.
    _ = AXUIElementSetAttributeValue(appEl, "AXManualAccessibility" as CFString, kCFBooleanTrue)
    _ = axStringAttr(appEl, kAXRoleAttribute)
    guard allowEnhancedFallback else { return false }
    // Only temporarily enable AXEnhancedUserInterface if not already enabled (e.g. by VoiceOver/assistive tool),
    // and always restore it to false before exiting in emitJSON() or on SIGTERM so AppKit/XPC services never retain it.
    if axBoolAttr(appEl, "AXEnhancedUserInterface") == true {
        return false
    }
    // Register BEFORE setting the attribute so even a slow .cannotComplete or SIGTERM mid-call still restores it.
    enhancedUIRestoreLock.lock()
    let inserted = enhancedUIRestorePids.insert(pid).inserted
    if inserted {
        enhancedUIRestoreApps.append((pid: pid, element: appEl))
    }
    enhancedUIRestoreLock.unlock()

    let err = AXUIElementSetAttributeValue(appEl, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
    if err == .success {
        return true
    }
    if err == .attributeUnsupported || err == .illegalArgument || err == .invalidUIElement || err == .notImplemented {
        if inserted {
            enhancedUIRestoreLock.lock()
            enhancedUIRestorePids.remove(pid)
            enhancedUIRestoreApps.removeAll { $0.pid == pid }
            enhancedUIRestoreLock.unlock()
        }
        return false
    }
    // Keep registered for .cannotComplete / other transient errors where the target app may still apply it asynchronously.
    return false
}

func walkElementPath(_ appEl: AXUIElement, path: [Int]) -> AXUIElement? {
    if path.isEmpty { return appEl }

    // First segment indexes into AXWindows (or children fallback)
    var current: AXUIElement
    let windows = (axCopyAttr(appEl, kAXWindowsAttribute) as? [AXUIElement]) ?? []
    let firstIdx = path[0]
    if firstIdx >= 0 && firstIdx < windows.count {
        current = windows[firstIdx]
    } else {
        let topChildren = axChildren(appEl)
        guard firstIdx >= 0 && firstIdx < topChildren.count else { return nil }
        current = topChildren[firstIdx]
    }

    var segIdx = 1
    while segIdx < path.count {
        let idx = path[segIdx]
        if idx == -1 {
            // Negative sentinel -1 addresses kAXSheetsAttribute[sheetIdx] (e.g. NSOpenPanel/NSSavePanel sheets)
            guard segIdx + 1 < path.count else { return nil }
            let sheetIdx = path[segIdx + 1]
            let sheets = (axCopyAttr(current, "AXSheets") as? [AXUIElement]) ?? []
            guard sheetIdx >= 0 && sheetIdx < sheets.count else { return nil }
            current = sheets[sheetIdx]
            segIdx += 2
        } else {
            let children = axChildren(current)
            guard idx >= 0 && idx < children.count else { return nil }
            current = children[idx]
            segIdx += 1
        }
    }
    return current
}

func resolveElementByPath(pid: pid_t, path: [Int]) -> AXUIElement? {
    let appEl = AXUIElementCreateApplication(pid)
    enableElectronAccessibility(appEl, pid: pid, allowEnhancedFallback: false)
    if let hit = walkElementPath(appEl, path: path) {
        return hit
    }
    if enableElectronAccessibility(appEl, pid: pid, allowEnhancedFallback: true) {
        usleep(30_000)
        return walkElementPath(appEl, path: path)
    }
    return nil
}

func boundsMatchTarget(_ frame: [String: Double], _ target: CGRect) -> Bool {
    let fx = frame["x"] ?? 0
    let fy = frame["y"] ?? 0
    let fw = frame["width"] ?? 0
    let fh = frame["height"] ?? 0
    let dx = abs(fx - Double(target.origin.x))
    let dy = abs(fy - Double(target.origin.y))
    let dw = abs(fw - Double(target.width))
    let dh = abs(fh - Double(target.height))
    if dx < 25 && dy < 25 && dw < 35 && dh < 35 { return true }
    // Secondary IoU check handles sheet shadow/titlebar inset variations on macOS XPC panels
    let rect = CGRect(x: fx, y: fy, width: fw, height: fh)
    let inter = rect.intersection(target)
    if !inter.isNull && !inter.isEmpty {
        let interArea = Double(inter.width * inter.height)
        let unionArea = Double(rect.width * rect.height + target.width * target.height) - interArea
        if unionArea > 0 && (interArea / unionArea) >= 0.60 {
            return true
        }
    }
    return false
}

func collectWindowSheets(_ win: AXUIElement, windowIndex wIdx: Int) -> [(element: AXUIElement, path: [Int], frame: [String: Double]?, title: String)] {
    var result: [(element: AXUIElement, path: [Int], frame: [String: Double]?, title: String)] = []
    let winChildren = axChildren(win)
    let attrSheets = (axCopyAttr(win, "AXSheets") as? [AXUIElement]) ?? []

    func alreadyAdded(_ el: AXUIElement) -> Bool {
        return result.contains { CFEqual($0.element, el) }
    }

    for (sIdx, sheet) in attrSheets.enumerated() {
        if alreadyAdded(sheet) { continue }
        var resolvedPath: [Int] = [wIdx, -1, sIdx]
        if let childIdx = winChildren.firstIndex(where: { CFEqual($0, sheet) }) {
            resolvedPath = [wIdx, childIdx]
        }
        result.append((
            element: sheet,
            path: resolvedPath,
            frame: axFrame(sheet),
            title: axStringAttr(sheet, kAXTitleAttribute) ?? ""
        ))
    }

    for (cIdx, child) in winChildren.enumerated() {
        if axStringAttr(child, kAXRoleAttribute) == "AXSheet" && !alreadyAdded(child) {
            result.append((
                element: child,
                path: [wIdx, cIdx],
                frame: axFrame(child),
                title: axStringAttr(child, kAXTitleAttribute) ?? ""
            ))
        }
    }

    return result
}

let interactiveRoles: Set<String> = [
    "AXButton", "AXTextField", "AXTextArea", "AXCheckBox", "AXRadioButton",
    "AXPopUpButton", "AXComboBox", "AXMenuButton", "AXMenuItem", "AXLink",
    "AXTab", "AXSlider", "AXIncrementor", "AXDisclosureTriangle", "AXRow",
    "AXCell", "AXOutlineRow", "AXStaticText", "AXImage", "AXToolbarButton",
    "AXColorWell", "AXSegmentedControl", "AXSwitch", "AXSearchField", "AXSecureTextField"
]

let actionableActions: Set<String> = [
    "AXPress", "AXConfirm", "AXPick", "AXShowMenu", "AXIncrement", "AXDecrement", "AXOpen"
]

// MARK: - Commands

func cmdPermissions(_ req: [String: Any]) {
    let prompt = (req["prompt"] as? Bool) ?? false
    let axOpts = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: prompt] as CFDictionary
    let axTrusted = AXIsProcessTrustedWithOptions(axOpts)
    var screenRecording = CGPreflightScreenCaptureAccess()
    if !screenRecording && prompt {
        screenRecording = CGRequestScreenCaptureAccess()
    }
    emitJSON([
        "ok": true,
        "accessibility": axTrusted,
        "screenRecording": screenRecording
    ])
}

func cmdState(_ req: [String: Any]) {
    let includeAccessory = (req["includeAccessory"] as? Bool) ?? false

    // Window list from WindowServer (works without focus)
    let rawWindows = (CGWindowListCopyWindowInfo([.optionAll, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]]) ?? []
    var windowsByPid: [pid_t: [[String: Any]]] = [:]
    var allWindows: [[String: Any]] = []

    for w in rawWindows {
        let layer = (w[kCGWindowLayer as String] as? Int) ?? 0
        if layer != 0 { continue }
        guard let pid = w[kCGWindowOwnerPID as String] as? pid_t,
              let wid = w[kCGWindowNumber as String] as? Int,
              let boundsDict = w[kCGWindowBounds as String] as? [String: Any] else { continue }
        let width = (boundsDict["Width"] as? Double) ?? 0
        let height = (boundsDict["Height"] as? Double) ?? 0
        if width < 10 || height < 10 { continue }
        let x = (boundsDict["X"] as? Double) ?? 0
        let y = (boundsDict["Y"] as? Double) ?? 0
        let title = (w[kCGWindowName as String] as? String) ?? ""
        let owner = (w[kCGWindowOwnerName as String] as? String) ?? ""
        let onScreen = (w[kCGWindowIsOnscreen as String] as? Bool) ?? false

        let winInfo: [String: Any] = [
            "windowId": wid,
            "pid": Int(pid),
            "owner": owner,
            "title": title,
            "onScreen": onScreen,
            "bounds": ["x": x, "y": y, "width": width, "height": height]
        ]
        windowsByPid[pid, default: []].append(winInfo)
        allWindows.append(winInfo)
    }

    var apps: [[String: Any]] = []
    for app in NSWorkspace.shared.runningApplications {
        let pid = app.processIdentifier
        let policy = app.activationPolicy
        let hasWin = !(windowsByPid[pid]?.isEmpty ?? true)
        if policy != .regular && !(includeAccessory && hasWin) { continue }
        let name = app.localizedName ?? ""
        if name.isEmpty { continue }
        apps.append([
            "pid": Int(pid),
            "name": name,
            "bundleId": app.bundleIdentifier ?? "",
            "active": app.isActive,
            "hidden": app.isHidden,
            "path": app.bundleURL?.path ?? "",
            "windows": windowsByPid[pid] ?? []
        ])
    }

    // Displays (convert AppKit bottom-left coordinates to top-left display coordinates)
    let primaryHeight = NSScreen.screens.first?.frame.height ?? 0
    var displays: [[String: Any]] = []
    for (idx, screen) in NSScreen.screens.enumerated() {
        let screenNum = (screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value ?? 0
        let f = screen.frame
        let topY = primaryHeight - (f.origin.y + f.height)
        displays.append([
            "index": idx,
            "displayId": Int(screenNum),
            "primary": idx == 0,
            "scale": Double(screen.backingScaleFactor),
            "bounds": [
                "x": Double(f.origin.x),
                "y": Double(topY),
                "width": Double(f.width),
                "height": Double(f.height)
            ]
        ])
    }

    let mouseAppKit = NSEvent.mouseLocation
    let mouseTopLeft = [
        "x": Double(round(mouseAppKit.x * 10) / 10),
        "y": Double(round((primaryHeight - mouseAppKit.y) * 10) / 10)
    ]

    emitJSON([
        "ok": true,
        "accessibilityTrusted": AXIsProcessTrusted(),
        "screenRecordingGranted": CGPreflightScreenCaptureAccess(),
        "frontmostApp": NSWorkspace.shared.frontmostApplication?.localizedName ?? "",
        "frontmostPid": Int(NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0),
        "mouse": mouseTopLeft,
        "displays": displays,
        "apps": apps,
        "windowCount": allWindows.count,
        "skylightAvailable": SkyLightBridge.shared.isAvailable,
        "skylightEnabled": SkyLightBridge.shared.isEnabled
    ])
}

func cmdDialogState(_ req: [String: Any]) {
    guard AXIsProcessTrusted() else {
        emitError("macOS Accessibility permission is not granted for the host process.", code: "ERR_NO_AX_PERMISSION")
    }
    guard let pidInt = req["pid"] as? Int else {
        emitError("Missing required parameter: pid", code: "ERR_INVALID_ARGS")
    }
    let pid = pid_t(pidInt)
    let appEl = AXUIElementCreateApplication(pid)
    enableElectronAccessibility(appEl, pid: pid, allowEnhancedFallback: false)

    let startNs = DispatchTime.now().uptimeNanoseconds
    let budgetNs: UInt64 = 450 * 1_000_000

    var winsRef: CFTypeRef?
    let wErr = AXUIElementCopyAttributeValue(appEl, kAXWindowsAttribute as CFString, &winsRef)
    if wErr != .success && wErr != .noValue {
        emitError("Failed to query AXWindows for dialog-state (axError=\(wErr.rawValue))", code: "ERR_AX_QUERY")
    }
    let windows = (winsRef as? [AXUIElement]) ?? []
    var roots: [(element: AXUIElement, kind: String, windowIndex: Int, path: [Int], title: String, frame: [String: Double]?, requireFilePanelCheck: Bool)] = []

    func alreadyHasRoot(_ el: AXUIElement) -> Bool {
        return roots.contains { CFEqual($0.element, el) }
    }

    for (wIdx, win) in windows.enumerated() {
        let sheets = collectWindowSheets(win, windowIndex: wIdx)
        for s in sheets {
            if !alreadyHasRoot(s.element) {
                roots.append((element: s.element, kind: "sheet", windowIndex: wIdx, path: s.path, title: s.title, frame: s.frame, requireFilePanelCheck: false))
            }
        }
        let role = axStringAttr(win, kAXRoleAttribute) ?? ""
        let subrole = axStringAttr(win, kAXSubroleAttribute) ?? ""
        let title = axStringAttr(win, kAXTitleAttribute) ?? ""
        let isModal = axBoolAttr(win, kAXModalAttribute) ?? false
        let hasMinimizeBtn = axCopyAttr(win, kAXMinimizeButtonAttribute) != nil
        let hasFullScreenBtn = axCopyAttr(win, "AXFullScreenButton") != nil
        let isRegularDocWindow = hasMinimizeBtn || hasFullScreenBtn
        if (role == "AXSheet" || isModal) && !alreadyHasRoot(win) {
            roots.append((element: win, kind: role == "AXSheet" ? "sheet" : "dialog", windowIndex: wIdx, path: [wIdx], title: title, frame: axFrame(win), requireFilePanelCheck: false))
        } else if subrole == "AXDialog" && !isRegularDocWindow && !alreadyHasRoot(win) {
            // Non-modal AXDialog without window controls: only report if inspection confirms it is a file panel
            roots.append((element: win, kind: "dialog", windowIndex: wIdx, path: [wIdx], title: title, frame: axFrame(win), requireFilePanelCheck: true))
        }
    }

    let skipDescendRoles: Set<String> = ["AXOutline", "AXTable", "AXBrowser", "AXList"]
    var dialogsOut: [[String: Any]] = []

    for root in roots {
        var buttons: [[String: Any]] = []
        var textFields: [[String: Any]] = []
        var texts: [String] = []
        var visited = 0
        var truncated = false
        let defaultBtnRef = axCopyAttr(root.element, kAXDefaultButtonAttribute)

        // Breadth-first search so dialog buttons and filename fields are always collected before deep subtrees
        var queue: [(el: AXUIElement, path: [Int], depth: Int)] = [(root.element, root.path, 0)]
        var head = 0
        while head < queue.count {
            if visited >= 260 || (DispatchTime.now().uptimeNanoseconds - startNs) >= budgetNs {
                truncated = true
                break
            }
            let cur = queue[head]
            head += 1
            visited += 1

            let batch = axCopyMultiAttrs(cur.el, snapshotBatchAttrs)
            let role = extractString(batch?[kAXRoleAttribute]) ?? axStringAttr(cur.el, kAXRoleAttribute) ?? ""
            let title = extractString(batch?[kAXTitleAttribute])
            let desc = extractString(batch?[kAXDescriptionAttribute])
            let val = extractString(batch?[kAXValueAttribute])
            let placeholder = extractString(batch?[kAXPlaceholderValueAttribute])
            let identifier = extractString(batch?[kAXIdentifierAttribute])
            let enabled = extractBool(batch?[kAXEnabledAttribute]) ?? true
            let frame = extractFrame(batch?[kAXPositionAttribute], batch?[kAXSizeAttribute])

            var elPid: pid_t = 0
            let hasElPid = (AXUIElementGetPid(cur.el, &elPid) == .success && elPid > 0)

            if role == "AXButton" {
                let isDef: Bool = {
                    if let d = defaultBtnRef, CFEqual(d, cur.el) { return true }
                    return false
                }()
                var b: [String: Any] = [
                    "title": title ?? desc ?? "",
                    "enabled": enabled,
                    "isDefault": isDef,
                    "path": cur.path
                ]
                if hasElPid { b["elementPid"] = Int(elPid) }
                if let desc = desc { b["description"] = desc }
                if let identifier = identifier { b["identifier"] = identifier }
                if let frame = frame { b["frame"] = frame }
                buttons.append(b)
            } else if role == "AXTextField" || role == "AXComboBox" || role == "AXSearchField" {
                var tf: [String: Any] = [
                    "role": role,
                    "title": title ?? desc ?? "",
                    "value": val ?? "",
                    "enabled": enabled,
                    "path": cur.path
                ]
                if hasElPid { tf["elementPid"] = Int(elPid) }
                if let desc = desc { tf["description"] = desc }
                if let placeholder = placeholder { tf["placeholder"] = placeholder }
                if let identifier = identifier { tf["identifier"] = identifier }
                if let frame = frame { tf["frame"] = frame }
                textFields.append(tf)
            } else if role == "AXStaticText" && texts.count < 6 {
                let t = (val ?? title ?? desc ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                if !t.isEmpty && t.count <= 160 && !texts.contains(t) {
                    texts.append(t)
                }
            }

            if cur.depth >= 8 || skipDescendRoles.contains(role) { continue }
            let children = axChildren(cur.el)
            for (i, ch) in children.enumerated() {
                queue.append((ch, cur.path + [i], cur.depth + 1))
            }
        }

        let hasCancelBtn = buttons.contains { b in
            let lbl = ((b["title"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            return lbl == "cancel" || lbl == "취소"
        }
        let hasFileActionBtn = buttons.contains { b in
            let lbl = ((b["title"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            return lbl == "save" || lbl == "open" || lbl == "저장" || lbl == "열기" || lbl == "choose" || lbl == "선택"
        }
        let hasNonSearchField = textFields.contains { tf in
            let r = (tf["role"] as? String) ?? ""
            let hay = "\((tf["title"] as? String) ?? "") \((tf["description"] as? String) ?? "") \((tf["placeholder"] as? String) ?? "")".lowercased()
            return r != "AXSearchField" && !hay.contains("search") && !hay.contains("검색")
        }
        let looksFilePanel = hasCancelBtn && (hasFileActionBtn || hasNonSearchField)
        if root.requireFilePanelCheck && !looksFilePanel {
            continue
        }
        let resolvedKind = looksFilePanel ? "file_dialog" : root.kind

        let dObj: [String: Any] = [
            "kind": resolvedKind,
            "pid": pidInt,
            "windowIndex": root.windowIndex,
            "title": root.title,
            "path": root.path,
            "frame": jsonOrNull(root.frame),
            "truncated": truncated,
            "texts": texts,
            "buttons": buttons,
            "textFields": textFields
        ]
        dialogsOut.append(dObj)
    }

    let elapsedMs = Int((DispatchTime.now().uptimeNanoseconds - startNs) / 1_000_000)
    emitJSON([
        "ok": true,
        "pid": pidInt,
        "open": !dialogsOut.isEmpty,
        "count": dialogsOut.count,
        "elapsedMs": elapsedMs,
        "dialogs": dialogsOut
    ])
}

func cmdSnapshot(_ req: [String: Any]) {
    guard AXIsProcessTrusted() else {
        emitError("macOS Accessibility permission is not granted for the host process.", code: "ERR_NO_AX_PERMISSION")
    }
    guard let pidInt = req["pid"] as? Int else {
        emitError("Missing required parameter: pid", code: "ERR_INVALID_ARGS")
    }
    let pid = pid_t(pidInt)
    let maxDepth = (req["maxDepth"] as? Int) ?? 12
    let maxElements = max(1, (req["maxElements"] as? Int) ?? 450)
    let maxVisitedNodes = max(1, (req["maxVisitedNodes"] as? Int) ?? 3500)
    let budgetMs = max(250, (req["budgetMs"] as? Int) ?? 3500)
    let interactiveOnly = (req["interactiveOnly"] as? Bool) ?? false
    let targetWindowIndex = req["windowIndex"] as? Int
    let targetWindowTitle = req["windowTitle"] as? String
    let targetWindowId = req["windowId"] as? Int
    let sheetOnly = (req["sheetOnly"] as? Bool) ?? false
    let filterNeedle = ((req["filter"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    var roleFilters: Set<String> = []
    if let rawRoles = req["roles"] as? [String] {
        for r in rawRoles {
            let clean = r.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            if clean.isEmpty { continue }
            roleFilters.insert(clean)
            if clean.hasPrefix("ax") {
                roleFilters.insert(String(clean.dropFirst(2)))
            } else {
                roleFilters.insert("ax" + clean)
            }
        }
    }
    let startNs = DispatchTime.now().uptimeNanoseconds
    let budgetNs = UInt64(budgetMs) * 1_000_000

    let appEl = AXUIElementCreateApplication(pid)
    var enhancedFallbackTried = false
    enableElectronAccessibility(appEl, pid: pid, allowEnhancedFallback: false)

    // Optionally match windowId bounds from CGWindowList
    var targetBounds: CGRect? = nil
    if let wid = targetWindowId {
        let rawWindows = (CGWindowListCopyWindowInfo([.optionIncludingWindow], CGWindowID(wid)) as? [[String: Any]]) ?? []
        if let w = rawWindows.first, let bd = w[kCGWindowBounds as String] as? [String: Any] {
            targetBounds = CGRect(
                x: (bd["X"] as? Double) ?? 0,
                y: (bd["Y"] as? Double) ?? 0,
                width: (bd["Width"] as? Double) ?? 0,
                height: (bd["Height"] as? Double) ?? 0
            )
        }
    }

    var windows = (axCopyAttr(appEl, kAXWindowsAttribute) as? [AXUIElement]) ?? []
    if windows.isEmpty {
        enhancedFallbackTried = true
        if enableElectronAccessibility(appEl, pid: pid, allowEnhancedFallback: true) {
            usleep(40_000)
            windows = (axCopyAttr(appEl, kAXWindowsAttribute) as? [AXUIElement]) ?? []
        }
    }
    var windowSummaries: [[String: Any]] = []
    var selectedWindowIndices: [Int] = []
    var selectedSheetRoots: [(element: AXUIElement, path: [Int], windowIndex: Int)] = []

    for (idx, win) in windows.enumerated() {
        let title = axStringAttr(win, kAXTitleAttribute) ?? ""
        let frame = axFrame(win)
        let minimized = axBoolAttr(win, kAXMinimizedAttribute) ?? false
        let main = axBoolAttr(win, kAXMainAttribute) ?? false
        let subrole = axStringAttr(win, kAXSubroleAttribute) ?? ""
        let sheets = collectWindowSheets(win, windowIndex: idx)

        var summary: [String: Any] = [
            "index": idx,
            "title": title,
            "subrole": subrole,
            "minimized": minimized,
            "main": main,
            "hasSheet": !sheets.isEmpty,
            "sheetCount": sheets.count,
            "frame": jsonOrNull(frame)
        ]
        if !sheets.isEmpty {
            summary["sheets"] = sheets.map { s in
                [
                    "title": s.title,
                    "path": s.path,
                    "frame": jsonOrNull(s.frame)
                ] as [String: Any]
            }
        }
        windowSummaries.append(summary)

        var matchedSheetInWin = false
        if let tb = targetBounds {
            for s in sheets {
                if let sf = s.frame, boundsMatchTarget(sf, tb) {
                    selectedSheetRoots.append((element: s.element, path: s.path, windowIndex: idx))
                    matchedSheetInWin = true
                }
            }
        }

        if sheetOnly {
            let winMatchesFilter: Bool = {
                if let wantedIdx = targetWindowIndex { return idx == wantedIdx }
                if let wantedTitle = targetWindowTitle, !wantedTitle.isEmpty {
                    return title.localizedCaseInsensitiveContains(wantedTitle)
                }
                return true
            }()
            if winMatchesFilter && !matchedSheetInWin {
                for s in sheets {
                    selectedSheetRoots.append((element: s.element, path: s.path, windowIndex: idx))
                }
            }
            continue
        }

        if matchedSheetInWin {
            continue
        }

        if let wantedIdx = targetWindowIndex {
            if idx == wantedIdx { selectedWindowIndices.append(idx) }
        } else if let wantedTitle = targetWindowTitle, !wantedTitle.isEmpty {
            if title.localizedCaseInsensitiveContains(wantedTitle) { selectedWindowIndices.append(idx) }
        } else if let tb = targetBounds, let f = frame {
            if boundsMatchTarget(f, tb) {
                selectedWindowIndices.append(idx)
            }
        }
    }

    if !sheetOnly && selectedSheetRoots.isEmpty && selectedWindowIndices.isEmpty && !windows.isEmpty {
        // Default: include main window first (or index 0) and any non-minimized standard windows (up to 3)
        let nonMin = windows.indices.filter { !(axBoolAttr(windows[$0], kAXMinimizedAttribute) ?? false) }
        if !nonMin.isEmpty {
            selectedWindowIndices = Array(nonMin.prefix(3))
        } else {
            selectedWindowIndices = [0]
        }
    }

    var elements: [[String: Any]] = []
    var refCounter = 0
    var visitedCount = 0
    var truncated = false
    var truncationReason: String? = nil

    func currentLimitReason() -> String? {
        if elements.count >= maxElements { return "maxElements" }
        if visitedCount >= maxVisitedNodes { return "maxVisitedNodes" }
        if (DispatchTime.now().uptimeNanoseconds - startNs) >= budgetNs { return "budgetMs" }
        return nil
    }

    func markTruncated(_ reason: String) {
        truncated = true
        if truncationReason == nil { truncationReason = reason }
    }

    func traverse(_ el: AXUIElement, path: [Int], depth: Int) {
        if let reason = currentLimitReason() {
            markTruncated(reason)
            return
        }
        if depth > maxDepth { return }
        visitedCount += 1

        let role: String
        let subrole: String?
        let title: String?
        let desc: String?
        let rawVal: String?
        let placeholder: String?
        let identifier: String?
        let enabled: Bool
        let focused: Bool
        let frame: [String: Double]?

        if let batch = axCopyMultiAttrs(el, snapshotBatchAttrs) {
            role = extractString(batch[kAXRoleAttribute]) ?? "AXUnknown"
            subrole = extractString(batch[kAXSubroleAttribute])
            title = extractString(batch[kAXTitleAttribute])
            desc = extractString(batch[kAXDescriptionAttribute])
            rawVal = extractString(batch[kAXValueAttribute])
            placeholder = extractString(batch[kAXPlaceholderValueAttribute])
            identifier = extractString(batch[kAXIdentifierAttribute])
            enabled = extractBool(batch[kAXEnabledAttribute]) ?? true
            focused = extractBool(batch[kAXFocusedAttribute]) ?? false
            frame = extractFrame(batch[kAXPositionAttribute], batch[kAXSizeAttribute])
        } else {
            role = axStringAttr(el, kAXRoleAttribute) ?? "AXUnknown"
            subrole = axStringAttr(el, kAXSubroleAttribute)
            title = axStringAttr(el, kAXTitleAttribute)
            desc = axStringAttr(el, kAXDescriptionAttribute)
            rawVal = axStringAttr(el, kAXValueAttribute)
            placeholder = axStringAttr(el, kAXPlaceholderValueAttribute)
            identifier = axStringAttr(el, kAXIdentifierAttribute)
            enabled = axBoolAttr(el, kAXEnabledAttribute) ?? true
            focused = axBoolAttr(el, kAXFocusedAttribute) ?? false
            frame = axFrame(el)
        }

        let value = rawVal.map { $0.count > 240 ? String($0.prefix(240)) + "…" : $0 }
        let hasSize: Bool = {
            guard let f = frame else { return true }
            return (f["width"] ?? 0) > 0 && (f["height"] ?? 0) > 0
        }()

        let roleMatchesFilter = roleFilters.isEmpty || roleFilters.contains(role.lowercased())
        let needActions = roleMatchesFilter && (hasSize || role == "AXWindow" || role == "AXSheet" || role == "AXMenuItem")
        let actions = needActions ? axActions(el) : []

        let hasText = (title != nil) || (desc != nil) || (value != nil) || (placeholder != nil)
        let hasAction = !actions.filter { actionableActions.contains($0) }.isEmpty
        let isInteractiveRole = interactiveRoles.contains(role)
        let isInteractive = hasAction || isInteractiveRole || focused

        var shouldInclude: Bool = {
            if !roleMatchesFilter { return false }
            if !hasSize && role != "AXWindow" && role != "AXSheet" && role != "AXMenuItem" { return false }
            if interactiveOnly {
                return (hasAction || (isInteractiveRole && (hasText || role == "AXTextField" || role == "AXTextArea" || role == "AXSearchField" || role == "AXCheckBox" || role == "AXPopUpButton")))
            }
            return role == "AXWindow" || role == "AXSheet" || hasAction || hasText || isInteractiveRole || focused
        }()

        if shouldInclude && !filterNeedle.isEmpty {
            let hay = [title, desc, value, placeholder, identifier].compactMap { $0 }.joined(separator: " ").lowercased()
            if !hay.contains(filterNeedle) {
                shouldInclude = false
            }
        }

        if shouldInclude {
            refCounter += 1
            var node: [String: Any] = [
                "ref": "@e\(refCounter)",
                "path": path,
                "role": role,
                "depth": depth,
                "enabled": enabled,
                "focused": focused,
                "interactive": isInteractive
            ]
            if let subrole = subrole { node["subrole"] = subrole }
            if let title = title { node["title"] = title }
            if let desc = desc { node["description"] = desc }
            if let value = value { node["value"] = value }
            if let placeholder = placeholder { node["placeholder"] = placeholder }
            if let identifier = identifier { node["identifier"] = identifier }
            if let frame = frame { node["frame"] = frame }
            if !actions.isEmpty { node["actions"] = actions }
            elements.append(node)
        }

        if depth >= maxDepth { return }

        let preChildReason = currentLimitReason()
        let children = axChildren(el)
        if let reason = preChildReason {
            if !children.isEmpty { markTruncated(reason) }
            return
        }
        for (i, child) in children.enumerated() {
            if let reason = currentLimitReason() {
                markTruncated(reason)
                break
            }
            traverse(child, path: path + [i], depth: depth + 1)
        }
        // Also traverse attached kAXSheetsAttribute sheets not exposed via axChildren(win)
        if role == "AXWindow" {
            let attrSheets = (axCopyAttr(el, "AXSheets") as? [AXUIElement]) ?? []
            for (sIdx, sheet) in attrSheets.enumerated() {
                if children.contains(where: { CFEqual($0, sheet) }) { continue }
                if let reason = currentLimitReason() {
                    markTruncated(reason)
                    break
                }
                traverse(sheet, path: path + [-1, sIdx], depth: depth + 1)
            }
        }
    }

    let isolatedSheet = !selectedSheetRoots.isEmpty
    if isolatedSheet {
        selectedWindowIndices = Array(Set(selectedSheetRoots.map { $0.windowIndex })).sorted()
    }
    func runTraversal() {
        if isolatedSheet {
            for sr in selectedSheetRoots {
                traverse(sr.element, path: sr.path, depth: 0)
            }
        } else {
            for idx in selectedWindowIndices {
                if idx >= 0 && idx < windows.count {
                    traverse(windows[idx], path: [idx], depth: 0)
                }
            }
        }
    }
    runTraversal()

    if !enhancedFallbackTried &&
       !isolatedSheet &&
       !selectedWindowIndices.isEmpty &&
       !truncated &&
       elements.count <= selectedWindowIndices.count &&
       visitedCount <= selectedWindowIndices.count * 2 &&
       (DispatchTime.now().uptimeNanoseconds - startNs) < (budgetNs / 2) {
        enhancedFallbackTried = true
        if enableElectronAccessibility(appEl, pid: pid, allowEnhancedFallback: true) {
            usleep(40_000)
            elements.removeAll()
            refCounter = 0
            visitedCount = 0
            truncated = false
            truncationReason = nil
            runTraversal()
        }
    }

    // Also inspect focused UI element for convenience
    var focusedInfo: [String: Any]? = nil
    if let focusedRef = axCopyAttr(appEl, kAXFocusedUIElementAttribute) {
        let focusedEl = focusedRef as! AXUIElement
        focusedInfo = [
            "role": axStringAttr(focusedEl, kAXRoleAttribute) ?? "",
            "title": axStringAttr(focusedEl, kAXTitleAttribute) ?? "",
            "description": axStringAttr(focusedEl, kAXDescriptionAttribute) ?? "",
            "value": (axStringAttr(focusedEl, kAXValueAttribute) ?? "").prefix(200).description,
            "frame": jsonOrNull(axFrame(focusedEl))
        ]
    }

    let elapsedMs = Int((DispatchTime.now().uptimeNanoseconds - startNs) / 1_000_000)
    let running = NSRunningApplication(processIdentifier: pid)
    var outPayload: [String: Any] = [
        "ok": true,
        "pid": pidInt,
        "appName": running?.localizedName ?? "",
        "bundleId": running?.bundleIdentifier ?? "",
        "active": running?.isActive ?? false,
        "windows": windowSummaries,
        "selectedWindowIndices": selectedWindowIndices,
        "isolatedSheet": isolatedSheet,
        "focusedElement": jsonOrNull(focusedInfo),
        "truncated": truncated,
        "visitedCount": visitedCount,
        "elapsedMs": elapsedMs,
        "elementCount": elements.count,
        "elements": elements
    ]
    if let reason = truncationReason {
        outPayload["truncationReason"] = reason
    }
    emitJSON(outPayload)
}

func cmdAxAction(_ req: [String: Any]) {
    guard AXIsProcessTrusted() else {
        emitError("Accessibility permission not granted.", code: "ERR_NO_AX_PERMISSION")
    }
    guard let pidInt = req["pid"] as? Int,
          let path = req["path"] as? [Int],
          let action = req["action"] as? String else {
        emitError("Missing pid, path, or action", code: "ERR_INVALID_ARGS")
    }
    let pid = pid_t(pidInt)
    guard let el = resolveElementByPath(pid: pid, path: path) else {
        emitError("Element no longer exists at AX path \(path). Run app.snapshot() again.", code: "ERR_STALE_ELEMENT")
    }

    let frame = axFrame(el)
    let actions = axActions(el)
    let guardFg = (req["guardForeground"] as? Bool) ?? true
    let isMutating = (action != "inspect")
    let prevFrontPid: pid_t? = (isMutating && guardFg) ? NSWorkspace.shared.frontmostApplication?.processIdentifier : nil

    switch action {
    case "press":
        let preferred = ["AXPress", "AXConfirm", "AXPick", "AXOpen"]
        let chosen = preferred.first { actions.contains($0) } ?? "AXPress"
        let err = AXUIElementPerformAction(el, chosen as CFString)
        if err == .success {
            emitGuardedResult(
                ["ok": true, "method": "ax", "performed": chosen, "frame": jsonOrNull(frame)],
                prevPid: prevFrontPid, targetPid: pid, settleUs: 25_000
            )
        } else {
            emitJSON([
                "ok": false,
                "needsCoordinateFallback": true,
                "axError": Int(err.rawValue),
                "availableActions": actions,
                "frame": jsonOrNull(frame),
                "error": "AX action \(chosen) failed with code \(err.rawValue)"
            ])
        }
    case "setValue":
        let strVal = (req["value"] as? String) ?? ""
        let err = AXUIElementSetAttributeValue(el, kAXValueAttribute as CFString, strVal as CFTypeRef)
        if err == .success {
            emitGuardedResult(
                ["ok": true, "method": "ax", "performed": "setValue", "frame": jsonOrNull(frame)],
                prevPid: prevFrontPid, targetPid: pid, settleUs: 15_000
            )
        } else {
            emitJSON([
                "ok": false,
                "needsCoordinateFallback": true,
                "axError": Int(err.rawValue),
                "frame": jsonOrNull(frame),
                "error": "AX setValue failed with code \(err.rawValue)"
            ])
        }
    case "focus":
        let preserveFg = (req["preserveForeground"] as? Bool) ?? false
        let prevPid = preserveFg ? NSWorkspace.shared.frontmostApplication?.processIdentifier : nil
        let err = AXUIElementSetAttributeValue(el, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        if preserveFg {
            emitGuardedResult([
                "ok": err == .success,
                "axError": Int(err.rawValue),
                "frame": jsonOrNull(frame)
            ], prevPid: prevPid, targetPid: pid, settleUs: 15_000)
        }
        emitJSON([
            "ok": err == .success,
            "axError": Int(err.rawValue),
            "frame": jsonOrNull(frame)
        ])
    case "showMenu":
        let err = AXUIElementPerformAction(el, kAXShowMenuAction as CFString)
        if err == .success {
            emitGuardedResult(
                ["ok": true, "axError": Int(err.rawValue), "frame": jsonOrNull(frame)],
                prevPid: prevFrontPid, targetPid: pid, settleUs: 25_000
            )
        }
        emitJSON(["ok": false, "axError": Int(err.rawValue), "frame": jsonOrNull(frame)])
    case "scrollToVisible":
        let err = AXUIElementPerformAction(el, "AXScrollToVisible" as CFString)
        if err == .success {
            emitGuardedResult(
                ["ok": true, "axError": Int(err.rawValue), "frame": jsonOrNull(frame)],
                prevPid: prevFrontPid, targetPid: pid, settleUs: 15_000
            )
        }
        emitJSON(["ok": false, "axError": Int(err.rawValue), "frame": jsonOrNull(frame)])
    case "inspect":
        emitJSON([
            "ok": true,
            "role": axStringAttr(el, kAXRoleAttribute) ?? "",
            "title": axStringAttr(el, kAXTitleAttribute) ?? "",
            "description": axStringAttr(el, kAXDescriptionAttribute) ?? "",
            "value": axStringAttr(el, kAXValueAttribute) ?? "",
            "enabled": axBoolAttr(el, kAXEnabledAttribute) ?? true,
            "focused": axBoolAttr(el, kAXFocusedAttribute) ?? false,
            "actions": actions,
            "frame": jsonOrNull(frame)
        ])
    default:
        let err = AXUIElementPerformAction(el, action as CFString)
        if err == .success {
            emitGuardedResult(
                ["ok": true, "axError": Int(err.rawValue), "frame": jsonOrNull(frame)],
                prevPid: prevFrontPid, targetPid: pid, settleUs: 20_000
            )
        }
        emitJSON(["ok": false, "axError": Int(err.rawValue), "frame": jsonOrNull(frame)])
    }
}

func cmdMenu(_ req: [String: Any]) {
    guard AXIsProcessTrusted() else {
        emitError("Accessibility permission not granted.", code: "ERR_NO_AX_PERMISSION")
    }
    guard let pidInt = req["pid"] as? Int else {
        emitError("Missing pid", code: "ERR_INVALID_ARGS")
    }
    let appEl = AXUIElementCreateApplication(pid_t(pidInt))
    guard let menuBarRef = axCopyAttr(appEl, kAXMenuBarAttribute) else {
        emitError("App does not expose an AXMenuBar.", code: "ERR_NO_MENUBAR")
    }
    let menuBar = menuBarRef as! AXUIElement

    func listMenuItems(_ container: AXUIElement, depth: Int) -> [[String: Any]] {
        if depth > 3 { return [] }
        var out: [[String: Any]] = []
        let items = axChildren(container)
        for item in items {
            let title = axStringAttr(item, kAXTitleAttribute) ?? ""
            if title.isEmpty { continue }
            let enabled = axBoolAttr(item, kAXEnabledAttribute) ?? true
            var entry: [String: Any] = ["title": title, "enabled": enabled]
            let subChildren = axChildren(item)
            if let submenu = subChildren.first {
                let sub = listMenuItems(submenu, depth: depth + 1)
                if !sub.isEmpty { entry["children"] = sub }
            }
            out.append(entry)
        }
        return out
    }

    if (req["list"] as? Bool) == true {
        emitJSON(["ok": true, "menus": listMenuItems(menuBar, depth: 0)])
    }

    guard let path = req["path"] as? [String], !path.isEmpty else {
        emitError("Provide either list: true or non-empty path: [String]", code: "ERR_INVALID_ARGS")
    }

    var currentContainer = menuBar
    var targetItem: AXUIElement? = nil
    for (idx, step) in path.enumerated() {
        let items = axChildren(currentContainer)
        guard let found = items.first(where: { (axStringAttr($0, kAXTitleAttribute) ?? "").localizedCaseInsensitiveCompare(step) == .orderedSame }) ??
                          items.first(where: { (axStringAttr($0, kAXTitleAttribute) ?? "").localizedCaseInsensitiveContains(step) }) else {
            let available = items.compactMap { axStringAttr($0, kAXTitleAttribute) }
            emitError("Menu item '\(step)' not found at level \(idx).", code: "ERR_MENU_NOT_FOUND", details: ["available": available])
        }
        if idx == path.count - 1 {
            targetItem = found
        } else {
            let subs = axChildren(found)
            guard let nextMenu = subs.first else {
                emitError("Menu '\(step)' has no submenu.", code: "ERR_NO_SUBMENU")
            }
            currentContainer = nextMenu
        }
    }

    guard let finalItem = targetItem else {
        emitError("Failed to resolve menu target.", code: "ERR_MENU_NOT_FOUND")
    }
    let guardFg = (req["guardForeground"] as? Bool) ?? true
    let prevFrontPid: pid_t? = guardFg ? NSWorkspace.shared.frontmostApplication?.processIdentifier : nil
    let err = AXUIElementPerformAction(finalItem, kAXPressAction as CFString)
    if err == .success {
        emitGuardedResult([
            "ok": true,
            "path": path,
            "axError": Int(err.rawValue)
        ], prevPid: prevFrontPid, targetPid: pid_t(pidInt), settleUs: 30_000, extraSettleUs: 70_000)
    }
    emitJSON([
        "ok": false,
        "path": path,
        "axError": Int(err.rawValue)
    ])
}

func cmdWindowOp(_ req: [String: Any]) {
    guard let op = req["op"] as? String else {
        emitError("Missing op", code: "ERR_INVALID_ARGS")
    }
    if op == "captureContext" {
        let front = NSWorkspace.shared.frontmostApplication
        let mouseLoc = CGEvent(source: nil)?.location ?? .zero
        emitJSON([
            "ok": true,
            "op": op,
            "frontmostPid": Int(front?.processIdentifier ?? 0),
            "frontmostApp": front?.localizedName ?? "",
            "mouse": ["x": Double(mouseLoc.x), "y": Double(mouseLoc.y)]
        ])
    }
    if op == "restoreContext" {
        let restoreCursor = (req["restoreCursor"] as? Bool) ?? false
        let restoreFocus = (req["restoreFocus"] as? Bool) ?? false
        var cursorRestored = false
        var focusRestored = false
        if restoreCursor, let x = req["x"] as? Double, let y = req["y"] as? Double, x.isFinite, y.isFinite {
            _ = CGAssociateMouseAndMouseCursorPosition(0)
            defer { _ = CGAssociateMouseAndMouseCursorPosition(1) }
            let err = CGWarpMouseCursorPosition(CGPoint(x: x, y: y))
            cursorRestored = (err == .success)
        }
        if restoreFocus, let targetPid = req["pid"] as? Int, targetPid > 0 {
            let curPid = Int(NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0)
            if curPid != targetPid, let app = NSRunningApplication(processIdentifier: pid_t(targetPid)) {
                focusRestored = app.activate(options: [])
            } else if curPid == targetPid {
                focusRestored = true
            }
        }
        emitJSON([
            "ok": true,
            "op": op,
            "cursorRestored": cursorRestored,
            "focusRestored": focusRestored
        ])
    }

    guard AXIsProcessTrusted() else {
        emitError("Accessibility permission not granted.", code: "ERR_NO_AX_PERMISSION")
    }
    guard let pidInt = req["pid"] as? Int else {
        emitError("Missing pid or op", code: "ERR_INVALID_ARGS")
    }
    let pid = pid_t(pidInt)
    let appEl = AXUIElementCreateApplication(pid)
    enableElectronAccessibility(appEl, pid: pid, allowEnhancedFallback: false)
    var windows = (axCopyAttr(appEl, kAXWindowsAttribute) as? [AXUIElement]) ?? []
    if windows.isEmpty && enableElectronAccessibility(appEl, pid: pid, allowEnhancedFallback: true) {
        usleep(30_000)
        windows = (axCopyAttr(appEl, kAXWindowsAttribute) as? [AXUIElement]) ?? []
    }
    let winIdx = (req["windowIndex"] as? Int) ?? 0
    let hasExplicitIdx = req["windowIndex"] is Int
    let targetTitle = req["windowTitle"] as? String
    let targetWindowId = req["windowId"] as? Int

    let win: AXUIElement? = {
        if let t = targetTitle, !t.isEmpty {
            return windows.first { (axStringAttr($0, kAXTitleAttribute) ?? "").localizedCaseInsensitiveContains(t) }
        }
        if let wid = targetWindowId {
            let rawWindows = (CGWindowListCopyWindowInfo([.optionIncludingWindow], CGWindowID(wid)) as? [[String: Any]]) ?? []
            if let raw = rawWindows.first {
                if let bd = raw[kCGWindowBounds as String] as? [String: Any] {
                    let tx = (bd["X"] as? Double) ?? 0
                    let ty = (bd["Y"] as? Double) ?? 0
                    let tw = (bd["Width"] as? Double) ?? 0
                    let th = (bd["Height"] as? Double) ?? 0
                    if let matched = windows.first(where: {
                        guard let f = axFrame($0) else { return false }
                        return abs((f["x"] ?? 0) - tx) < 25 &&
                               abs((f["y"] ?? 0) - ty) < 25 &&
                               abs((f["width"] ?? 0) - tw) < 35 &&
                               abs((f["height"] ?? 0) - th) < 35
                    }) {
                        return matched
                    }
                }
                if let name = raw[kCGWindowName as String] as? String, !name.isEmpty {
                    if let matched = windows.first(where: { (axStringAttr($0, kAXTitleAttribute) ?? "").localizedCaseInsensitiveCompare(name) == .orderedSame }) {
                        return matched
                    }
                }
            }
        }
        if hasExplicitIdx && winIdx >= 0 && winIdx < windows.count { return windows[winIdx] }
        if winIdx >= 0 && winIdx < windows.count { return windows[winIdx] }
        return windows.first
    }()

    switch op {
    case "focus":
        if let running = NSRunningApplication(processIdentifier: pid) {
            running.unhide()
            running.activate(options: [])
        }
        if let w = win {
            _ = AXUIElementSetAttributeValue(w, kAXMinimizedAttribute as CFString, kCFBooleanFalse)
            _ = AXUIElementPerformAction(w, kAXRaiseAction as CFString)
            _ = AXUIElementSetAttributeValue(w, kAXMainAttribute as CFString, kCFBooleanTrue)
        }
        emitJSON([
            "ok": true,
            "op": op,
            "title": win.flatMap { axStringAttr($0, kAXTitleAttribute) } ?? "",
            "frame": jsonOrNull(win.flatMap { axFrame($0) })
        ])
    case "select":
        guard let w = win else { emitError("Window not found", code: "ERR_NOT_FOUND") }
        let guardFg = (req["guardForeground"] as? Bool) ?? true
        let prevFrontPid: pid_t? = guardFg ? NSWorkspace.shared.frontmostApplication?.processIdentifier : nil
        if axBoolAttr(w, kAXMinimizedAttribute) == true {
            _ = AXUIElementSetAttributeValue(w, kAXMinimizedAttribute as CFString, kCFBooleanFalse)
        }
        let alreadyMain = (axBoolAttr(w, kAXMainAttribute) == true)
        let mainErr = AXUIElementSetAttributeValue(w, kAXMainAttribute as CFString, kCFBooleanTrue)
        let focusedErr = AXUIElementSetAttributeValue(appEl, kAXFocusedWindowAttribute as CFString, w)
        let nowMain = (axBoolAttr(w, kAXMainAttribute) == true)
        let ok = (mainErr == .success || focusedErr == .success || alreadyMain || nowMain || windows.count == 1)
        let title = axStringAttr(w, kAXTitleAttribute) ?? ""
        emitGuardedResult([
            "ok": ok,
            "op": op,
            "title": title,
            "mainError": Int(mainErr.rawValue),
            "focusedError": Int(focusedErr.rawValue),
            "frame": jsonOrNull(axFrame(w))
        ], prevPid: prevFrontPid, targetPid: pid, settleUs: 25_000)
    case "move":
        guard let w = win, let x = req["x"] as? Double, let y = req["y"] as? Double else {
            emitError("Missing window or x/y", code: "ERR_INVALID_ARGS")
        }
        var pt = CGPoint(x: x, y: y)
        if let val = AXValueCreate(.cgPoint, &pt) {
            let err = AXUIElementSetAttributeValue(w, kAXPositionAttribute as CFString, val)
            emitJSON(["ok": err == .success, "frame": jsonOrNull(axFrame(w))])
        }
        emitError("Failed to create AXValue", code: "ERR_AX")
    case "resize":
        guard let w = win, let width = req["width"] as? Double, let height = req["height"] as? Double else {
            emitError("Missing window or width/height", code: "ERR_INVALID_ARGS")
        }
        var sz = CGSize(width: width, height: height)
        if let val = AXValueCreate(.cgSize, &sz) {
            let err = AXUIElementSetAttributeValue(w, kAXSizeAttribute as CFString, val)
            emitJSON(["ok": err == .success, "frame": jsonOrNull(axFrame(w))])
        }
        emitError("Failed to create AXValue", code: "ERR_AX")
    case "minimize":
        guard let w = win else { emitError("Window not found", code: "ERR_NOT_FOUND") }
        let err = AXUIElementSetAttributeValue(w, kAXMinimizedAttribute as CFString, kCFBooleanTrue)
        emitJSON(["ok": err == .success])
    case "unminimize":
        guard let w = win else { emitError("Window not found", code: "ERR_NOT_FOUND") }
        let err = AXUIElementSetAttributeValue(w, kAXMinimizedAttribute as CFString, kCFBooleanFalse)
        emitJSON(["ok": err == .success])
    case "close":
        guard let w = win, let btnRef = axCopyAttr(w, kAXCloseButtonAttribute) else {
            emitError("Close button not found", code: "ERR_NOT_FOUND")
        }
        let err = AXUIElementPerformAction(btnRef as! AXUIElement, kAXPressAction as CFString)
        emitJSON(["ok": err == .success])
    case "fullscreen":
        guard let w = win else { emitError("Window not found", code: "ERR_NOT_FOUND") }
        let current = axBoolAttr(w, "AXFullScreen") ?? false
        let target = (req["value"] as? Bool) ?? !current
        let err = AXUIElementSetAttributeValue(w, "AXFullScreen" as CFString, target ? kCFBooleanTrue : kCFBooleanFalse)
        emitJSON(["ok": err == .success, "fullscreen": target])
    default:
        emitError("Unknown window op: \(op)", code: "ERR_INVALID_ARGS")
    }
}

// MARK: - CGEvent Input

func modifierFlags(from list: [String]) -> CGEventFlags {
    var flags: CGEventFlags = []
    for raw in list {
        switch raw.lowercased() {
        case "cmd", "command", "meta", "super": flags.insert(.maskCommand)
        case "shift": flags.insert(.maskShift)
        case "alt", "opt", "option": flags.insert(.maskAlternate)
        case "ctrl", "control": flags.insert(.maskControl)
        case "fn": flags.insert(.maskSecondaryFn)
        default: break
        }
    }
    return flags
}

let keyCodeMap: [String: CGKeyCode] = [
    "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9,
    "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17,
    "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26,
    "-": 27, "8": 28, "0": 29, "]": 30, "o": 31, "u": 32, "[": 33, "i": 34, "p": 35,
    "return": 36, "enter": 36,
    "l": 37, "j": 38, "'": 39, "k": 40, ";": 41, "\\": 42, ",": 43, "/": 44, "n": 45, "m": 46, ".": 47,
    "tab": 48, "space": 49, "`": 50, "backspace": 51, "delete": 51,
    "escape": 53, "esc": 53,
    "f17": 64, "f18": 79, "f19": 80, "f20": 90,
    "f5": 96, "f6": 97, "f7": 98, "f3": 99, "f8": 100, "f9": 101,
    "f11": 103, "f13": 105, "f16": 106, "f14": 107, "f10": 109, "f12": 111, "f15": 113,
    "help": 114, "home": 115, "pageup": 116, "forwarddelete": 117, "f4": 118, "end": 119,
    "f2": 120, "pagedown": 121, "f1": 122,
    "left": 123, "arrowleft": 123,
    "right": 124, "arrowright": 124,
    "down": 125, "arrowdown": 125,
    "up": 126, "arrowup": 126
]

private var mouseEventSeq: Int64 = Int64(getpid() & 0x7FFF) << 16

func nextMouseEventNumber() -> Int64 {
    mouseEventSeq &+= 1
    return mouseEventSeq
}

// MARK: - Experimental SkyLight Background Input Bridge (Focus-Without-Raise + SLEventPostToPid)

final class SkyLightBridge {
    static let shared = SkyLightBridge()

    typealias PostToPidFn = @convention(c) (pid_t, UnsafeMutableRawPointer) -> Void
    typealias SetWindowLocFn = @convention(c) (UnsafeMutableRawPointer, CGPoint) -> Void
    typealias SetIntFieldFn = @convention(c) (UnsafeMutableRawPointer, UInt32, Int64) -> Void
    typealias MainConnIdFn = @convention(c) () -> UInt32
    typealias GetWindowOwnerFn = @convention(c) (UInt32, UInt32, UnsafeMutablePointer<UInt32>) -> Int32
    typealias GetConnPsnFn = @convention(c) (UInt32, UnsafeMutableRawPointer) -> Int32
    typealias PostEventRecordFn = @convention(c) (UnsafeRawPointer, UnsafeRawPointer) -> Int32
    typealias AxGetWindowFn = @convention(c) (AXUIElement, UnsafeMutablePointer<CGWindowID>) -> AXError

    private let postToPidSym: PostToPidFn?
    private let setWindowLocSym: SetWindowLocFn?
    private let setIntFieldSym: SetIntFieldFn?
    private let mainConnIdSym: MainConnIdFn?
    private let getWindowOwnerSym: GetWindowOwnerFn?
    private let getConnPsnSym: GetConnPsnFn?
    private let postEventRecordSym: PostEventRecordFn?
    private let axGetWindowSym: AxGetWindowFn?

    private let activeStateLock = NSLock()
    private var activeCleanupEntry: (pid: pid_t, wid: UInt32, psn: [UInt8])? = nil

    let isEnabled: Bool
    var isAvailable: Bool {
        return isEnabled && postToPidSym != nil && setWindowLocSym != nil && setIntFieldSym != nil
    }
    var canFocusWithoutRaise: Bool {
        return isEnabled && mainConnIdSym != nil && getWindowOwnerSym != nil && getConnPsnSym != nil && postEventRecordSym != nil
    }

    private init() {
        let env = (ProcessInfo.processInfo.environment["CUA_REPL_SKYLIGHT_BG"] ?? ProcessInfo.processInfo.environment["AGY_CUA_SKYLIGHT_BG"])?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self.isEnabled = (env != "0" && env != "false" && env != "off")

        let slPath = "/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight"
        _ = dlopen(slPath, RTLD_LAZY | RTLD_GLOBAL)
        let rtldDefault = UnsafeMutableRawPointer(bitPattern: -2)

        func load<T>(_ names: [String], as type: T.Type) -> T? {
            for name in names {
                if let sym = dlsym(rtldDefault, name) {
                    return unsafeBitCast(sym, to: T.self)
                }
            }
            return nil
        }

        self.postToPidSym = load(["SLEventPostToPid"], as: PostToPidFn.self)
        self.setWindowLocSym = load(["CGEventSetWindowLocation"], as: SetWindowLocFn.self)
        self.setIntFieldSym = load(["SLEventSetIntegerValueField"], as: SetIntFieldFn.self)
        self.mainConnIdSym = load(["SLSMainConnectionID", "CGSMainConnectionID"], as: MainConnIdFn.self)
        self.getWindowOwnerSym = load(["SLSGetWindowOwner", "CGSGetWindowOwner"], as: GetWindowOwnerFn.self)
        self.getConnPsnSym = load(["SLSGetConnectionPSN"], as: GetConnPsnFn.self)
        self.postEventRecordSym = load(["SLPSPostEventRecordTo"], as: PostEventRecordFn.self)
        self.axGetWindowSym = load(["_AXUIElementGetWindow"], as: AxGetWindowFn.self)
    }

    func focusedWindowId(pid: pid_t) -> UInt32? {
        guard let getWin = axGetWindowSym else { return nil }
        let appEl = AXUIElementCreateApplication(pid)
        var ref: CFTypeRef?
        guard AXUIElementCopyAttributeValue(appEl, kAXFocusedWindowAttribute as CFString, &ref) == .success,
              let winRef = ref, CFGetTypeID(winRef) == AXUIElementGetTypeID() else {
            return nil
        }
        var wid: CGWindowID = 0
        guard getWin(winRef as! AXUIElement, &wid) == .success, wid > 0 else { return nil }
        return wid
    }

    private func collectWindows(pid: pid_t, option: CGWindowListOption) -> [(wid: UInt32, bounds: CGRect, onScreen: Bool, layer: Int)] {
        guard let list = CGWindowListCopyWindowInfo(option, kCGNullWindowID) as? [[String: Any]] else {
            return []
        }
        var out: [(wid: UInt32, bounds: CGRect, onScreen: Bool, layer: Int)] = []
        for info in list {
            guard let ownerPid = info[kCGWindowOwnerPID as String] as? Int, pid_t(ownerPid) == pid else { continue }
            guard let widInt = info[kCGWindowNumber as String] as? Int, widInt > 0 else { continue }
            guard let bDict = info[kCGWindowBounds as String] as? [String: Any],
                  let bx = bDict["X"] as? Double, let by = bDict["Y"] as? Double,
                  let bw = bDict["Width"] as? Double, let bh = bDict["Height"] as? Double,
                  bw > 10 && bh > 10 else { continue }
            let layer = (info[kCGWindowLayer as String] as? Int) ?? 0
            let onScreen = (info[kCGWindowIsOnscreen as String] as? Bool) ?? false
            out.append((UInt32(widInt), CGRect(x: bx, y: by, width: bw, height: bh), onScreen, layer))
        }
        return out
    }

    /// Resolves the target window strictly without silently falling back to an unrelated window.
    /// - Explicit `requestedWindowId` must belong to `pid` and (when `screenPoint` is set) contain `screenPoint`.
    /// - Soft `windowIdHint` (e.g., `_lastWindowId`) is used if it matches `pid` and contains `screenPoint`, otherwise falls through to front-to-back hit-test.
    /// - For keyboard ops (`screenPoint == nil`), never guesses an arbitrary window; uses explicit ID, hint, or AX focused window.
    func resolveTargetWindow(
        pid: pid_t,
        requestedWindowId: Int?,
        windowIdHint: Int?,
        screenPoint: CGPoint?
    ) -> (wid: UInt32, bounds: CGRect)? {
        let front = collectWindows(pid: pid, option: [.optionOnScreenOnly, .excludeDesktopElements])
        let all = collectWindows(pid: pid, option: [.optionAll, .excludeDesktopElements])
        let menuLayer = Int(CGWindowLevelForKey(.popUpMenuWindow))

        // 1. Open popup/context menu at point always takes precedence over underlying windows
        if let pt = screenPoint,
           let menu = front.first(where: { $0.layer == menuLayer && $0.bounds.contains(pt) }) {
            return (menu.wid, menu.bounds)
        }

        // 2. Explicit requestedWindowId (strict: must belong to pid and contain point if point given)
        if let req = requestedWindowId, req > 0 {
            guard let w = all.first(where: { Int($0.wid) == req }) else { return nil }
            if let pt = screenPoint, !w.bounds.contains(pt) { return nil }
            return (w.wid, w.bounds)
        }

        // 3. Soft windowIdHint (e.g., _lastWindowId): use if valid & contains point
        if let hint = windowIdHint, hint > 0,
           let w = all.first(where: { Int($0.wid) == hint }) {
            if let pt = screenPoint {
                if w.bounds.contains(pt) { return (w.wid, w.bounds) }
            } else {
                return (w.wid, w.bounds)
            }
        }

        // 4. Coordinate hit-test in documented front-to-back on-screen order
        if let pt = screenPoint {
            return front.first(where: { $0.bounds.contains(pt) }).map { ($0.wid, $0.bounds) }
        }

        // 5. Keyboard ops without explicit windowId: query AX focused window only (never guess an arbitrary doc window)
        if let focWid = focusedWindowId(pid: pid),
           let w = all.first(where: { $0.wid == focWid }) {
            return (w.wid, w.bounds)
        }
        return nil
    }

    func isChromiumLike(pid: pid_t) -> Bool {
        guard let app = NSRunningApplication(processIdentifier: pid) else { return false }
        let bid = (app.bundleIdentifier ?? "").lowercased()
        let markers = ["chrome", "chromium", "electron", "slack", "discord", "vscode", "cursor", "notion", "brave", "edgemac", "arc", "antigravity", "figma", "linear", "obsidian"]
        if markers.contains(where: { bid.contains($0) }) { return true }
        if let fwUrl = app.bundleURL?.appendingPathComponent("Contents/Frameworks") {
            let fm = FileManager.default
            if fm.fileExists(atPath: fwUrl.appendingPathComponent("Electron Framework.framework").path) ||
               fm.fileExists(atPath: fwUrl.appendingPathComponent("Google Chrome Framework.framework").path) {
                return true
            }
        }
        return false
    }

    private func psnForWindow(_ wid: UInt32) -> [UInt8]? {
        guard let mainConnId = mainConnIdSym,
              let getOwner = getWindowOwnerSym,
              let getPsn = getConnPsnSym else { return nil }
        let cid = mainConnId()
        var ownerConn: UInt32 = 0
        guard getOwner(cid, wid, &ownerConn) == 0, ownerConn != 0 else { return nil }
        var psn = [UInt8](repeating: 0, count: 8)
        let ok = psn.withUnsafeMutableBytes { buf -> Bool in
            guard let base = buf.baseAddress else { return false }
            return getPsn(ownerConn, base) == 0
        }
        return ok ? psn : nil
    }

    private func makeEventRecord(wid: UInt32, kind: UInt8) -> [UInt8] {
        var rec = [UInt8](repeating: 0, count: 0xF8)
        rec[0x04] = 0xF8
        rec[0x08] = kind
        var le = wid.littleEndian
        withUnsafeBytes(of: &le) { src in
            for i in 0..<4 { rec[0x3C + i] = src[i] }
        }
        return rec
    }

    private func appActivationRecord(wid: UInt32, activated: Bool) -> [UInt8] {
        var rec = makeEventRecord(wid: wid, kind: 0x0D)
        rec[0x8A] = activated ? 0x01 : 0x02
        return rec
    }

    private func makeKeyWindowRecords(wid: UInt32) -> [[UInt8]] {
        return ([0x01, 0x02] as [UInt8]).map { kind in
            var rec = makeEventRecord(wid: wid, kind: kind)
            rec[0x3A] = 0x10
            for i in 0x20..<0x30 { rec[i] = 0xFF }
            return rec
        }
    }

    private func postRecord(psn: [UInt8], record: [UInt8]) -> Bool {
        guard let postFn = postEventRecordSym else { return false }
        return psn.withUnsafeBytes { pBuf in
            record.withUnsafeBytes { rBuf in
                guard let pBase = pBuf.baseAddress, let rBase = rBuf.baseAddress else { return false }
                return postFn(pBase, rBase) == 0
            }
        }
    }

    func cleanupOnTermination() {
        activeStateLock.lock()
        let entry = activeCleanupEntry
        activeCleanupEntry = nil
        activeStateLock.unlock()
        if let e = entry {
            if NSWorkspace.shared.frontmostApplication?.processIdentifier != e.pid {
                _ = postRecord(psn: e.psn, record: appActivationRecord(wid: e.wid, activated: false))
            }
        }
    }

    /// Temporarily makes `pid`/`wid` believe it is AppKit-active and key without raising its window,
    /// switching Spaces, or sending defocus to the user's current foreground app.
    func withBackgroundActivation<T>(pid: pid_t, wid: UInt32?, makeKey: Bool, keepActive: Bool = false, body: () -> T) -> T {
        RunLoop.current.run(until: Date().addingTimeInterval(0.005))
        let alreadyFront = (NSWorkspace.shared.frontmostApplication?.processIdentifier == pid)
        var activePsn: [UInt8]? = nil
        if let w = wid, canFocusWithoutRaise, let psn = psnForWindow(w) {
            if !alreadyFront {
                if postRecord(psn: psn, record: appActivationRecord(wid: w, activated: true)) {
                    activePsn = psn
                    activeStateLock.lock()
                    activeCleanupEntry = (pid: pid, wid: w, psn: psn)
                    activeStateLock.unlock()
                    if makeKey {
                        for rec in makeKeyWindowRecords(wid: w) {
                            _ = postRecord(psn: psn, record: rec)
                        }
                    }
                    usleep(18_000)
                }
            } else if makeKey, let currentFocused = focusedWindowId(pid: pid), currentFocused != w {
                // Already frontmost, but target window differs from current key window: switch in-app key without raising
                for rec in makeKeyWindowRecords(wid: w) {
                    _ = postRecord(psn: psn, record: rec)
                }
                usleep(12_000)
            }
        }
        defer {
            activeStateLock.lock()
            activeCleanupEntry = nil
            activeStateLock.unlock()
            if let psn = activePsn, let w = wid, !keepActive {
                usleep(12_000)
                RunLoop.current.run(until: Date().addingTimeInterval(0.01))
                // Re-check live frontmost app so we never deactivate an app that genuinely became frontmost
                if NSWorkspace.shared.frontmostApplication?.processIdentifier != pid {
                    _ = postRecord(psn: psn, record: appActivationRecord(wid: w, activated: false))
                }
            }
        }
        return body()
    }

    func postMouseEvent(
        _ event: CGEvent,
        pid: pid_t,
        wid: UInt32?,
        localPoint: CGPoint?,
        buttonNum: Int64,
        clickState: Int64,
        subtype: Int64,
        gestureId: Int64
    ) {
        withExtendedLifetime(event) {
            let ptr = Unmanaged.passUnretained(event).toOpaque()
            if let w = wid, let setLoc = setWindowLocSym, let setInt = setIntFieldSym {
                if let lp = localPoint {
                    setLoc(ptr, lp)
                }
                setInt(ptr, 51, Int64(w))
                setInt(ptr, 91, Int64(w))
                setInt(ptr, 92, Int64(w))
                if event.type != .scrollWheel {
                    setInt(ptr, 1, clickState)
                    setInt(ptr, 3, buttonNum)
                    setInt(ptr, 7, subtype)
                }
                setInt(ptr, 58, gestureId)
            }
            if let setInt = setIntFieldSym {
                setInt(ptr, 40, Int64(pid))
            }
            if let postFn = postToPidSym {
                postFn(pid, ptr)
            } else {
                event.postToPid(pid)
            }
        }
    }

    func postGenericEvent(_ event: CGEvent, pid: pid_t) {
        let ptr = Unmanaged.passUnretained(event).toOpaque()
        if let setInt = setIntFieldSym {
            setInt(ptr, 40, Int64(pid))
        }
        if let postFn = postToPidSym {
            postFn(pid, ptr)
        } else {
            event.postToPid(pid)
        }
    }
}

func makePrivateEventSource() -> CGEventSource? {
    guard let src = CGEventSource(stateID: .privateState) else { return nil }
    src.localEventsSuppressionInterval = 0.0
    return src
}

func postEvent(_ event: CGEvent, targetPid: pid_t?) {
    if let pid = targetPid, pid > 0 {
        if SkyLightBridge.shared.isAvailable {
            SkyLightBridge.shared.postGenericEvent(event, pid: pid)
        } else {
            event.postToPid(pid)
        }
    } else {
        event.post(tap: .cghidEventTap)
    }
}

func postKey(_ keyCode: CGKeyCode, flags: CGEventFlags = [], targetPid: pid_t? = nil, source: CGEventSource? = nil) {
    let src = source ?? makePrivateEventSource()
    if let down = CGEvent(keyboardEventSource: src, virtualKey: keyCode, keyDown: true) {
        down.flags = flags
        postEvent(down, targetPid: targetPid)
    }
    usleep(12_000)
    if let up = CGEvent(keyboardEventSource: src, virtualKey: keyCode, keyDown: false) {
        up.flags = flags
        postEvent(up, targetPid: targetPid)
    }
}

func isSelfActivatedApp(front: NSRunningApplication?, targetPid: pid_t?) -> Bool {
    guard let front = front else { return false }
    let nowPid = front.processIdentifier
    if let target = targetPid, target > 0, nowPid == target {
        return true
    }
    let bid = front.bundleIdentifier ?? ""
    if bid == "com.apple.appkit.xpc.openAndSavePanelService" ||
       bid == "com.apple.appkit.xpc.openAndSavePanelService.x86_64" {
        return true
    }
    return false
}

func restoreIfSelfActivated(
    prevPid: pid_t?,
    targetPid: pid_t?,
    settleUs: useconds_t = 25_000,
    extraSettleUs: useconds_t = 0
) -> (Bool, Bool) {
    guard let prev = prevPid, prev > 0 else {
        return (false, false)
    }
    if let target = targetPid, target > 0, prev == target {
        return (false, false)
    }
    func checkOnce() -> (Bool, Bool)? {
        let front = NSWorkspace.shared.frontmostApplication
        let nowPid = front?.processIdentifier ?? 0
        guard nowPid != 0, nowPid != prev else { return nil }
        if isSelfActivatedApp(front: front, targetPid: targetPid) {
            let restored = NSRunningApplication(processIdentifier: prev)?.activate(options: []) ?? false
            return (true, restored)
        }
        return nil
    }
    if settleUs > 0 { usleep(settleUs) }
    if let hit = checkOnce() { return hit }
    if extraSettleUs > 0 {
        usleep(extraSettleUs)
        if let hit = checkOnce() { return hit }
    }
    return (false, false)
}

func emitGuardedResult(
    _ base: [String: Any],
    prevPid: pid_t?,
    targetPid: pid_t?,
    settleUs: useconds_t = 25_000,
    extraSettleUs: useconds_t = 0
) -> Never {
    var payload = base
    let (selfActivated, restored) = restoreIfSelfActivated(
        prevPid: prevPid,
        targetPid: targetPid,
        settleUs: settleUs,
        extraSettleUs: extraSettleUs
    )
    if selfActivated {
        payload["appSelfActivated"] = true
        payload["focusRestored"] = restored
    }
    emitJSON(payload)
}

func emitInputResult(_ base: [String: Any], prevPid: pid_t?, targetPid: pid_t?) -> Never {
    emitGuardedResult(base, prevPid: prevPid, targetPid: targetPid, settleUs: 20_000)
}

func cmdInput(_ req: [String: Any]) {
    guard AXIsProcessTrusted() else {
        emitError("Accessibility permission not granted.", code: "ERR_NO_AX_PERMISSION")
    }
    guard let op = req["op"] as? String else {
        emitError("Missing input op", code: "ERR_INVALID_ARGS")
    }
    let delivery = (req["delivery"] as? String) ?? "pid"
    let targetPid: pid_t? = (delivery == "pid") ? (req["pid"] as? Int).map { pid_t($0) } : nil
    let reqWindowId = req["windowId"] as? Int
    let reqWindowIdHint = req["windowIdHint"] as? Int
    let keepActive = (req["keepActive"] as? Bool) ?? false
    let guardFg = (req["guardForeground"] as? Bool) ?? true
    let prevFrontPid: pid_t? = (targetPid != nil && guardFg) ? NSWorkspace.shared.frontmostApplication?.processIdentifier : nil
    let src = makePrivateEventSource()
    let sl = SkyLightBridge.shared
    let useSkyLight = (targetPid != nil && sl.isAvailable)
    let deliveryLabel = useSkyLight ? "skylight-pid" : (targetPid != nil ? "pid" : "hid")

    switch op {
    case "move":
        guard let x = req["x"] as? Double, let y = req["y"] as? Double else {
            emitError("Missing x/y", code: "ERR_INVALID_ARGS")
        }
        let pt = CGPoint(x: x, y: y)
        if useSkyLight, let pid = targetPid {
            let winInfo = sl.resolveTargetWindow(pid: pid, requestedWindowId: reqWindowId, windowIdHint: reqWindowIdHint, screenPoint: pt)
            if let reqW = reqWindowId, reqW > 0, winInfo == nil {
                emitError("Target windowId \(reqW) not found for pid \(pid) or does not contain point", code: "ERR_WINDOW_MISMATCH")
            }
            let localPt = winInfo.map { CGPoint(x: x - Double($0.bounds.origin.x), y: y - Double($0.bounds.origin.y)) }
            let gid = Int64(DispatchTime.now().uptimeNanoseconds & 0x7FFF_FFFF)
            if let ev = CGEvent(mouseEventSource: src, mouseType: .mouseMoved, mouseCursorPosition: pt, mouseButton: .left) {
                ev.setIntegerValueField(.mouseEventNumber, value: nextMouseEventNumber())
                sl.postMouseEvent(ev, pid: pid, wid: winInfo?.wid, localPoint: localPt, buttonNum: 0, clickState: 0, subtype: 0, gestureId: gid)
            }
            var out: [String: Any] = ["ok": true, "op": op, "x": x, "y": y, "delivery": deliveryLabel]
            if let w = winInfo?.wid { out["skylightWindowId"] = Int(w) }
            emitJSON(out)
        }
        if let ev = CGEvent(mouseEventSource: src, mouseType: .mouseMoved, mouseCursorPosition: pt, mouseButton: .left) {
            postEvent(ev, targetPid: targetPid)
        }
        emitJSON(["ok": true, "op": op, "x": x, "y": y, "delivery": deliveryLabel])

    case "click":
        guard let x = req["x"] as? Double, let y = req["y"] as? Double else {
            emitError("Missing x/y", code: "ERR_INVALID_ARGS")
        }
        let buttonStr = (req["button"] as? String) ?? "left"
        let count = max(1, min(3, (req["count"] as? Int) ?? 1))
        let mods = modifierFlags(from: (req["modifiers"] as? [String]) ?? [])
        let pt = CGPoint(x: x, y: y)

        let (downType, upType, btn, btnNum): (CGEventType, CGEventType, CGMouseButton, Int64) = {
            switch buttonStr.lowercased() {
            case "right": return (.rightMouseDown, .rightMouseUp, .right, 1)
            case "middle", "center": return (.otherMouseDown, .otherMouseUp, .center, 2)
            default: return (.leftMouseDown, .leftMouseUp, .left, 0)
            }
        }()

        if useSkyLight, let pid = targetPid {
            let winInfo = sl.resolveTargetWindow(pid: pid, requestedWindowId: reqWindowId, windowIdHint: reqWindowIdHint, screenPoint: pt)
            if let reqW = reqWindowId, reqW > 0, winInfo == nil {
                emitError("Target windowId \(reqW) not found for pid \(pid) or does not contain click point", code: "ERR_WINDOW_MISMATCH")
            }
            let localPt = winInfo.map { CGPoint(x: x - Double($0.bounds.origin.x), y: y - Double($0.bounds.origin.y)) }
            let gid = Int64(DispatchTime.now().uptimeNanoseconds & 0x7FFF_FFFF)
            let alreadyFront = (NSWorkspace.shared.frontmostApplication?.processIdentifier == pid)
            let chromium = (!alreadyFront && btn == .left) && sl.isChromiumLike(pid: pid)
            // Keep active on right-click so context menus don't immediately dismiss on resignActive
            let keepAfter = keepActive || (btn == .right)

            sl.withBackgroundActivation(pid: pid, wid: winInfo?.wid, makeKey: true, keepActive: keepAfter) {
                // Lead with window-stamped mouseMoved so tracking areas and hover targets update
                if let mv = CGEvent(mouseEventSource: src, mouseType: .mouseMoved, mouseCursorPosition: pt, mouseButton: .left) {
                    mv.flags = mods
                    mv.setIntegerValueField(.mouseEventNumber, value: nextMouseEventNumber())
                    sl.postMouseEvent(mv, pid: pid, wid: winInfo?.wid, localPoint: localPt, buttonNum: 0, clickState: 0, subtype: 3, gestureId: gid)
                }
                usleep(15_000)

                // Off-screen (-1, -1) / (-10000, -10000) primer click for background Chromium/Electron left-clicks
                if chromium {
                    let offScreen = CGPoint(x: -1.0, y: -1.0)
                    let offLocal = CGPoint(x: -10_000.0, y: -10_000.0)
                    let primerEvNum = nextMouseEventNumber()
                    if let pDown = CGEvent(mouseEventSource: src, mouseType: .leftMouseDown, mouseCursorPosition: offScreen, mouseButton: .left) {
                        pDown.setIntegerValueField(.mouseEventNumber, value: primerEvNum)
                        sl.postMouseEvent(pDown, pid: pid, wid: winInfo?.wid, localPoint: offLocal, buttonNum: 0, clickState: 1, subtype: 3, gestureId: gid)
                    }
                    usleep(2_000)
                    if let pUp = CGEvent(mouseEventSource: src, mouseType: .leftMouseUp, mouseCursorPosition: offScreen, mouseButton: .left) {
                        pUp.setIntegerValueField(.mouseEventNumber, value: primerEvNum)
                        sl.postMouseEvent(pUp, pid: pid, wid: winInfo?.wid, localPoint: offLocal, buttonNum: 0, clickState: 1, subtype: 3, gestureId: gid)
                    }
                    usleep(75_000)
                }

                for clickState in 1...count {
                    let evNum = nextMouseEventNumber()
                    if let down = CGEvent(mouseEventSource: src, mouseType: downType, mouseCursorPosition: pt, mouseButton: btn) {
                        down.flags = mods
                        down.setIntegerValueField(.mouseEventNumber, value: evNum)
                        sl.postMouseEvent(down, pid: pid, wid: winInfo?.wid, localPoint: localPt, buttonNum: btnNum, clickState: Int64(clickState), subtype: 3, gestureId: gid)
                    }
                    usleep(22_000)
                    if let up = CGEvent(mouseEventSource: src, mouseType: upType, mouseCursorPosition: pt, mouseButton: btn) {
                        up.flags = mods
                        up.setIntegerValueField(.mouseEventNumber, value: evNum)
                        sl.postMouseEvent(up, pid: pid, wid: winInfo?.wid, localPoint: localPt, buttonNum: btnNum, clickState: Int64(clickState), subtype: 3, gestureId: gid)
                    }
                    if clickState < count { usleep(35_000) }
                }
            }
            var out: [String: Any] = ["ok": true, "op": op, "x": x, "y": y, "button": buttonStr, "count": count, "delivery": deliveryLabel, "chromiumPrimer": chromium]
            if let w = winInfo?.wid { out["skylightWindowId"] = Int(w) }
            emitInputResult(out, prevPid: prevFrontPid, targetPid: targetPid)
        }

        // Avoid moving the physical cursor when using background postToPid delivery
        if targetPid == nil {
            if let moveEv = CGEvent(mouseEventSource: src, mouseType: .mouseMoved, mouseCursorPosition: pt, mouseButton: .left) {
                moveEv.post(tap: .cghidEventTap)
            }
            usleep(20_000)
        }

        for clickState in 1...count {
            let evNum = nextMouseEventNumber()
            if let down = CGEvent(mouseEventSource: src, mouseType: downType, mouseCursorPosition: pt, mouseButton: btn) {
                down.flags = mods
                down.setIntegerValueField(.mouseEventClickState, value: Int64(clickState))
                down.setIntegerValueField(.mouseEventNumber, value: evNum)
                postEvent(down, targetPid: targetPid)
            }
            usleep(22_000)
            if let up = CGEvent(mouseEventSource: src, mouseType: upType, mouseCursorPosition: pt, mouseButton: btn) {
                up.flags = mods
                up.setIntegerValueField(.mouseEventClickState, value: Int64(clickState))
                up.setIntegerValueField(.mouseEventNumber, value: evNum)
                postEvent(up, targetPid: targetPid)
            }
            if clickState < count { usleep(35_000) }
        }
        emitInputResult(["ok": true, "op": op, "x": x, "y": y, "button": buttonStr, "count": count, "delivery": deliveryLabel], prevPid: prevFrontPid, targetPid: targetPid)

    case "drag":
        guard let fx = req["fromX"] as? Double, let fy = req["fromY"] as? Double,
              let tx = req["toX"] as? Double, let ty = req["toY"] as? Double else {
            emitError("Missing drag coordinates", code: "ERR_INVALID_ARGS")
        }
        let durationMs = max(80, min(3000, (req["durationMs"] as? Int) ?? 260))
        let steps = max(8, durationMs / 16)
        let startPt = CGPoint(x: fx, y: fy)
        let endPt = CGPoint(x: tx, y: ty)

        if useSkyLight, let pid = targetPid {
            let winInfo = sl.resolveTargetWindow(pid: pid, requestedWindowId: reqWindowId, windowIdHint: reqWindowIdHint, screenPoint: startPt)
            if let reqW = reqWindowId, reqW > 0, winInfo == nil {
                emitError("Target windowId \(reqW) not found for pid \(pid) or does not contain drag start point", code: "ERR_WINDOW_MISMATCH")
            }
            let gid = Int64(DispatchTime.now().uptimeNanoseconds & 0x7FFF_FFFF)
            let localOf: (CGPoint) -> CGPoint? = { p in
                winInfo.map { CGPoint(x: Double(p.x) - Double($0.bounds.origin.x), y: Double(p.y) - Double($0.bounds.origin.y)) }
            }
            sl.withBackgroundActivation(pid: pid, wid: winInfo?.wid, makeKey: true, keepActive: keepActive) {
                let dragEvNum = nextMouseEventNumber()
                if let down = CGEvent(mouseEventSource: src, mouseType: .leftMouseDown, mouseCursorPosition: startPt, mouseButton: .left) {
                    down.setIntegerValueField(.mouseEventNumber, value: dragEvNum)
                    sl.postMouseEvent(down, pid: pid, wid: winInfo?.wid, localPoint: localOf(startPt), buttonNum: 0, clickState: 1, subtype: 3, gestureId: gid)
                }
                usleep(30_000)
                for i in 1...steps {
                    let t = Double(i) / Double(steps)
                    let pt = CGPoint(x: fx + (tx - fx) * t, y: fy + (ty - fy) * t)
                    if let dragEv = CGEvent(mouseEventSource: src, mouseType: .leftMouseDragged, mouseCursorPosition: pt, mouseButton: .left) {
                        dragEv.setIntegerValueField(.mouseEventNumber, value: dragEvNum)
                        sl.postMouseEvent(dragEv, pid: pid, wid: winInfo?.wid, localPoint: localOf(pt), buttonNum: 0, clickState: 1, subtype: 3, gestureId: gid)
                    }
                    usleep(useconds_t((durationMs * 1000) / steps))
                }
                if let up = CGEvent(mouseEventSource: src, mouseType: .leftMouseUp, mouseCursorPosition: endPt, mouseButton: .left) {
                    up.setIntegerValueField(.mouseEventNumber, value: dragEvNum)
                    sl.postMouseEvent(up, pid: pid, wid: winInfo?.wid, localPoint: localOf(endPt), buttonNum: 0, clickState: 1, subtype: 3, gestureId: gid)
                }
            }
            var out: [String: Any] = ["ok": true, "op": op, "delivery": deliveryLabel]
            if let w = winInfo?.wid { out["skylightWindowId"] = Int(w) }
            emitInputResult(out, prevPid: prevFrontPid, targetPid: targetPid)
        }

        if targetPid == nil {
            CGEvent(mouseEventSource: src, mouseType: .mouseMoved, mouseCursorPosition: startPt, mouseButton: .left)?.post(tap: .cghidEventTap)
            usleep(20_000)
        }
        let dragEvNum = nextMouseEventNumber()
        if let down = CGEvent(mouseEventSource: src, mouseType: .leftMouseDown, mouseCursorPosition: startPt, mouseButton: .left) {
            down.setIntegerValueField(.mouseEventClickState, value: 1)
            down.setIntegerValueField(.mouseEventNumber, value: dragEvNum)
            postEvent(down, targetPid: targetPid)
        }
        usleep(30_000)
        for i in 1...steps {
            let t = Double(i) / Double(steps)
            let pt = CGPoint(x: fx + (tx - fx) * t, y: fy + (ty - fy) * t)
            if let dragEv = CGEvent(mouseEventSource: src, mouseType: .leftMouseDragged, mouseCursorPosition: pt, mouseButton: .left) {
                dragEv.setIntegerValueField(.mouseEventNumber, value: dragEvNum)
                postEvent(dragEv, targetPid: targetPid)
            }
            usleep(useconds_t((durationMs * 1000) / steps))
        }
        if let up = CGEvent(mouseEventSource: src, mouseType: .leftMouseUp, mouseCursorPosition: endPt, mouseButton: .left) {
            up.setIntegerValueField(.mouseEventClickState, value: 1)
            up.setIntegerValueField(.mouseEventNumber, value: dragEvNum)
            postEvent(up, targetPid: targetPid)
        }
        emitInputResult(["ok": true, "op": op, "delivery": deliveryLabel], prevPid: prevFrontPid, targetPid: targetPid)

    case "scroll":
        let dx = Int32((req["dx"] as? Int) ?? 0)
        let dy = Int32((req["dy"] as? Int) ?? 0)
        let unitStr = (req["unit"] as? String) ?? "pixel"
        if targetPid == nil, let x = req["x"] as? Double, let y = req["y"] as? Double {
            CGEvent(mouseEventSource: src, mouseType: .mouseMoved, mouseCursorPosition: CGPoint(x: x, y: y), mouseButton: .left)?.post(tap: .cghidEventTap)
            usleep(15_000)
        }
        let unit: CGScrollEventUnit = (unitStr == "line") ? .line : .pixel
        if let ev = CGEvent(scrollWheelEvent2Source: src, units: unit, wheelCount: 2, wheel1: dy, wheel2: dx, wheel3: 0) {
            let pt: CGPoint? = (req["x"] as? Double).flatMap { x in (req["y"] as? Double).map { y in CGPoint(x: x, y: y) } }
            if let p = pt { ev.location = p }
            if useSkyLight, let pid = targetPid {
                let winInfo = sl.resolveTargetWindow(pid: pid, requestedWindowId: reqWindowId, windowIdHint: reqWindowIdHint, screenPoint: pt)
                if let reqW = reqWindowId, reqW > 0, winInfo == nil {
                    emitError("Target windowId \(reqW) not found for pid \(pid) or does not contain scroll point", code: "ERR_WINDOW_MISMATCH")
                }
                let localPt = (pt != nil && winInfo != nil) ? CGPoint(x: Double(pt!.x) - Double(winInfo!.bounds.origin.x), y: Double(pt!.y) - Double(winInfo!.bounds.origin.y)) : nil
                let gid = Int64(DispatchTime.now().uptimeNanoseconds & 0x7FFF_FFFF)
                sl.postMouseEvent(ev, pid: pid, wid: winInfo?.wid, localPoint: localPt, buttonNum: 0, clickState: 0, subtype: 0, gestureId: gid)
            } else {
                postEvent(ev, targetPid: targetPid)
            }
        }
        emitInputResult(["ok": true, "op": op, "dx": Int(dx), "dy": Int(dy), "delivery": deliveryLabel], prevPid: prevFrontPid, targetPid: targetPid)

    case "type":
        guard let text = req["text"] as? String else {
            emitError("Missing text", code: "ERR_INVALID_ARGS")
        }
        let delayMs = max(0, min(200, (req["delayMs"] as? Int) ?? 8))
        let submitAfter = (req["submit"] as? Bool) ?? false
        let sendText: () -> Void = {
            for scalar in text.unicodeScalars {
                if scalar == "\n" {
                    postKey(36, targetPid: targetPid, source: src)
                } else if scalar == "\t" {
                    postKey(48, targetPid: targetPid, source: src)
                } else {
                    var utf16 = Array(String(scalar).utf16)
                    if let down = CGEvent(keyboardEventSource: src, virtualKey: 0, keyDown: true) {
                        down.keyboardSetUnicodeString(stringLength: utf16.count, unicodeString: &utf16)
                        postEvent(down, targetPid: targetPid)
                    }
                    if let up = CGEvent(keyboardEventSource: src, virtualKey: 0, keyDown: false) {
                        up.keyboardSetUnicodeString(stringLength: utf16.count, unicodeString: &utf16)
                        postEvent(up, targetPid: targetPid)
                    }
                }
                if delayMs > 0 { usleep(useconds_t(delayMs * 1000)) }
            }
            if submitAfter {
                usleep(35_000)
                postKey(36, targetPid: targetPid, source: src)
            }
        }
        if useSkyLight, let pid = targetPid {
            let winInfo = sl.resolveTargetWindow(pid: pid, requestedWindowId: reqWindowId, windowIdHint: reqWindowIdHint, screenPoint: nil)
            if let reqW = reqWindowId, reqW > 0, winInfo == nil {
                emitError("Target windowId \(reqW) not found for pid \(pid)", code: "ERR_WINDOW_MISMATCH")
            }
            sl.withBackgroundActivation(pid: pid, wid: winInfo?.wid, makeKey: winInfo != nil, keepActive: keepActive) {
                sendText()
            }
            var out: [String: Any] = ["ok": true, "op": op, "length": text.count, "delivery": deliveryLabel]
            if let w = winInfo?.wid { out["skylightWindowId"] = Int(w) }
            emitInputResult(out, prevPid: prevFrontPid, targetPid: targetPid)
        }
        sendText()
        emitInputResult(["ok": true, "op": op, "length": text.count, "delivery": deliveryLabel], prevPid: prevFrontPid, targetPid: targetPid)

    case "key":
        guard let keyName = req["key"] as? String else {
            emitError("Missing key", code: "ERR_INVALID_ARGS")
        }
        let mods = modifierFlags(from: (req["modifiers"] as? [String]) ?? [])
        let repeatCount = max(1, min(30, (req["repeat"] as? Int) ?? 1))
        let normalized = keyName.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
        guard let code = keyCodeMap[normalized] else {
            emitError("Unsupported key: \(keyName)", code: "ERR_UNKNOWN_KEY")
        }
        let sendKeys: () -> Void = {
            for _ in 0..<repeatCount {
                postKey(code, flags: mods, targetPid: targetPid, source: src)
                if repeatCount > 1 { usleep(25_000) }
            }
        }
        if useSkyLight, let pid = targetPid {
            let winInfo = sl.resolveTargetWindow(pid: pid, requestedWindowId: reqWindowId, windowIdHint: reqWindowIdHint, screenPoint: nil)
            if let reqW = reqWindowId, reqW > 0, winInfo == nil {
                emitError("Target windowId \(reqW) not found for pid \(pid)", code: "ERR_WINDOW_MISMATCH")
            }
            sl.withBackgroundActivation(pid: pid, wid: winInfo?.wid, makeKey: winInfo != nil, keepActive: keepActive) {
                sendKeys()
            }
            var out: [String: Any] = ["ok": true, "op": op, "key": normalized, "delivery": deliveryLabel]
            if let w = winInfo?.wid { out["skylightWindowId"] = Int(w) }
            emitInputResult(out, prevPid: prevFrontPid, targetPid: targetPid)
        }
        sendKeys()
        emitInputResult(["ok": true, "op": op, "key": normalized, "delivery": deliveryLabel], prevPid: prevFrontPid, targetPid: targetPid)

    default:
        emitError("Unknown input op: \(op)", code: "ERR_INVALID_ARGS")
    }
}

// MARK: - Screenshot (ScreenCaptureKit + Set-of-Mark Annotations)

func drawAnnotations(on baseImage: CGImage, logicalBounds: CGRect, annotations: [[String: Any]]) -> CGImage {
    let width = baseImage.width
    let height = baseImage.height
    guard let ctx = CGContext(
        data: nil,
        width: width,
        height: height,
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else {
        return baseImage
    }

    ctx.draw(baseImage, in: CGRect(x: 0, y: 0, width: width, height: height))

    let scaleX = CGFloat(width) / max(1, logicalBounds.width)
    let scaleY = CGFloat(height) / max(1, logicalBounds.height)

    // Use NSGraphicsContext for clean text badges (flipped coordinate space)
    let nsCtx = NSGraphicsContext(cgContext: ctx, flipped: false)
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = nsCtx

    let font = NSFont.boldSystemFont(ofSize: max(9.5, min(12, 10 * scaleX * 0.6)))
    let attrs: [NSAttributedString.Key: Any] = [
        .font: font,
        .foregroundColor: NSColor.white
    ]

    var placedBadges: [CGRect] = []

    for ann in annotations {
        guard let ref = ann["ref"] as? String,
              let ax = ann["x"] as? Double,
              let ay = ann["y"] as? Double,
              let aw = ann["width"] as? Double,
              let ah = ann["height"] as? Double else { continue }

        let relX = (CGFloat(ax) - logicalBounds.origin.x) * scaleX
        let relYTop = (CGFloat(ay) - logicalBounds.origin.y) * scaleY
        let rw = CGFloat(aw) * scaleX
        let rh = CGFloat(ah) * scaleY
        if rw < 2 || rh < 2 { continue }

        // Flip Y for CoreGraphics bottom-left origin
        let cgY = CGFloat(height) - relYTop - rh
        let rect = CGRect(x: relX, y: cgY, width: rw, height: rh)
        if !rect.intersects(CGRect(x: 0, y: 0, width: width, height: height)) { continue }

        ctx.setStrokeColor(NSColor(calibratedRed: 0.16, green: 0.52, blue: 0.96, alpha: 0.85).cgColor)
        ctx.setLineWidth(max(1.2, scaleX * 0.9))
        ctx.stroke(rect)

        let labelSize = (ref as NSString).size(withAttributes: attrs)
        let padX: CGFloat = 3.5
        let padY: CGFloat = 1.5
        let badgeW = labelSize.width + padX * 2
        let badgeH = labelSize.height + padY * 2

        // Prefer placing badge just above top-right or top-left edge so inner text stays readable
        let candidates: [CGPoint] = [
            CGPoint(x: rect.maxX - badgeW, y: rect.maxY + 1),
            CGPoint(x: rect.origin.x, y: rect.maxY + 1),
            CGPoint(x: rect.maxX - badgeW, y: rect.maxY - badgeH),
            CGPoint(x: rect.origin.x, y: rect.maxY - badgeH),
            CGPoint(x: rect.origin.x, y: rect.origin.y - badgeH - 1)
        ]

        var chosenRect = CGRect(
            x: max(0, min(CGFloat(width) - badgeW, rect.maxX - badgeW)),
            y: max(0, min(CGFloat(height) - badgeH, rect.maxY - badgeH)),
            width: badgeW,
            height: badgeH
        )
        for pt in candidates {
            let clamped = CGRect(
                x: max(0, min(CGFloat(width) - badgeW, pt.x)),
                y: max(0, min(CGFloat(height) - badgeH, pt.y)),
                width: badgeW,
                height: badgeH
            )
            if !placedBadges.contains(where: { $0.intersects(clamped) }) {
                chosenRect = clamped
                break
            }
        }
        placedBadges.append(chosenRect)

        ctx.setFillColor(NSColor(calibratedRed: 0.08, green: 0.38, blue: 0.82, alpha: 0.88).cgColor)
        ctx.fill(chosenRect)

        (ref as NSString).draw(
            at: NSPoint(x: chosenRect.origin.x + padX, y: chosenRect.origin.y + padY),
            withAttributes: attrs
        )
    }

    NSGraphicsContext.restoreGraphicsState()
    return ctx.makeImage() ?? baseImage
}

func resizeIfNeeded(_ image: CGImage, maxDimension: Int) -> CGImage {
    let w = image.width
    let h = image.height
    let maxSide = max(w, h)
    if maxDimension <= 0 || maxSide <= maxDimension { return image }
    let ratio = Double(maxDimension) / Double(maxSide)
    let nw = max(1, Int(Double(w) * ratio))
    let nh = max(1, Int(Double(h) * ratio))
    guard let ctx = CGContext(
        data: nil, width: nw, height: nh, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return image }
    ctx.interpolationQuality = .high
    ctx.draw(image, in: CGRect(x: 0, y: 0, width: nw, height: nh))
    return ctx.makeImage() ?? image
}

func encodeImage(_ cgImage: CGImage, isJpeg: Bool, quality: Double) -> Data? {
    let rep = NSBitmapImageRep(cgImage: cgImage)
    if isJpeg {
        return rep.representation(using: .jpeg, properties: [.compressionFactor: NSNumber(value: quality)])
    }
    return rep.representation(using: .png, properties: [:])
}

func cmdScreenshot(_ req: [String: Any]) {
    let nsApp = NSApplication.shared
    nsApp.setActivationPolicy(.prohibited)

    let mode = (req["mode"] as? String) ?? "window"
    let pidInt = req["pid"] as? Int
    let windowId = req["windowId"] as? Int
    let displayIndex = (req["displayIndex"] as? Int) ?? 0
    let maxDimension = (req["maxDimension"] as? Int) ?? 1600
    let formatStr = ((req["format"] as? String) ?? "png").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let isJpeg = (formatStr == "jpeg" || formatStr == "jpg")
    let rawQuality = (req["quality"] as? Double) ?? 0.75
    let normalizedQuality = (rawQuality.isFinite && rawQuality > 1.0) ? (rawQuality / 100.0) : rawQuality
    let quality = min(1.0, max(0.1, normalizedQuality.isFinite ? normalizedQuality : 0.75))
    let outputPath = req["outputPath"] as? String
    let includeBase64 = (req["includeBase64"] as? Bool) ?? true
    let cropDict = req["crop"] as? [String: Double]
    let annotations = (req["annotations"] as? [[String: Any]]) ?? []

    guard CGPreflightScreenCaptureAccess() else {
        emitError("macOS Screen Recording permission is not granted for the host process.", code: "ERR_NO_SCREEN_PERMISSION")
    }

    let sem = DispatchSemaphore(value: 0)
    var capturedImage: CGImage? = nil
    var logicalBounds = CGRect.zero
    var captureError: String? = nil
    var resolvedWindowId: Int? = nil
    var resolvedTitle: String = ""

    SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: false) { content, err in
        if let err = err {
            captureError = "ScreenCaptureKit error: \(err.localizedDescription)"
            sem.signal()
            return
        }
        guard let content = content else {
            captureError = "No shareable content"
            sem.signal()
            return
        }

        let filter: SCContentFilter
        let config = SCStreamConfiguration()
        config.showsCursor = (req["showCursor"] as? Bool) ?? false
        config.scalesToFit = false

        if mode == "display" {
            guard !content.displays.isEmpty else {
                captureError = "No displays available"
                sem.signal()
                return
            }
            let disp = content.displays[min(max(0, displayIndex), content.displays.count - 1)]
            filter = SCContentFilter(display: disp, excludingWindows: [])
            logicalBounds = disp.frame
            let scale = NSScreen.screens.first?.backingScaleFactor ?? 2.0
            config.width = Int(disp.frame.width * scale)
            config.height = Int(disp.frame.height * scale)
        } else {
            var targetWin: SCWindow? = nil
            if let wid = windowId {
                targetWin = content.windows.first { Int($0.windowID) == wid }
            }
            if targetWin == nil, let pid = pidInt {
                let candidates = content.windows.filter {
                    Int($0.owningApplication?.processID ?? -1) == pid &&
                    $0.windowLayer == 0 &&
                    $0.frame.width >= 30 && $0.frame.height >= 30
                }
                targetWin = candidates.first(where: { $0.isOnScreen }) ?? candidates.first
            }
            guard let win = targetWin else {
                captureError = "Target window not found in ScreenCaptureKit."
                sem.signal()
                return
            }
            // Background-safe desktop-independent single window capture!
            filter = SCContentFilter(desktopIndependentWindow: win)
            logicalBounds = win.frame
            resolvedWindowId = Int(win.windowID)
            resolvedTitle = win.title ?? ""
            let scale = NSScreen.screens.first?.backingScaleFactor ?? 2.0
            config.width = max(1, Int(win.frame.width * scale))
            config.height = max(1, Int(win.frame.height * scale))
        }

        SCScreenshotManager.captureImage(contentFilter: filter, configuration: config) { image, capErr in
            if let capErr = capErr {
                captureError = "SCScreenshotManager failed: \(capErr.localizedDescription)"
            } else {
                capturedImage = image
            }
            sem.signal()
        }
    }

    _ = sem.wait(timeout: .now() + 12)

    if let errMsg = captureError {
        emitError(errMsg, code: "ERR_SCREENSHOT")
    }
    guard var img = capturedImage else {
        emitError("Screenshot timed out or returned empty image.", code: "ERR_SCREENSHOT")
    }

    // Optional crop in logical coordinates relative to logicalBounds
    if let crop = cropDict,
       let cx = crop["x"], let cy = crop["y"], let cw = crop["width"], let ch = crop["height"],
       cw > 1 && ch > 1 {
        let sx = Double(img.width) / max(1.0, Double(logicalBounds.width))
        let sy = Double(img.height) / max(1.0, Double(logicalBounds.height))
        let imgBounds = CGRect(x: 0, y: 0, width: img.width, height: img.height)
        let pixelRect = CGRect(x: cx * sx, y: cy * sy, width: cw * sx, height: ch * sy)
            .integral
            .intersection(imgBounds)
        if !pixelRect.isEmpty, let cropped = img.cropping(to: pixelRect) {
            img = cropped
            logicalBounds = CGRect(
                x: logicalBounds.origin.x + Double(pixelRect.origin.x) / sx,
                y: logicalBounds.origin.y + Double(pixelRect.origin.y) / sy,
                width: Double(pixelRect.width) / sx,
                height: Double(pixelRect.height) / sy
            )
        }
    }

    // Resize first so annotation text remains sharp and legible
    img = resizeIfNeeded(img, maxDimension: maxDimension)
    if !annotations.isEmpty {
        img = drawAnnotations(on: img, logicalBounds: logicalBounds, annotations: annotations)
    }

    guard let imgData = encodeImage(img, isJpeg: isJpeg, quality: quality) else {
        emitError("Failed to encode \(isJpeg ? "JPEG" : "PNG").", code: "ERR_SCREENSHOT")
    }
    let mimeType = isJpeg ? "image/jpeg" : "image/png"

    if let out = outputPath, !out.isEmpty {
        let url = URL(fileURLWithPath: out)
        try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        do {
            try imgData.write(to: url)
        } catch {
            emitError("Failed to write image to \(out): \(error.localizedDescription)", code: "ERR_IO")
        }
    }

    var result: [String: Any] = [
        "ok": true,
        "mode": mode,
        "windowId": jsonOrNull(resolvedWindowId),
        "windowTitle": resolvedTitle,
        "imageWidth": img.width,
        "imageHeight": img.height,
        "mimeType": mimeType,
        "logicalBounds": [
            "x": Double(logicalBounds.origin.x),
            "y": Double(logicalBounds.origin.y),
            "width": Double(logicalBounds.width),
            "height": Double(logicalBounds.height)
        ],
        "bytes": imgData.count
    ]
    if let out = outputPath { result["outputPath"] = out }
    if includeBase64 { result["base64"] = imgData.base64EncodedString() }
    emitJSON(result)
}

// MARK: - Vision OCR (ko-KR + en-US)

func cmdOCR(_ req: [String: Any]) {
    let nsApp = NSApplication.shared
    nsApp.setActivationPolicy(.prohibited)

    guard let imagePath = req["imagePath"] as? String,
          let nsImg = NSImage(contentsOfFile: imagePath),
          let cgImg = nsImg.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
        emitError("Unable to load image at imagePath", code: "ERR_INVALID_IMAGE")
    }
    let boundsDict = req["logicalBounds"] as? [String: Double]
    let bx = boundsDict?["x"] ?? 0
    let by = boundsDict?["y"] ?? 0
    let bw = boundsDict?["width"] ?? Double(cgImg.width)
    let bh = boundsDict?["height"] ?? Double(cgImg.height)

    let fastFlag = (req["fast"] as? Bool) ?? false
    let levelRaw = (req["level"] as? String)?.lowercased() ?? (fastFlag ? "fast" : "accurate")
    let isFast = fastFlag || (levelRaw == "fast")
    let langCorrection = (req["languageCorrection"] as? Bool) ?? !isFast

    let request = VNRecognizeTextRequest()
    request.recognitionLevel = isFast ? .fast : .accurate
    request.usesLanguageCorrection = langCorrection
    request.recognitionLanguages = (req["languages"] as? [String]) ?? ["ko-KR", "en-US"]

    let handler = VNImageRequestHandler(cgImage: cgImg, options: [:])
    do {
        try handler.perform([request])
    } catch {
        emitError("Vision OCR failed: \(error.localizedDescription)", code: "ERR_OCR")
    }

    var lines: [[String: Any]] = []
    for obs in (request.results ?? []) {
        guard let top = obs.topCandidates(1).first else { continue }
        let bb = obs.boundingBox
        // Convert Vision normalized bottom-left to logical top-left coordinates
        let lx = bx + Double(bb.origin.x) * bw
        let ly = by + Double(1.0 - bb.origin.y - bb.size.height) * bh
        let lw = Double(bb.size.width) * bw
        let lh = Double(bb.size.height) * bh
        lines.append([
            "text": top.string,
            "confidence": Double(top.confidence),
            "frame": [
                "x": round(lx * 10) / 10,
                "y": round(ly * 10) / 10,
                "width": round(lw * 10) / 10,
                "height": round(lh * 10) / 10
            ]
        ])
    }
    emitJSON([
        "ok": true,
        "level": isFast ? "fast" : "accurate",
        "languageCorrection": langCorrection,
        "count": lines.count,
        "lines": lines
    ])
}

// MARK: - App Lifecycle & Clipboard

func cmdAppOp(_ req: [String: Any]) {
    guard let op = req["op"] as? String else {
        emitError("Missing op", code: "ERR_INVALID_ARGS")
    }
    let ws = NSWorkspace.shared

    switch op {
    case "launch":
        let target = (req["target"] as? String) ?? ""
        let bundleId = req["bundleId"] as? String
        let activate = (req["activate"] as? Bool) ?? false

        var appURL: URL? = nil
        if let bid = bundleId, !bid.isEmpty {
            appURL = ws.urlForApplication(withBundleIdentifier: bid)
        }
        if appURL == nil && !target.isEmpty {
            if target.hasPrefix("/") {
                appURL = URL(fileURLWithPath: target)
            } else if target.contains(".") && !target.hasSuffix(".app") {
                appURL = ws.urlForApplication(withBundleIdentifier: target)
            }
            if appURL == nil {
                let candidateNames = target.hasSuffix(".app") ? [target] : ["\(target).app"]
                let searchDirs = [
                    "/Applications",
                    "/System/Applications",
                    "/System/Applications/Utilities",
                    "\(NSHomeDirectory())/Applications"
                ]
                for dir in searchDirs {
                    for cname in candidateNames {
                        let full = "\(dir)/\(cname)"
                        if FileManager.default.fileExists(atPath: full) {
                            appURL = URL(fileURLWithPath: full)
                            break
                        }
                    }
                    if appURL != nil { break }
                }
            }
        }
        guard let url = appURL else {
            emitError("Application not found: \(target)", code: "ERR_APP_NOT_FOUND")
        }

        let guardFg = !activate && ((req["guardForeground"] as? Bool) ?? true)
        let prevFrontPid: pid_t? = guardFg ? ws.frontmostApplication?.processIdentifier : nil
        let config = NSWorkspace.OpenConfiguration()
        config.activates = activate
        let sem = DispatchSemaphore(value: 0)
        var launched: NSRunningApplication? = nil
        var launchErr: Error? = nil

        ws.openApplication(at: url, configuration: config) { app, err in
            launched = app
            launchErr = err
            sem.signal()
        }
        _ = sem.wait(timeout: .now() + 10)
        if let err = launchErr {
            emitError("Failed to launch \(url.path): \(err.localizedDescription)", code: "ERR_LAUNCH")
        }
        emitGuardedResult([
            "ok": true,
            "pid": Int(launched?.processIdentifier ?? 0),
            "name": launched?.localizedName ?? url.deletingPathExtension().lastPathComponent,
            "bundleId": launched?.bundleIdentifier ?? "",
            "path": url.path
        ], prevPid: prevFrontPid, targetPid: launched?.processIdentifier, settleUs: 40_000, extraSettleUs: 100_000)

    case "activate":
        guard let pidInt = req["pid"] as? Int,
              let app = NSRunningApplication(processIdentifier: pid_t(pidInt)) else {
            emitError("App not running for pid", code: "ERR_NOT_FOUND")
        }
        app.unhide()
        let ok = app.activate(options: [.activateAllWindows])
        emitJSON(["ok": ok, "pid": pidInt])

    case "hide":
        guard let pidInt = req["pid"] as? Int,
              let app = NSRunningApplication(processIdentifier: pid_t(pidInt)) else {
            emitError("App not running for pid", code: "ERR_NOT_FOUND")
        }
        let ok = app.hide()
        emitJSON(["ok": ok, "pid": pidInt])

    case "quit":
        guard let pidInt = req["pid"] as? Int,
              let app = NSRunningApplication(processIdentifier: pid_t(pidInt)) else {
            emitError("App not running for pid", code: "ERR_NOT_FOUND")
        }
        let ok = app.terminate()
        emitJSON(["ok": ok, "pid": pidInt])

    case "open":
        guard let target = req["target"] as? String else {
            emitError("Missing target", code: "ERR_INVALID_ARGS")
        }
        let activate = (req["activate"] as? Bool) ?? false
        let guardFg = !activate && ((req["guardForeground"] as? Bool) ?? true)
        let prevFrontPid: pid_t? = guardFg ? ws.frontmostApplication?.processIdentifier : nil
        let url = target.contains("://") ? URL(string: target) : URL(fileURLWithPath: target)
        guard let u = url else { emitError("Invalid URL/path", code: "ERR_INVALID_ARGS") }
        let config = NSWorkspace.OpenConfiguration()
        config.activates = activate
        let sem = DispatchSemaphore(value: 0)
        var openedApp: NSRunningApplication? = nil
        var openErr: Error? = nil
        ws.open(u, configuration: config) { app, err in
            openedApp = app
            openErr = err
            sem.signal()
        }
        _ = sem.wait(timeout: .now() + 10)
        if let err = openErr {
            emitError("Failed to open \(target): \(err.localizedDescription)", code: "ERR_OPEN")
        }
        emitGuardedResult(
            ["ok": true, "target": target, "activate": activate],
            prevPid: prevFrontPid, targetPid: openedApp?.processIdentifier, settleUs: 40_000, extraSettleUs: 100_000
        )

    default:
        emitError("Unknown app-op: \(op)", code: "ERR_INVALID_ARGS")
    }
}

func cmdClipboard(_ req: [String: Any]) {
    let op = (req["op"] as? String) ?? "read"
    let pb = NSPasteboard.general
    if op == "write" {
        let text = (req["text"] as? String) ?? ""
        pb.clearContents()
        let ok = pb.setString(text, forType: .string)
        emitJSON(["ok": ok, "length": text.count])
    } else {
        let text = pb.string(forType: .string) ?? ""
        emitJSON(["ok": true, "text": text])
    }
}

// MARK: - Main Entrypoint

// Ensure AXEnhancedUserInterface is restored even when killed by parent timeout (SIGTERM)
signal(SIGTERM, SIG_IGN)
let sigtermSource = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .global(qos: .userInitiated))
sigtermSource.setEventHandler {
    SkyLightBridge.shared.cleanupOnTermination()
    restoreEnhancedUI()
    _exit(143)
}
sigtermSource.resume()

let args = CommandLine.arguments
guard args.count >= 2 else {
    emitError("Usage: MacCuaHelper <permissions|state|snapshot|dialog-state|ax-action|menu|window-op|input|screenshot|ocr|app-op|clipboard>", code: "ERR_USAGE")
}

let subcmd = args[1]
let payload = readStdinJSON()

switch subcmd {
case "permissions": cmdPermissions(payload)
case "state": cmdState(payload)
case "snapshot": cmdSnapshot(payload)
case "dialog-state": cmdDialogState(payload)
case "ax-action": cmdAxAction(payload)
case "menu": cmdMenu(payload)
case "window-op": cmdWindowOp(payload)
case "input": cmdInput(payload)
case "screenshot": cmdScreenshot(payload)
case "ocr": cmdOCR(payload)
case "app-op": cmdAppOp(payload)
case "clipboard": cmdClipboard(payload)
default:
    emitError("Unknown subcommand: \(subcmd)", code: "ERR_USAGE")
}
