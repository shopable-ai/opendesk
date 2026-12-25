//go:build windows

package automation

import (
	"errors"
	"runtime"

	"github.com/atotto/clipboard"
	"github.com/lxn/win"
)

func readClipboardText() (string, error) {
	// ReadAll reports a native error for a missing text representation. Check
	// absence under the clipboard lock so a busy clipboard still reports failure.
	if !win.IsClipboardFormatAvailable(win.CF_UNICODETEXT) {
		runtime.LockOSThread()
		defer runtime.UnlockOSThread()
		if !win.OpenClipboard(0) {
			return "", errors.New("clipboard is unavailable")
		}
		available := win.IsClipboardFormatAvailable(win.CF_UNICODETEXT)
		if !win.CloseClipboard() {
			return "", errors.New("could not close clipboard")
		}
		if !available {
			return "", nil
		}
	}
	return clipboard.ReadAll()
}

func clearClipboardText() error {
	// Writing an empty UTF-16 string still advertises CF_UNICODETEXT. Clear
	// must instead remove every representation on the opening thread.
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if !win.OpenClipboard(0) {
		return errors.New("clipboard is unavailable")
	}
	cleared := win.EmptyClipboard()
	if !win.CloseClipboard() {
		return errors.New("could not close clipboard")
	}
	if !cleared {
		return errors.New("could not empty clipboard")
	}
	return nil
}
