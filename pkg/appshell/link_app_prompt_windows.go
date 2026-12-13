//go:build windows

package appshell

import (
	"context"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"unsafe"

	"github.com/lxn/win"
	"golang.org/x/sys/windows"
)

const (
	linkAppOK        = 1 // IDOK and IDCANCEL are used by the dialog manager.
	linkAppCancel    = 2
	linkAppInput     = 102
	linkAppCancelMsg = 0x8000 // WM_APP on the private dialog window.
	linkAppNoPrefix  = 0x0080 // SS_NOPREFIX: render literal ampersands in the label.
)

var (
	linkAppUser32                  = windows.NewLazySystemDLL("user32.dll")
	linkAppDialogBoxIndirectParamW = linkAppUser32.NewProc("DialogBoxIndirectParamW")
	linkAppGetWindowTextLengthW    = linkAppUser32.NewProc("GetWindowTextLengthW")
	linkAppGetDlgItemTextW         = linkAppUser32.NewProc("GetDlgItemTextW")
	linkAppDialogCallback          = syscall.NewCallback(linkAppDialogProc)
	linkAppDialogs                 sync.Map // OS thread ID -> *windowsLinkAppDialog
)

type windowsLinkAppDialog struct {
	ctx           context.Context
	hasInput      bool
	defaultCancel bool
	value         string // Written and consumed on the dialog thread.

	mu   sync.Mutex // Protects the window handle used by the cancellation callback.
	hwnd win.HWND
}

// PromptLinkApp shows a native modal dialog on the calling goroutine's locked
// OS thread. The tray thread stays free to process messages.
func PromptLinkApp(ctx context.Context, prompt LinkAppPrompt) (value string, accepted bool) {
	if ctx.Err() != nil {
		return "", false
	}
	template := linkAppDialogTemplate(prompt)
	dialog := &windowsLinkAppDialog{ctx: ctx, hasInput: prompt.InputLabel != "", defaultCancel: prompt.DefaultCancel && prompt.Cancel != ""}
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	thread := win.GetCurrentThreadId()
	linkAppDialogs.Store(thread, dialog)
	defer linkAppDialogs.Delete(thread)
	stopCancel := context.AfterFunc(ctx, func() {
		dialog.mu.Lock()
		defer dialog.mu.Unlock()
		if dialog.hwnd != 0 {
			win.PostMessage(dialog.hwnd, linkAppCancelMsg, 0, 0)
		}
	})
	defer stopCancel()
	result, _, _ := linkAppDialogBoxIndirectParamW.Call(
		uintptr(win.GetModuleHandle(nil)), uintptr(unsafe.Pointer(&template[0])), 0, linkAppDialogCallback, 0,
	)
	if result != linkAppOK || ctx.Err() != nil {
		return "", false
	}
	return dialog.value, true
}

func linkAppDialogProc(hwnd win.HWND, msg uint32, wParam, _ uintptr) uintptr {
	state, ok := linkAppDialogs.Load(win.GetCurrentThreadId())
	if !ok {
		return 0
	}
	dialog := state.(*windowsLinkAppDialog)
	switch msg {
	case win.WM_INITDIALOG:
		dialog.mu.Lock()
		dialog.hwnd = hwnd
		dialog.mu.Unlock()
		if dialog.ctx.Err() != nil {
			dialog.end(hwnd, linkAppCancel)
			return 1
		}
		focus := int32(linkAppOK)
		if dialog.hasInput {
			focus = linkAppInput
		} else if dialog.defaultCancel {
			focus = linkAppCancel
		}
		win.SetFocus(win.GetDlgItem(hwnd, focus))
		return 0 // We assigned focus explicitly.
	case win.WM_COMMAND:
		// BN_CLICKED is zero; ignore edit change/focus notifications.
		if wParam == linkAppOK && dialog.ctx.Err() == nil {
			if dialog.hasInput {
				length, _, _ := linkAppGetWindowTextLengthW.Call(uintptr(win.GetDlgItem(hwnd, linkAppInput)))
				buf := make([]uint16, length+1)
				n, _, _ := linkAppGetDlgItemTextW.Call(uintptr(hwnd), linkAppInput, uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)))
				dialog.value = syscall.UTF16ToString(buf[:n])
			}
			dialog.end(hwnd, linkAppOK)
			return 1
		}
		if wParam == linkAppCancel || wParam == linkAppOK {
			dialog.end(hwnd, linkAppCancel)
			return 1
		}
	case win.WM_CLOSE, linkAppCancelMsg:
		dialog.end(hwnd, linkAppCancel)
		return 1
	case win.WM_NCDESTROY:
		dialog.clearWindow()
	}
	return 0
}

func (dialog *windowsLinkAppDialog) end(hwnd win.HWND, result int) {
	dialog.clearWindow()
	win.EndDialog(hwnd, result)
}

func (dialog *windowsLinkAppDialog) clearWindow() {
	dialog.mu.Lock()
	dialog.hwnd = 0
	dialog.mu.Unlock()
}

// linkAppDialogTemplate builds a standard Win32 DLGTEMPLATE with native
// controls. The body stays selectable and scrollable, even for long notices.
func linkAppDialogTemplate(prompt LinkAppPrompt) []uint16 {
	const (
		buttonClass = 0x80
		editClass   = 0x81
		staticClass = 0x82
		width       = 300
		margin      = 10
		buttonWidth = 94
	)
	buttonY, count := margin, 1
	if prompt.Body != "" {
		buttonY += 76
		count++
	}
	if prompt.InputLabel != "" {
		buttonY += 38
		count += 2
	}
	if prompt.Cancel != "" {
		count++
	}
	style := uint32(win.WS_POPUP | win.WS_CAPTION | win.WS_SYSMENU | win.DS_MODALFRAME | win.DS_SETFONT | win.DS_CENTER | win.DS_SETFOREGROUND)
	template := []uint16{uint16(style), uint16(style >> 16), 0, 0, uint16(count), 0, 0, width, uint16(buttonY + 28), 0, 0}
	appendText := func(s string) {
		template = append(template, syscall.StringToUTF16(strings.ReplaceAll(s, "\x00", "\uFFFD"))...)
	}
	appendText(prompt.Title)
	template = append(template, 9) // DS_SETFONT point size.
	appendText("Segoe UI")
	addControl := func(class, id uint16, style, exStyle uint32, x, y, w, h int, text string) {
		// Each DLGITEMTEMPLATE begins on a DWORD boundary.
		if len(template)%2 != 0 {
			template = append(template, 0)
		}
		style |= win.WS_CHILD | win.WS_VISIBLE
		template = append(template, uint16(style), uint16(style>>16), uint16(exStyle), uint16(exStyle>>16),
			uint16(x), uint16(y), uint16(w), uint16(h), id, 0xffff, class)
		appendText(text)
		template = append(template, 0) // No control creation data.
	}
	y := margin
	if prompt.Body != "" {
		body := strings.ReplaceAll(strings.ReplaceAll(prompt.Body, "\r\n", "\n"), "\n", "\r\n")
		addControl(editClass, 100, win.WS_TABSTOP|win.WS_VSCROLL|win.ES_MULTILINE|win.ES_AUTOVSCROLL|win.ES_READONLY,
			0, margin, y, width-2*margin, 68, body)
		y += 76
	}
	if prompt.InputLabel != "" {
		addControl(staticClass, 101, linkAppNoPrefix, 0, margin, y, width-2*margin, 15, prompt.InputLabel)
		addControl(editClass, linkAppInput, win.WS_TABSTOP|win.ES_AUTOHSCROLL, win.WS_EX_CLIENTEDGE, margin, y+17, width-2*margin, 14, "")
	}
	x := width - margin - buttonWidth
	if prompt.Cancel != "" {
		x -= buttonWidth + 6
	}
	accept := prompt.Accept
	if accept == "" {
		accept = "OK"
	}
	acceptStyle, cancelStyle := uint32(win.BS_DEFPUSHBUTTON), uint32(win.BS_PUSHBUTTON)
	if prompt.DefaultCancel && prompt.Cancel != "" {
		acceptStyle, cancelStyle = cancelStyle, acceptStyle
	}
	addControl(buttonClass, linkAppOK, win.WS_TABSTOP|acceptStyle, 0, x, buttonY, buttonWidth, 18, strings.ReplaceAll(accept, "&", "&&"))
	if prompt.Cancel != "" {
		addControl(buttonClass, linkAppCancel, win.WS_TABSTOP|cancelStyle, 0, x+buttonWidth+6, buttonY, buttonWidth, 18,
			strings.ReplaceAll(prompt.Cancel, "&", "&&"))
	}
	return template
}

func PromptAppStartup(ctx context.Context, prompt LinkAppPrompt) (string, bool) {
	return PromptLinkApp(ctx, prompt)
}
