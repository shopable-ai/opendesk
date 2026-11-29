import AppKit

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let mainMenu = NSMenu()
let appItem = NSMenuItem()
let editItem = NSMenuItem()
mainMenu.addItem(appItem)
mainMenu.addItem(editItem)
appItem.submenu = NSMenu(title: "Test Fixture")
editItem.submenu = NSMenu(title: "Edit")
editItem.submenu?.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
app.mainMenu = mainMenu
let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 830, height: 460),
                      styleMask: [.titled, .closable], backing: .buffered, defer: false)
window.title = "Menu Test Target"
window.setAccessibilityIdentifier("synthetic.window")
window.center()
let editor = NSTextView(frame: NSRect(x: 104, y: 70, width: 620, height: 180))
editor.string = "Synthetic input. Must stay unchanged."
editor.isAutomaticQuoteSubstitutionEnabled = false
editor.isAutomaticDashSubstitutionEnabled = false
editor.isAutomaticTextReplacementEnabled = false
editor.setAccessibilityLabel("Synthetic editor")
editor.setAccessibilityIdentifier("synthetic.editor")
editor.setAccessibilityEnabled(true)
window.contentView?.addSubview(editor)
window.setAccessibilityChildren([editor])
window.makeKeyAndOrderFront(nil)
window.makeFirstResponder(editor)
editor.setSelectedRange(NSRange(location: editor.string.utf16.count, length: 0))
app.activate(ignoringOtherApps: true)
app.run()
