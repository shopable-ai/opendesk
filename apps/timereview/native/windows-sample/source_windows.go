//go:build windows && !timereview_fixture

package main

import (
	"path/filepath"
	"unsafe"

	"golang.org/x/sys/windows"
)

func foreground() uintptr { return uintptr(windows.GetForegroundWindow()) }

func owner(hwnd uintptr) uint32 {
	var pid uint32
	if _, err := windows.GetWindowThreadProcessId(windows.HWND(hwnd), &pid); err != nil {
		return 0
	}
	return pid
}

var lastInput = windows.NewLazySystemDLL("user32.dll").NewProc("GetLastInputInfo")

func recentInput() (bool, bool) {
	// Only compare the system's last-input tick. Never inspect the event.
	var info struct{ Size, Tick uint32 }
	info.Size = uint32(unsafe.Sizeof(info))
	ok, _, _ := lastInput.Call(uintptr(unsafe.Pointer(&info)))
	return uint32(windows.DurationSinceBoot().Milliseconds())-info.Tick < 30000, ok != 0
}

func application(pid uint32) string {
	proc, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
	if err != nil {
		return ""
	}
	defer windows.CloseHandle(proc)
	// Only the basename leaves this function. No access to process memory,
	// command line, window title, UI content or icons is needed.
	var image [32768]uint16
	n := uint32(len(image))
	if windows.QueryFullProcessImageName(proc, 0, &image[0], &n) != nil || n == 0 {
		return ""
	}
	return filepath.Base(windows.UTF16ToString(image[:n]))
}
