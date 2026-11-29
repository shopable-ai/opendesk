// Isolated real-window acceptance probe. Never use a daily OpenCode PID.
import AppKit
import ApplicationServices
import ImageIO
import ScreenCaptureKit
import UniformTypeIdentifiers

struct Stop: Error { let reason: String; init(_ reason: String) { self.reason = reason } }
func need(_ condition: Bool, _ reason: String) throws { if !condition { throw Stop(reason) } }
func ax(_ e: AXUIElement, _ key: String) -> CFTypeRef? {
    var v: CFTypeRef?
    return AXUIElementCopyAttributeValue(e, key as CFString, &v) == .success ? v : nil
}
func str(_ e: AXUIElement, _ key: String) -> String { ax(e,key) as? String ?? "" }
func node(_ e: AXUIElement, _ key: String) -> AXUIElement? {
    guard let v = ax(e,key), CFGetTypeID(v) == AXUIElementGetTypeID() else { return nil }
    return (v as! AXUIElement)
}
func owner(_ e: AXUIElement) -> pid_t { var p: pid_t = 0; AXUIElementGetPid(e,&p); return p }
func box(_ e: AXUIElement) -> CGRect? {
    guard let p = ax(e,kAXPositionAttribute), let s = ax(e,kAXSizeAttribute),
          CFGetTypeID(p) == AXValueGetTypeID(), CFGetTypeID(s) == AXValueGetTypeID() else { return nil }
    var point = CGPoint.zero, size = CGSize.zero
    guard AXValueGetValue(p as! AXValue,.cgPoint,&point), AXValueGetValue(s as! AXValue,.cgSize,&size) else { return nil }
    return CGRect(origin:point,size:size)
}
func nodes(_ root: AXUIElement, skip: AXUIElement? = nil) throws -> [AXUIElement] {
    let p = owner(root)
    var todo = [root], seen = Set<AXUIElement>(), out = [AXUIElement]()
    while let e = todo.popLast() {
        guard owner(e) == p, skip.map({ !CFEqual($0,e) }) ?? true, seen.insert(e).inserted else { continue }
        try need(seen.count <= 800, "AX tree exceeds cap")
        out.append(e)
        todo += (ax(e,kAXChildrenAttribute) as? [AXUIElement] ?? []).reversed()
    }
    return out
}
func front() -> pid_t { NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0 }
func epoch(_ p: pid_t) -> UInt64 {
    var info = proc_bsdinfo()
    let size = MemoryLayout<proc_bsdinfo>.size
    guard proc_pidinfo(p,PROC_PIDTBSDINFO,0,&info,Int32(size)) == size else { return 0 }
    return info.pbi_start_tvsec * 1_000_000 + info.pbi_start_tvusec
}
func now() -> Int64 { Int64(Date().timeIntervalSince1970 * 1_000_000) }
func fixed(_ b: CGRect) -> [String:Double] { ["x":b.minX,"y":b.minY,"w":b.width,"h":b.height] }
struct Row {
    let id: UInt32, pid: pid_t, frame: CGRect, layer: Int
    var json: [String:Any] { ["id":id,"pid":pid,"frame":fixed(frame),"layer":layer] }
}
func onscreen() -> [Row] {
    let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly,.excludeDesktopElements], kCGNullWindowID) as? [[String:Any]] ?? []
    return rows.compactMap { r in
        guard let id = r[kCGWindowNumber as String] as? UInt32, let p = r[kCGWindowOwnerPID as String] as? pid_t,
              let raw = r[kCGWindowBounds as String] as? NSDictionary, let b = CGRect(dictionaryRepresentation:raw),
              let layer = r[kCGWindowLayer as String] as? Int, (r[kCGWindowAlpha as String] as? Double ?? 1) > 0 else { return nil }
        return Row(id:id,pid:p,frame:b,layer:layer)
    }
}

// Find a single physical screen crop that still shows the native title strip,
// the full editor, and the full toolbar. Never clip any of those to make a
// stray corner overlay disappear from the evidence.
func screenCrop(within target: CGRect, showing required: CGRect, avoiding blockers: [CGRect]) -> CGRect? {
    guard target.contains(required) else { return nil }
    var choices = [target]
    for obstruction in blockers {
        choices = choices.flatMap { b -> [CGRect] in
            guard b.intersects(obstruction) else { return [b] }
            let i = b.intersection(obstruction)
            return [
                CGRect(x:b.minX,y:b.minY,width:floor(i.minX)-b.minX,height:b.height),
                CGRect(x:ceil(i.maxX),y:b.minY,width:b.maxX-ceil(i.maxX),height:b.height),
                CGRect(x:b.minX,y:b.minY,width:b.width,height:floor(i.minY)-b.minY),
                CGRect(x:b.minX,y:ceil(i.maxY),width:b.width,height:b.maxY-ceil(i.maxY))
            ].filter { $0.width > 0 && $0.height > 0 && $0.contains(required) }
        }
        // A complicated desktop is no longer a controlled trial.
        if choices.count > 32 { return nil }
    }
    return choices.filter { $0.contains(required) }.max { $0.width * $0.height < $1.width * $1.height }
}

// Uses geometry only. This does not open a window or read the desktop.
func checkScreenCrop() throws {
    let target = CGRect(x:224,y:95,width:1280,height:800)
    let header = CGRect(x:227,y:98,width:262,height:39)
    let composer = CGRect(x:412,y:450,width:896,height:99)
    let toolbar = CGRect(x:344,y:352,width:60,height:188)
    let required = header.union(composer).union(toolbar)
    let corner = CGRect(x:1352,y:671,width:360,height:240)
    try need(screenCrop(within:target,showing:required,avoiding:[]) == target,"unobstructed crop changed the target frame")
    let crop = screenCrop(within:target,showing:required,avoiding:[corner])
    try need(crop?.contains(required) == true && crop?.intersects(corner) == false,"corner crop clipped evidence or retained the overlay")
    try need(screenCrop(within:target,showing:required,avoiding:[composer]) == nil,"accepted an occluded composer")
    try need(screenCrop(within:target,showing:required,avoiding:[toolbar]) == nil,"accepted an occluded toolbar")
    try need(screenCrop(within:target,showing:required,avoiding:[CGRect(x:0,y:0,width:1728,height:1117)]) == nil,"accepted an unverified full-display overlay")
    try need(screenCrop(within:target,showing:required.union(CGRect(x:100,y:100,width:60,height:100)),avoiding:[]) == nil,
             "accepted a toolbar outside the target in a crop of the target")
    print("PASS: screen crop geometry (6 cases; no desktop access)")
}

func transcriptMarker(_ fixture: String) -> String? {
    guard fixture.utf16.count <= 8192, fixture.unicodeScalars.allSatisfy({
        $0.value == 9 || $0.value == 10 || ($0.value >= 32 && !(127...159).contains($0.value))
    }), let marker = fixture.split(separator:"\n").map({ $0.trimmingCharacters(in:.whitespaces) }).first(where:{ !$0.isEmpty }),
          marker.utf8.count >= 12 else { return nil }
    return marker
}

func exactDraft(_ expected: String, _ observed: String) -> Bool {
    expected.utf8.elementsEqual(observed.utf8)
}

func checkFixtureText() throws {
    let multiline = "OpenDesk QA 2718\n  第二行 e\u{301}🧪\n末行  "
    try need(transcriptMarker("OpenDesk QA 2718") == "OpenDesk QA 2718", "single line rejected")
    try need(transcriptMarker(multiline) == "OpenDesk QA 2718", "multiline marker altered")
    try need(transcriptMarker("OpenDesk QA 2718\r\nsecond") == nil && transcriptMarker("\n \t\n") == nil,
             "unsafe fixture accepted")
    try need(exactDraft(multiline,multiline) && !exactDraft(multiline,multiline.precomposedStringWithCanonicalMapping) &&
             !exactDraft(multiline,multiline.trimmingCharacters(in:.whitespacesAndNewlines)) &&
             !exactDraft(multiline,multiline.replacingOccurrences(of:"\n",with:" ")), "readback accepted altered text")
    print("PASS: single-line and multiline fixtures; exact readback rejects normalization, trimming and flattened lines")
}

func match(_ r: Row, _ e: AXUIElement) -> Bool {
    guard r.pid == owner(e), let b = box(e) else { return false }
    return [r.frame.minX-b.minX,r.frame.minY-b.minY,r.frame.width-b.width,r.frame.height-b.height].allSatisfy { abs($0) <= 2 }
}
// Capture the composited display, including any real occlusion in the region.
@available(macOS 14.0, *)
final class PhysicalCapture: @unchecked Sendable {
    private let lock = NSLock()
    private var result: Result<CGImage,Error>?

    private func finish(_ value: Result<CGImage,Error>) {
        lock.withLock { result = value }
    }

    func capture(_ rect: CGRect, into file: URL) throws {
        let displayID = CGMainDisplayID()
        SCShareableContent.getExcludingDesktopWindows(false,onScreenWindowsOnly:true) { content, error in
            guard let display = content?.displays.first(where:{ $0.displayID == displayID }) else {
                self.finish(.failure(error ?? Stop("ScreenCaptureKit could not find main display"))); return
            }
            let filter = SCContentFilter(display:display,excludingWindows:[])
            let config = SCStreamConfiguration()
            config.sourceRect = rect.offsetBy(dx:-display.frame.minX,dy:-display.frame.minY)
            config.width = Int(rect.width * CGFloat(filter.pointPixelScale))
            config.height = Int(rect.height * CGFloat(filter.pointPixelScale))
            config.showsCursor = false
            SCScreenshotManager.captureImage(contentFilter:filter,configuration:config) { image, error in
                if let image { self.finish(.success(image)) }
                else { self.finish(.failure(error ?? Stop("ScreenCaptureKit returned no physical image"))) }
            }
        }
        let deadline = ProcessInfo.processInfo.systemUptime + 4
        while ProcessInfo.processInfo.systemUptime < deadline {
            if let value = lock.withLock({ result }) {
                let image = try value.get()
                guard let dest = CGImageDestinationCreateWithURL(file as CFURL,UTType.png.identifier as CFString,1,nil) else {
                    throw Stop("could not create physical PNG destination")
                }
                CGImageDestinationAddImage(dest,image,nil)
                try need(CGImageDestinationFinalize(dest),"could not write physical PNG")
                return
            }
            CFRunLoopRunInMode(.defaultMode,0.02,false)
        }
        throw Stop("ScreenCaptureKit did not produce a physical image before timeout")
    }
}

final class InputTrace {
    var events = [[String:Any]]()
    var lost = false
}
let callback: CGEventTapCallBack = { _, t, e, ctx in
    let trace = Unmanaged<InputTrace>.fromOpaque(ctx!).takeUnretainedValue()
    if t == .tapDisabledByTimeout || t == .tapDisabledByUserInput { trace.lost = true }
    else if trace.events.count >= 1000 { trace.lost = true }
    else {
        var len = 0
        if [.keyDown,.keyUp].contains(t) { e.keyboardGetUnicodeString(maxStringLength:0,actualStringLength:&len,unicodeString:nil) }
        trace.events.append(["us":now(),"type":t.rawValue,"source":e.getIntegerValueField(.eventSourceUnixProcessID),
          "target":e.getIntegerValueField(.eventTargetUnixProcessID),"keyCode":e.getIntegerValueField(.keyboardEventKeycode),
          "unicodeLength":len,"x":e.location.x,"y":e.location.y])
    }
    return Unmanaged.passUnretained(e)
}

func trial() throws {
    let a = CommandLine.arguments
    try need(a.count == 5, "usage: probe RUN CANDIDATE_BUNDLE OWNED_OPENCODE_PID OWNED_OPENDESK_PID")
    let run = URL(fileURLWithPath:a[1],isDirectory:true), bundle = a[2]
    func path(_ name: String) -> String { run.appendingPathComponent(name).path }
    func save(_ name: String, _ data: Any) throws {
        try JSONSerialization.data(withJSONObject:data,options:[.prettyPrinted,.sortedKeys]).write(to:URL(fileURLWithPath:path(name)),options:.atomic)
    }
    @discardableResult func command(_ exe: String,_ args: [String],_ name: String, requireSuccess: Bool = true) throws -> Int32 {
        let p = Process(), output = URL(fileURLWithPath:path(name))
        try Data().write(to:output,options:.withoutOverwriting)
        let file = try FileHandle(forWritingTo:output)
        defer { try? file.close() }
        p.executableURL = URL(fileURLWithPath:exe); p.arguments = args; p.standardOutput = file
        try p.run(); p.waitUntilExit()
        if requireSuccess { try need(p.terminationStatus == 0,"\(name): child exited \(p.terminationStatus); no action replay") }
        return p.terminationStatus
    }
    let dir = run.deletingLastPathComponent().appendingPathComponent(".desktop-input-active").path
    let codePath = "/Applications/OpenCode.app/Contents/MacOS/OpenCode"
    let mainPath = bundle + "/Contents/MacOS/opendesk"
    let hostPath = bundle + "/Contents/Helpers/OpenDesk UI.app/Contents/MacOS/opendesk-ui-host"
    let fm = FileManager.default
    guard try String(contentsOfFile:dir + "/owner.txt",encoding:.utf8).trimmingCharacters(in:.newlines) == run.path,
          fm.fileExists(atPath:path("live-editor/ready")),
          let pid = pid_t(a[3]), let main = pid_t(a[4]), pid > 1, main > 1, pid != main,
          try String(contentsOfFile:path("live-editor/pid.txt"),encoding:.utf8).trimmingCharacters(in:.whitespacesAndNewlines) == a[3],
          try String(contentsOfFile:path("opendesk-default/pid.txt"),encoding:.utf8).trimmingCharacters(in:.whitespacesAndNewlines) == a[4],
          NSRunningApplication(processIdentifier:pid)?.executableURL?.path == codePath,
          NSRunningApplication(processIdentifier:pid)?.bundleIdentifier == "ai.opencode.desktop",
          NSRunningApplication(processIdentifier:main)?.executableURL?.path == mainPath,
          AXIsProcessTrusted(), CGPreflightScreenCaptureAccess(), CGPreflightPostEventAccess(), CGPreflightListenEventAccess() else {
        throw Stop("owned-process or existing AX/screen/input permission preflight failed")
    }
    let start = epoch(pid), mainStart = epoch(main)
    let library = try JSONSerialization.jsonObject(with:Data(contentsOf:URL(fileURLWithPath:path("fixture-library/library.json")))) as? [String:Any]
    let enabled = (library?["prompts"] as? [[String:Any]] ?? []).filter { $0["enabled"] as? Bool == true }
    guard enabled.count == 1, let fixture = enabled[0]["body"] as? String, let marker = transcriptMarker(fixture),
          let label = enabled[0]["label"] as? String, let name = enabled[0]["name"] as? String,
          !label.isEmpty, !name.isEmpty else { throw Stop("need one enabled plain-text fixture with a distinct first nonblank line") }
    let target = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(target,0.3)
    func guardTarget() throws {
        let active = front(), targetUnchanged = start > 0 && epoch(pid) == start
        let candidateUnchanged = mainStart > 0 && epoch(main) == mainStart
        if !targetUnchanged || !candidateUnchanged || active != pid {
            try save("identity-stop.json",["frontPID":active,"targetPID":pid,"targetUnchanged":targetUnchanged,
                                          "candidatePID":main,"candidateUnchanged":candidateUnchanged])
            throw Stop("foreground or process identity changed")
        }
    }
    try guardTarget()
    guard let win = node(target,kAXFocusedWindowAttribute) else { throw Stop("no focused OpenCode AX window") }
    let candidates = onscreen().filter { $0.pid == pid && $0.layer == 0 }
    guard candidates.count == 1, let targetRow = candidates.first, match(targetRow,win) else { throw Stop("no unique matching AX/CG window") }
    let editors = try nodes(win).filter { str($0,kAXRoleAttribute) == "AXTextArea" && (box($0)?.width ?? 0) > 50 }
    guard editors.count == 1, let editor = editors.first else { throw Stop("no unique target editor") }
    let editorToken = "ownedAXTextArea/\(CFHash(editor))"
    let trace = InputTrace()
    let mask = [CGEventType.keyDown,.keyUp,.leftMouseDown,.leftMouseUp,.rightMouseDown,.rightMouseUp].reduce(CGEventMask(0)) { $0 | (1 << $1.rawValue) }
    guard let tap = CGEvent.tapCreate(tap:.cgAnnotatedSessionEventTap,place:.tailAppendEventTap,options:.listenOnly,
                                     eventsOfInterest:mask,callback:callback,userInfo:Unmanaged.passUnretained(trace).toOpaque()),
          let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault,tap,0) else { throw Stop("could not start listen-only action witness") }
    CFRunLoopAddSource(CFRunLoopGetCurrent(),source,.defaultMode)
    CGEvent.tapEnable(tap:tap,enable:true)
    defer {
        CGEvent.tapEnable(tap:tap,enable:false)
        CFRunLoopRemoveSource(CFRunLoopGetCurrent(),source,.defaultMode)
        try? save("input-events.json",["lost":trace.lost,"events":trace.events])
    }
    func drain(_ seconds: Double) {
        let stop = ProcessInfo.processInfo.systemUptime + seconds
        repeat { CFRunLoopRunInMode(.defaultMode,0.02,false) } while ProcessInfo.processInfo.systemUptime < stop
    }
    let receipt: [String:Any] = ["target":["pid":pid,"windowID":targetRow.id,"launchEpochUs":start,"editorToken":editorToken],
                                 "expected":["before":"","afterButton":fixture]]
    var samples = [String:[String:Any]](), actions = [String:Int64]()
    var lastAX: String?
    var blankSentinel: String?
    defer { try? save("TRIAL.json",receipt.merging(["samples":samples,"actions":actions]) { _,new in new }) }
    func read(_ stage: String) throws -> String {
        let started = now()
        try guardTarget()
        let current = try nodes(win).filter { str($0,kAXRoleAttribute) == "AXTextArea" && (box($0)?.width ?? 0) > 50 }
        guard node(target,kAXFocusedWindowAttribute).map({ CFEqual($0,win) }) == true,
              current.count == 1, CFEqual(current[0],editor), let f = box(editor),
              let value = ax(editor,kAXValueAttribute) as? String,
              let row = onscreen().first(where: { $0.id == targetRow.id }), match(row,win) else { throw Stop("editor or focused CG/AX window changed") }
        let other = try nodes(win,skip:editor)
        // A sent multiline message may be split into several accessibility
        // nodes. Check its marker here and the entire raw draft below.
        let occurrences = other.filter { e in [kAXValueAttribute,kAXTitleAttribute,kAXDescriptionAttribute].contains { str(e,$0).contains(marker) } }.count
        try guardTarget()
        var sample: [String:Any] = ["source":"independent-exact-editor","startedUs":started,"endedUs":now(),"pid":pid,
                          "frontPID":pid,"launchEpochUs":start,"windowID":row.id,"focusedWindowID":row.id,"editorToken":editorToken,
                          "editorFrame":fixed(f),"editorFocused":ax(editor,kAXFocusedAttribute) as? Bool ?? false,
                          "outsideEditorFixtureMatches":occurrences,"pasteboardChangeCount":NSPasteboard.general.changeCount]
        sample["rawDraftUTF16Length"] = value.utf16.count
        sample["rawIsLineFeed"] = value == "\n"
        sample["rawIsZeroWidthSpace"] = value == "\u{200B}"
        sample["rawIsNonbreakingSpace"] = value == "\u{00A0}"
        if let placeholder = ax(editor,kAXPlaceholderValueAttribute) as? String, !placeholder.isEmpty {
            sample["valueEqualsAXPlaceholder"] = value.utf8.elementsEqual(placeholder.utf8)
        }
        samples[stage] = sample
        // This OpenCode build exposes U+200B in the visibly blank composer.
        // Do not normalize other whitespace or any nonempty draft.
        if stage == "baseline" && ["", "\u{200B}"].contains(value) { blankSentinel = value }
        let observed = value == blankSentinel ? "" : value
        guard observed.isEmpty || (stage == "afterButton" && fixture.utf8.starts(with:observed.utf8)) else {
            sample["draftRedacted"] = true
            samples[stage] = sample
            throw Stop("AX draft did not establish a known exact value; no action replay")
        }
        sample["draft"] = observed
        samples[stage] = sample
        lastAX = value
        return observed
    }
    func awaitReview(_ stage: String) throws {
        let deadline = ProcessInfo.processInfo.systemUptime + 90
        let expected = try Data(contentsOf:URL(fileURLWithPath:path(stage + "-screen.json")))
        while !fm.fileExists(atPath:path(stage + "-review.json")) {
            drain(0.08)
            try guardTarget()
            try need(!trace.lost && trace.events.isEmpty,"unowned input before " + stage + " review")
            try need(ProcessInfo.processInfo.systemUptime < deadline,"visual review timed out at " + stage)
        }
        try need(try Data(contentsOf:URL(fileURLWithPath:path(stage + "-review.json"))) == expected,
                 "visual review receipt does not match the physical capture")
    }
    func capture(_ stage: String, _ bar: Row?, draft: String) throws {
        func scene(fixedCrop: CGRect? = nil) throws -> (rows: [Row], crop: CGRect) {
            try guardTarget()
            let rows = onscreen()
            guard let i = rows.firstIndex(where:{ $0.id == targetRow.id && $0.pid == pid }), rows[i].frame == targetRow.frame,
                  CGDisplayBounds(CGMainDisplayID()).contains(targetRow.frame),
                  let ed = box(editor), let raw = lastAX, let observed = ax(editor,kAXValueAttribute) as? String,
                  exactDraft(raw,observed), exactDraft(raw,draft) || (draft.isEmpty && raw == blankSentinel) else {
                throw Stop("target geometry or draft changed during capture")
            }
            let full = targetRow.frame.integral
            let above = rows[..<i].filter { $0.frame.intersects(full) }
            if let bar {
                let matches = above.filter { $0.id == bar.id && $0.pid == bar.pid && $0.frame == bar.frame }
                try need(matches.count == 1, "toolbar changed or is not above target")
            }
            // Include the window traffic lights and tab label, then all of the
            // composer, including its send button to the right of the AX field.
            let header = CGRect(x:full.minX+3,y:full.minY+3,width:262,height:39)
            let composer = CGRect(x:ed.minX-12,y:ed.minY-14,width:ed.width+24,height:ed.height+54)
            let required = header.union(composer).union(bar?.frame ?? .null).integral
            // Dock can report an all-display composition window with no visible
            // pixels over this crop. Treat only this exact system surface as a
            // candidate for visual review; the physical PNG still must be reviewed.
            let display = CGDisplayBounds(CGMainDisplayID())
            func cursorSurface(_ row: Row) -> Bool {
                row.layer == Int(CGWindowLevelForKey(.cursorWindow)) && row.frame.width <= 64 && row.frame.height <= 64
            }
            let blockers = above.filter { row in
                guard row.id != bar?.id else { return false }
                // The cursor roof is a separate WindowServer surface that
                // ScreenCaptureKit omits via showsCursor=false.
                if cursorSurface(row) { return false }
                // The same host can show feedback below the editor after the
                // click. Keep it in the original PNG for visual review, as
                // long as the title, field, send area and toolbar are clear.
                if stage == "03-after-button", let bar, row.pid == bar.pid, row.layer == bar.layer,
                   row.frame.width <= 400, row.frame.height <= 80, row.frame.minX >= bar.frame.maxX,
                   row.frame.minY >= ed.maxY, row.frame.maxX < ed.maxX - 96,
                   !row.frame.intersects(header), !row.frame.intersects(bar.frame) { return false }
                guard row.layer == 20, row.frame == display,
                      let app = NSRunningApplication(processIdentifier:row.pid) else { return true }
                return app.bundleIdentifier != "com.apple.dock" ||
                    app.executableURL?.path != "/System/Library/CoreServices/Dock.app/Contents/MacOS/Dock"
            }
            let crop = fixedCrop ?? screenCrop(within:full,showing:required,avoiding:blockers.map(\.frame))
            guard let crop, full.contains(crop), crop.contains(required), !blockers.contains(where:{ $0.frame.intersects(crop) }) else {
                try save(stage + "-occlusion.json",["target":rows[i].json,"overlap":above.map(\.json),"required":fixed(required)])
                throw Stop("capture region is occluded or toolbar is outside target")
            }
            return (above.filter { $0.frame.intersects(crop) && !cursorSurface($0) } + [rows[i]], crop)
        }
        let before = try scene()
        let b = before.crop
        let region = [b.minX,b.minY,b.width,b.height].map { String(Int($0)) }.joined(separator:",")
        let pending = run.appendingPathComponent(".pending-scene-" + UUID().uuidString + ".png")
        defer { try? fm.removeItem(at:pending) }
        if #available(macOS 14.0, *) { try PhysicalCapture().capture(b,into:pending) }
        else { throw Stop("physical capture requires ScreenCaptureKit on macOS 14 or later") }
        let after = try scene(fixedCrop:b)
        try need(before.crop == after.crop && before.rows.count == after.rows.count && zip(before.rows,after.rows).allSatisfy {
            $0.id == $1.id && $0.pid == $1.pid && $0.layer == $1.layer && $0.frame == $1.frame
        },"scene changed during capture")
        try fm.moveItem(at:pending,to:run.appendingPathComponent(stage + ".png"))
        try save(stage + "-screen.json",["screenRegion":region,"windowsFrontToBack":after.rows.map(\.json),"capturedUs":now(),"source":"ScreenCaptureKit display crop"])
    }
    let first = try read("baseline")
    try need(first.isEmpty,"AX baseline is not exactly empty; no capture or menu action")
    drain(0.5)
    let base = try read("beforeMenu")
    try need(base.isEmpty && samples["beforeMenu"]?["outsideEditorFixtureMatches"] as? Int == 0 &&
             trace.events.isEmpty && !trace.lost,"baseline, transcript marker or input witness changed; no menu action")
    try capture("01-before-menu",nil,draft:base)
    try awaitReview("01-before-menu")
    drain(0.03)
    try need(trace.events.isEmpty && !trace.lost,"input witness changed during capture; no menu action")
    try command(path("menu-ax"),["list","--pid",String(main),"--root-only"],"menu-list.json")
    drain(0.05)
    try guardTarget()
    actions["menuUs"] = now()
    let menuStatus = try command(path("menu-ax"),["measure-open","--bundle",bundle,"--pid",String(main),"--target-pid",String(pid),"--timeout-ms","8000"],"menu-action.json",requireSuccess:false)
    drain(0.45)
    func placement(_ name: String) throws -> [String:Any] {
        try command(path("menu-ax"),["placement","--bundle",bundle,"--pid",String(main),"--target-pid",String(pid),"--target-executable",codePath],name)
        guard let p = try JSONSerialization.jsonObject(with:Data(contentsOf:URL(fileURLWithPath:path(name)))) as? [String:Any] else { throw Stop("invalid placement receipt") }
        return p
    }
    let p: [String:Any]
    do { p = try placement("placement-after-menu.json") }
    catch {
        if let menuDraft = try? read("afterMenu") { try? capture("02-menu-no-matching-toolbar",nil,draft:menuDraft) }
        throw Stop("menu observation failed (action status \(menuStatus)); no matching toolbar in placement; no action replay")
    }
    guard let actualTarget = p["target"] as? [String:Any], actualTarget["windowID"] as? UInt32 == targetRow.id,
          let bar = p["toolbar"] as? [String:Any], let barID = bar["windowID"] as? UInt32,
          let host = bar["process"] as? [String:Any], let hostPID = host["pid"] as? pid_t,
          epoch(hostPID) > 0,
          NSRunningApplication(processIdentifier:hostPID)?.executableURL?.path == hostPath,
          let r = onscreen().first(where:{ $0.pid == hostPID && $0.id == barID }) else { throw Stop("no matching signed native toolbar") }
    let hostEpoch = epoch(hostPID)
    let menuDraft = try read("afterMenu")
    try need(menuDraft == base && samples["afterMenu"]?["pasteboardChangeCount"] as? Int == samples["beforeMenu"]?["pasteboardChangeCount"] as? Int,
             "menu altered draft or clipboard; no button input")
    try capture("02-after-menu",r,draft:menuDraft)
    try awaitReview("02-after-menu")
    let hostAX = AXUIElementCreateApplication(hostPID)
    AXUIElementSetMessagingTimeout(hostAX,0.3)
    let hosts = ax(hostAX,kAXWindowsAttribute) as? [AXUIElement] ?? []
    let panels = hosts.filter {
        owner($0) == hostPID && str($0,kAXRoleAttribute) == kAXWindowRole &&
            str($0,kAXTitleAttribute) == "OpenDesk · 提示词快捷栏"
    }
    try save("host-window-candidates.json",["hostAXWindows":hosts.count,"promptToolbarAXWindows":panels.count,
            "matchingCGGeometry":panels.contains { match(r,$0) }])
    guard panels.count == 1, let panel = panels.first, match(r,panel) else { throw Stop("no unique native prompt toolbar matched to its CG window") }
    let buttons = try nodes(panel).filter { str($0,kAXRoleAttribute) == "AXButton" }
    let names = buttons.map { e in [kAXTitleAttribute,kAXDescriptionAttribute,kAXHelpAttribute].map { str(e,$0) } }
    // The AppMode button exposes the fixture name and current action. AX may
    // project line breaks in the preview; they are not part of the locator.
    let namePrefix = String(String.UnicodeScalarView(name.unicodeScalars.prefix(24))) + " · 可用时追加，否则复制 · "
    let hits = buttons.indices.filter { i in names[i].contains { $0.hasPrefix(namePrefix) } }
    try save("button-candidates.json",["roles":names,"matchingCount":hits.count])
    guard hits.count == 1, ax(buttons[hits[0]],kAXEnabledAttribute) as? Bool == true,
          let frame = box(buttons[hits[0]]), r.frame.contains(frame) else { throw Stop("no unique enabled AX fixture button") }
    let point = CGPoint(x:frame.midX,y:frame.midY)
    let system = AXUIElementCreateSystemWide()
    func hit() -> Bool {
        var nodeAtPoint: AXUIElement?
        guard AXUIElementCopyElementAtPosition(system,Float(point.x),Float(point.y),&nodeAtPoint) == .success else { return false }
        for _ in 0..<6 {
            guard let e = nodeAtPoint, owner(e) == hostPID else { return false }
            if CFEqual(e,buttons[hits[0]]) { return true }
            nodeAtPoint = node(e,kAXParentAttribute)
        }
        return false
    }
    let buttonDraft = try read("beforeButton")
    drain(0.03)
    try need(!trace.lost && !trace.events.contains { [1,2,3,4,10,11].contains($0["type"] as? UInt32 ?? 0) },"unexpected input before the fixture click")
    try need(buttonDraft == base && hit() && epoch(hostPID) == hostEpoch && !CGEventSource.buttonState(.combinedSessionState,button:.left),"button hit, host or baseline changed")
    guard let src = CGEventSource(stateID:.hidSystemState),
          let down = CGEvent(mouseEventSource:src,mouseType:.leftMouseDown,mouseCursorPosition:point,mouseButton:.left),
          let up = CGEvent(mouseEventSource:src,mouseType:.leftMouseUp,mouseCursorPosition:point,mouseButton:.left) else { throw Stop("could not allocate native click") }
    for e in [down,up] { e.setIntegerValueField(.mouseEventClickState,value:1) }
    try guardTarget()
    try save("button-action.json",["pid":getpid(),"targetPID":pid,"hostPID":hostPID,"windowID":barID,"center":[point.x,point.y],"frame":fixed(frame),"intent":"one native click, no keys"])
    try guardTarget()
    actions["buttonUs"] = now()
    down.post(tap:.cghidEventTap)
    up.post(tap:.cghidEventTap)
    // Let the product finish its bounded readback; collect its real native events.
    drain(6.0)
    let after = try read("afterButton")
    try need(samples["afterButton"]?["draftRedacted"] as? Bool != true,
             "unrecognized draft after click; no capture or replay")
    let pointer = trace.events.filter { [1,2,3,4].contains($0["type"] as? UInt32 ?? 0) }
    let keys = trace.events.filter { [10,11].contains($0["type"] as? UInt32 ?? 0) }
    let returnKeys = keys.filter { [36,76].contains($0["keyCode"] as? Int64 ?? -1) && ($0["unicodeLength"] as? Int ?? 0) == 0 }
    let nativeClick = pointer.count == 2 && pointer.map { $0["type"] as? UInt32 } == [1,2] && pointer.allSatisfy {
        $0["source"] as? Int64 == Int64(getpid()) && $0["target"] as? Int64 == Int64(hostPID)
    }
    let onlyProductKeys = keys.allSatisfy {
        [Int64(main),Int64(hostPID)].contains($0["source"] as? Int64 ?? 0) && $0["target"] as? Int64 == Int64(pid)
    }
    let outside = samples["afterButton"]?["outsideEditorFixtureMatches"] as? Int ?? -1
    let clipboardUnchanged = samples["beforeMenu"]?["pasteboardChangeCount"] as? Int == samples["afterButton"]?["pasteboardChangeCount"] as? Int
    let exact = exactDraft(fixture,after)
    try save("checks.json",["oneWitnessedClick":nativeClick,"returnKeyEvents":returnKeys.count,"allKeysFromCandidate":onlyProductKeys,
                            "eventTraceLost":trace.lost,"outsideEditorFixtureMatches":outside,
                            "rawExactDraft":exact,"clipboardUnchanged":clipboardUnchanged])
    try capture("03-after-button",r,draft:after)
    _ = try placement("placement-after-button.json")
    try need(nativeClick && returnKeys.isEmpty && onlyProductKeys && !trace.lost && outside == 0 && clipboardUnchanged,
             "click attribution, transcript or no-send checks failed; do not replay")
    try need(exact,after.isEmpty ? "native click observed but editor is still empty; do not replay"
                                : "native click observed but editor did not receive the exact fixture; do not replay")
}

do {
    if CommandLine.arguments.dropFirst().elementsEqual(["--check-screen-crop"]) { try checkScreenCrop() }
    else if CommandLine.arguments.dropFirst().elementsEqual(["--check-fixture-text"]) { try checkFixtureText() }
    else { try trial() }
} catch {
    FileHandle.standardError.write(Data(((error as? Stop)?.reason ?? String(describing:error)).appending("\n").utf8))
    exit(1)
}
