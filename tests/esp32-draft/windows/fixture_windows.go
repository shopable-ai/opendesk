// OpenDesk's isolated Win32 draft editor and application observer.
package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"syscall"
	"unsafe"
)

const title = "OpenDesk ESP32 Draft Fixture"
const secondTitle = "OpenDesk ESP32 Draft Guard Fixture"
const seed = "预留草稿"
const fixtureVersion = "1.2"
const editorID = 105 // Numeric control ID used by the standard EDIT UIA proxy.
const submitID = 106

var (
	user                 = syscall.NewLazyDLL("user32.dll")
	kernel               = syscall.NewLazyDLL("kernel32.dll")
	imm                  = syscall.NewLazyDLL("imm32.dll")
	createWindow         = user.NewProc("CreateWindowExW")
	send                 = user.NewProc("SendMessageW")
	foreground           = user.NewProc("GetForegroundWindow")
	getFocus             = user.NewProc("GetFocus")
	getLayout            = user.NewProc("GetKeyboardLayout")
	getAsyncKey          = user.NewProc("GetAsyncKeyState")
	getKey               = user.NewProc("GetKeyState")
	defWindow            = user.NewProc("DefWindowProcW")
	callWindow           = user.NewProc("CallWindowProcW")
	getCounter           = kernel.NewProc("QueryPerformanceCounter")
	getContext           = imm.NewProc("ImmGetContext")
	releaseContext       = imm.NewProc("ImmReleaseContext")
	getComposition       = imm.NewProc("ImmGetCompositionStringW")
	win, secondWin       uintptr
	editor, secondEditor *draftEditor
	output, nonce        string
	nextRequest          = 1
	finalRequested       bool
	frequency            int64
	switchRequested      bool
)

type draftEditor struct {
	hwnd, oldProc, submitButton uintptr
	composition                 imeEvents
	enterMessages, focusChanges int
	submissionEvents            []submissionEvent
}

type submissionEvent struct {
	Number      int
	MonotonicNs string
	Control     string
}

type windowClass struct {
	style                                          uint32
	proc                                           uintptr
	classExtra, windowExtra                        int32
	instance, icon, cursor, background, menu, name uintptr
}

type imeEvents struct {
	Active, Error                  bool
	Spelling, LastResult           string
	Starts, Ends, Updates, Commits int
}

type editorState struct {
	Value                                           string
	Selection                                       [2]uint32
	Focused, Editable, LocalConsole, ModifiersClear bool
	Session                                         uint32
	HKL                                             string
	IMMLayout, IMMContext, IMMOpen                  bool
	IMMConversion                                   *uint32
	Composition                                     imeEvents
	EnterMessages, FocusChanges                     int
	SubmitAttempts                                  int
	SubmissionEvents                                []submissionEvent
	Error                                           string
}

func monotonic() uint64 {
	var ticks int64
	ok, _, _ := getCounter.Call(uintptr(unsafe.Pointer(&ticks)))
	if ok == 0 || ticks < 0 {
		return 0
	}
	return uint64(ticks/frequency)*1e9 + uint64(ticks%frequency)*1e9/uint64(frequency)
}

func writeJSON(name string, value any) error {
	data, err := json.Marshal(value)
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(output, "fixture-tmp-")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	_, err = tmp.Write(append(data, '\n'))
	closeErr := tmp.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(tmp.Name(), filepath.Join(output, name))
}

func (edit *draftEditor) read(window uintptr) editorState {
	state := editorState{Composition: edit.composition, EnterMessages: edit.enterMessages, FocusChanges: edit.focusChanges,
		SubmitAttempts: len(edit.submissionEvents), SubmissionEvents: edit.submissionEvents}
	editor := edit.hwnd
	active, _, _ := foreground.Call()
	focused, _, _ := getFocus.Call()
	state.Focused = active == window && focused == editor
	style, _, _ := user.NewProc("GetWindowLongPtrW").Call(editor, ^uintptr(15)) // GWL_STYLE = -16
	enabled, _, _ := user.NewProc("IsWindowEnabled").Call(editor)
	state.Editable = enabled != 0 && style != 0 && style&0x0820 == 0 // ES_READONLY / ES_PASSWORD
	sessionOK, _, _ := kernel.NewProc("ProcessIdToSessionId").Call(uintptr(os.Getpid()), uintptr(unsafe.Pointer(&state.Session)))
	activeSession, _, _ := kernel.NewProc("WTSGetActiveConsoleSessionId").Call()
	state.LocalConsole = sessionOK != 0 && state.Session != 0 && uint32(activeSession) == state.Session
	caps, _, _ := getKey.Call(0x14)
	state.ModifiersClear = caps&1 == 0
	for _, key := range []uintptr{0x10, 0x11, 0x12, 0x5b, 0x5c, 0x14} {
		held, _, _ := getAsyncKey.Call(key)
		state.ModifiersClear = state.ModifiersClear && held&0x8000 == 0
	}
	var buf [256]uint16
	length, _, _ := user.NewProc("GetWindowTextLengthW").Call(editor)
	count, _, _ := user.NewProc("GetWindowTextW").Call(editor, uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)))
	if length != count || count >= uintptr(len(buf)-1) {
		state.Error = "edit_text_unavailable_or_too_long"
	} else {
		state.Value = syscall.UTF16ToString(buf[:count])
	}
	state.Selection = [2]uint32{0xffffffff, 0xffffffff}
	// EM_GETSEL reads the application's own UTF-16 selection.
	send.Call(editor, 0x00b0, uintptr(unsafe.Pointer(&state.Selection[0])), uintptr(unsafe.Pointer(&state.Selection[1])))
	if state.Selection[0] > state.Selection[1] || state.Selection[1] > uint32(count) {
		state.Error = "invalid_edit_selection"
	}
	hkl, _, _ := getLayout.Call(0)
	state.HKL = fmt.Sprintf("0x%08x", uint32(hkl))
	isIME, _, _ := imm.NewProc("ImmIsIME").Call(hkl)
	state.IMMLayout = isIME != 0
	ctx, _, _ := getContext.Call(editor)
	if ctx != 0 {
		state.IMMContext = true
		open, _, _ := imm.NewProc("ImmGetOpenStatus").Call(ctx)
		state.IMMOpen = open != 0
		var conversion, sentence uint32
		ok, _, _ := imm.NewProc("ImmGetConversionStatus").Call(ctx, uintptr(unsafe.Pointer(&conversion)), uintptr(unsafe.Pointer(&sentence)))
		if ok != 0 {
			state.IMMConversion = &conversion
		}
		releaseContext.Call(editor, ctx)
	}
	return state
}

func imeString(hwnd, kind uintptr) (string, bool) {
	ctx, _, _ := getContext.Call(hwnd)
	if ctx == 0 {
		return "", false
	}
	defer releaseContext.Call(hwnd, ctx)
	var buf [256]uint16
	bytes, _, _ := getComposition.Call(ctx, kind, uintptr(unsafe.Pointer(&buf[0])), uintptr(2*len(buf)))
	if int32(bytes) < 0 || bytes%2 != 0 || bytes >= uintptr(2*len(buf)) {
		return "", false
	}
	return syscall.UTF16ToString(buf[:bytes/2]), true
}

func (edit *draftEditor) editProc(hwnd, msg, wParam, lParam uintptr) uintptr {
	composition := &edit.composition
	switch msg {
	case 0x0007, 0x0008, 0x0051: // WM_SETFOCUS / WM_KILLFOCUS / WM_INPUTLANGCHANGE
		edit.focusChanges++
	case 0x010d: // WM_IME_STARTCOMPOSITION
		composition.Active = true
		composition.Spelling = ""
		composition.Starts++
	case 0x010f: // WM_IME_COMPOSITION
		// Read IMM data in the receiving application before forwarding to EDIT.
		for _, item := range []struct {
			flag    uintptr
			dest    *string
			counter *int
		}{
			{0x0008, &composition.Spelling, &composition.Updates},   // GCS_COMPSTR
			{0x0800, &composition.LastResult, &composition.Commits}, // GCS_RESULTSTR
		} {
			if lParam&item.flag == 0 {
				continue
			}
			value, ok := imeString(hwnd, item.flag)
			*item.dest = value
			(*item.counter)++
			composition.Error = composition.Error || !ok || !composition.Active
		}
	case 0x010e: // WM_IME_ENDCOMPOSITION
		composition.Active = false
		composition.Spelling = ""
		composition.Ends++
	case 0x0100, 0x0104, 0x0102: // WM_KEYDOWN / WM_SYSKEYDOWN / WM_CHAR
		if wParam == 0x0d {
			edit.enterMessages++
			return 0
		}
	}
	result, _, _ := callWindow.Call(edit.oldProc, hwnd, msg, wParam, lParam)
	return result
}

func serviceRequest() {
	if secondEditor != nil && !switchRequested {
		if data, err := os.ReadFile(filepath.Join(output, "switch-session.json")); err == nil {
			var request struct{ Nonce string }
			if json.Unmarshal(data, &request) == nil && request.Nonce == nonce {
				switchRequested = true
				user.NewProc("ShowWindow").Call(secondWin, 1)
				user.NewProc("SetForegroundWindow").Call(secondWin)
				user.NewProc("SetFocus").Call(secondEditor.hwnd)
			}
		}
	}
	id := strconv.Itoa(nextRequest)
	if !finalRequested {
		if _, err := os.Stat(filepath.Join(output, "request-final.json")); err == nil {
			id = "final"
		}
	}
	data, err := os.ReadFile(filepath.Join(output, "request-"+id+".json"))
	if err != nil || len(data) > 512 {
		return
	}
	var request struct{ Nonce, ID string }
	if json.Unmarshal(data, &request) != nil || request.Nonce != nonce || request.ID != id {
		return
	}
	if id == "final" {
		finalRequested = true
	} else {
		nextRequest++
	}
	sample := map[string]any{"Nonce": nonce, "Request": request.ID, "PID": os.Getpid(), "Window": win,
		"Editor": editor.hwnd, "MonotonicNs": strconv.FormatUint(monotonic(), 10), "Draft": editor.read(win),
		"Device": discoverDevice(), "Raw": raw}
	if secondEditor != nil {
		sample["Second"] = map[string]any{"Window": secondWin, "Editor": secondEditor.hwnd, "Draft": secondEditor.read(secondWin)}
	}
	if err := writeJSON("sample-"+request.ID+".json", sample); err != nil {
		panic(err)
	}
}

func windowProc(hwnd, msg, wParam, lParam uintptr) uintptr {
	switch msg {
	case 0x0111: // WM_COMMAND / BN_CLICKED
		if wParam == submitID && lParam != 0 {
			edit := editor
			if hwnd == secondWin {
				edit = secondEditor
			}
			if edit != nil && lParam == edit.submitButton {
				edit.submissionEvents = append(edit.submissionEvents, submissionEvent{
					Number: len(edit.submissionEvents) + 1, MonotonicNs: strconv.FormatUint(monotonic(), 10),
					Control: "local_submit_button",
				})
				return 0
			}
		}
	case 0x00ff: // WM_INPUT
		observeRaw(lParam)
	case 0x00fe: // WM_INPUT_DEVICE_CHANGE
		raw.Changes++
	case 0x0113: // WM_TIMER
		serviceRequest()
		return 0
	case 0x0002: // WM_DESTROY
		user.NewProc("PostQuitMessage").Call(0)
		return 0
	}
	result, _, _ := defWindow.Call(hwnd, msg, wParam, lParam)
	return result
}

func addEditor(parent, instance uintptr, value string) *draftEditor {
	label := newWindow("STATIC", "Local draft only. Click the editor to focus it.", 0, 0x50000000,
		24, 20, 530, 26, parent, 104, instance)
	hwnd := newWindow("EDIT", value, 0x200, 0x50010080, 24, 59, 530, 34, parent, editorID, instance)
	button := newWindow("BUTTON", "Simulate submit (local count only)", 0, 0x50010000,
		24, 103, 224, 28, parent, submitID, instance)
	font, _, _ := syscall.NewLazyDLL("gdi32.dll").NewProc("GetStockObject").Call(17) // DEFAULT_GUI_FONT
	send.Call(label, 0x0030, font, 1)
	send.Call(hwnd, 0x0030, font, 1)
	send.Call(button, 0x0030, font, 1)
	send.Call(hwnd, 0x00c5, 128, 0) // EM_LIMITTEXT
	// Both initial strings are BMP characters, so the rune count is the UTF-16 end offset.
	end := uintptr(len([]rune(value)))
	send.Call(hwnd, 0x00b1, end, end) // EM_SETSEL
	editor := &draftEditor{hwnd: hwnd, submitButton: button, submissionEvents: []submissionEvent{}}
	editor.oldProc, _, _ = user.NewProc("SetWindowLongPtrW").Call(hwnd, ^uintptr(3), syscall.NewCallback(editor.editProc))
	if editor.oldProc == 0 {
		panic("edit subclass failed")
	}
	return editor
}

func newWindow(class, label string, exStyle, style, left, top, width, height, parent, id, instance uintptr) uintptr {
	className, _ := syscall.UTF16PtrFromString(class)
	name, _ := syscall.UTF16PtrFromString(label)
	handle, _, _ := createWindow.Call(exStyle, uintptr(unsafe.Pointer(className)), uintptr(unsafe.Pointer(name)), style,
		left, top, width, height, parent, id, instance, 0)
	if handle == 0 {
		panic("CreateWindowExW failed: " + class)
	}
	return handle
}

func main() {
	runtime.LockOSThread()
	if len(os.Args) != 4 || (os.Args[3] != "empty" && os.Args[3] != "seeded" && os.Args[3] != "same-process-focus-loss") {
		panic("usage: draft-fixture.exe <private output directory> <runner nonce> <empty|seeded|same-process-focus-loss>")
	}
	output, nonce = os.Args[1], os.Args[2]
	if !filepath.IsAbs(output) || len(nonce) != 32 {
		panic("invalid runner arguments")
	}
	if ok, _, _ := kernel.NewProc("QueryPerformanceFrequency").Call(uintptr(unsafe.Pointer(&frequency))); ok == 0 || frequency <= 0 {
		panic("QPC unavailable")
	}
	user.NewProc("SetProcessDPIAware").Call()
	instance, _, _ := kernel.NewProc("GetModuleHandleW").Call(0)
	cursor, _, _ := user.NewProc("LoadCursorW").Call(0, 32512)
	const name = "OpenDeskESP32DraftFixtureWindow"
	className, _ := syscall.UTF16PtrFromString(name)
	class := windowClass{proc: syscall.NewCallback(windowProc), instance: instance, cursor: cursor, background: 6, name: uintptr(unsafe.Pointer(className))}
	if atom, _, _ := user.NewProc("RegisterClassW").Call(uintptr(unsafe.Pointer(&class))); atom == 0 {
		panic("RegisterClassW failed")
	}
	runtime.KeepAlive(className)
	win = newWindow(name, title, 0, 0x00ca0000, 0x80000000, 0, 600, 180, 0, 0, instance)
	value := ""
	if os.Args[3] == "seeded" {
		value = seed
	}
	editor = addEditor(win, instance, value)
	if os.Args[3] == "same-process-focus-loss" {
		secondWin = newWindow(name, secondTitle, 0, 0x00ca0000, 0x80000000, 0, 600, 180, 0, 0, instance)
		secondEditor = addEditor(secondWin, instance, seed)
	}
	startRaw()
	user.NewProc("ShowWindow").Call(win, 1)
	user.NewProc("SetFocus").Call(editor.hwnd)
	if timer, _, _ := user.NewProc("SetTimer").Call(win, 1, 25, 0); timer == 0 {
		panic("SetTimer failed")
	}
	if err := writeJSON("ready.json", map[string]any{"Nonce": nonce, "PID": os.Getpid(), "Window": win,
		"Editor": editor.hwnd, "AutomationId": strconv.Itoa(editorID), "Title": title, "Version": fixtureVersion}); err != nil {
		panic(err)
	}
	var message struct {
		Window         uintptr
		Message        uint32
		WParam, LParam uintptr
		Time           uint32
		Point          [2]int32
		Private        uint32
	}
	getMessage := user.NewProc("GetMessageW")
	translate := user.NewProc("TranslateMessage")
	dispatch := user.NewProc("DispatchMessageW")
	for {
		ret, _, _ := getMessage.Call(uintptr(unsafe.Pointer(&message)), 0, 0, 0)
		if int32(ret) == -1 {
			panic("GetMessageW failed")
		}
		if ret == 0 {
			break
		}
		translate.Call(uintptr(unsafe.Pointer(&message)))
		dispatch.Call(uintptr(unsafe.Pointer(&message)))
	}
}
