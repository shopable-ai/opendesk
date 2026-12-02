import AppKit
import CoreGraphics

struct RecordingWindow {
    let windowId: UInt32
    let windowOwnerPid: Int32
    let label: String

    static func visible(excluding windowId: UInt32 = 0) -> [RecordingWindow] {
        let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
            as? [[String: Any]] ?? []
        let excludedOwner = rows.first {
            ($0[kCGWindowNumber as String] as? NSNumber)?.uint32Value == windowId
        }?[kCGWindowOwnerPID as String] as? NSNumber
        return rows.compactMap { row in
            guard let id = (row[kCGWindowNumber as String] as? NSNumber)?.uint32Value, id > 0,
                  let owner = row[kCGWindowOwnerPID as String] as? NSNumber, owner.int32Value > 0,
                  owner != excludedOwner, (row[kCGWindowLayer as String] as? NSNumber)?.intValue == 0,
                  (row[kCGWindowAlpha as String] as? NSNumber)?.doubleValue ?? 0 > 0,
                  let bounds = row[kCGWindowBounds as String] as? NSDictionary,
                  let rect = CGRect(dictionaryRepresentation: bounds as CFDictionary),
                  rect.width > 1, rect.height > 1 else { return nil }
            let app = row[kCGWindowOwnerName as String] as? String ?? "应用"
            let title = (row[kCGWindowName as String] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
            let label = title.flatMap { $0.isEmpty ? nil : "\(app) — \($0)" } ?? app
            return RecordingWindow(windowId: id, windowOwnerPid: owner.int32Value, label: label)
        }
    }

    @MainActor
    static func pick(excluding windowId: UInt32) throws -> RecordingWindow? {
        guard CGPreflightScreenCaptureAccess() else { throw BridgeError("SCREEN_RECORDING_PERMISSION_REQUIRED") }
        let windows = visible(excluding: windowId)
        guard !windows.isEmpty else { throw BridgeError("NO_RECORDING_WINDOWS") }

        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        let alert = NSAlert()
        alert.messageText = "选择录制窗口"
        let confirm = alert.addButton(withTitle: "选择窗口")
        confirm.isEnabled = false
        alert.addButton(withTitle: "取消").keyEquivalent = "\u{1b}"

        let popup = NSPopUpButton(frame: NSRect(x: 0, y: 0, width: 320, height: 28))
        popup.setAccessibilityLabel("录制窗口")
        popup.addItem(withTitle: "请选择窗口")
        for window in windows {
            let label = String(window.label.prefix(80))
            popup.addItem(withTitle: "\(label) (#\(window.windowId))")
        }
        popup.selectItem(at: 0)
        let selection = WindowSelection(confirm: confirm)
        popup.target = selection
        popup.action = #selector(WindowSelection.didChoose(_:))
        alert.accessoryView = popup
        alert.window.initialFirstResponder = popup
        if #available(macOS 14.0, *) { app.activate() } else { app.activate(ignoringOtherApps: true) }
        let response = withExtendedLifetime(selection) { alert.runModal() }
        guard response == .alertFirstButtonReturn, popup.indexOfSelectedItem > 0 else { return nil }
        let picked = windows[popup.indexOfSelectedItem - 1]
        guard visible(excluding: windowId).contains(where: {
            $0.windowId == picked.windowId && $0.windowOwnerPid == picked.windowOwnerPid
        }) else { throw BridgeError("TARGET_UNAVAILABLE") }
        return picked
    }
}

@MainActor
private final class WindowSelection: NSObject {
    private let confirm: NSButton

    init(confirm: NSButton) { self.confirm = confirm }

    @objc func didChoose(_ popup: NSPopUpButton) {
        confirm.isEnabled = popup.indexOfSelectedItem > 0
    }
}
