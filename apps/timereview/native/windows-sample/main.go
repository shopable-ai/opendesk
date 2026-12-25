//go:build windows || timereview_fixture

// One foreground observation per explicit request. No history or resident process.
package main

import (
	"encoding/json"
	"os"
	"strconv"
	"strings"
)

type scope struct {
	pid  uint32
	hwnd uintptr
}

func parseScope(args []string) (scope, bool) {
	if len(args) == 1 && args[0] == "--foreground" {
		return scope{}, true
	}
	if len(args) != 2 || args[0] != "--window" {
		return scope{}, false
	}
	p, h, found := strings.Cut(args[1], ":")
	pid, pErr := strconv.ParseUint(p, 10, 32)
	hwnd, hErr := strconv.ParseUint(h, 10, 32)
	if !found || pErr != nil || hErr != nil || pid == 0 || hwnd == 0 || p[0] == '0' || h[0] == '0' {
		return scope{}, false
	}
	return scope{uint32(pid), uintptr(hwnd)}, true
}

type result struct {
	State string `json:"state"`
	Name  string `json:"name,omitempty"`
}

func observe(target scope) result {
	// Scoped mode asks only about the supplied HWND's owner. Never look up
	// the foreground program's identity when a different window is active.
	if target.hwnd != 0 && owner(target.hwnd) != target.pid {
		return result{State: "stale"}
	}
	hwnd := foreground()
	if hwnd == 0 || target.hwnd != 0 && hwnd != target.hwnd {
		return result{State: "outside"}
	}
	pid := owner(hwnd)
	if pid == 0 || target.pid != 0 && pid != target.pid {
		return result{State: "unavailable"}
	}
	recent, ok := recentInput()
	if !ok {
		return result{State: "unavailable"}
	}
	if !recent {
		return result{State: "idle"}
	}
	name := application(pid)
	if name == "" || foreground() != hwnd || owner(hwnd) != pid {
		return result{State: "unavailable"}
	}
	switch strings.ToLower(name) {
	case "opendesk-ui-host.exe", "lockapp.exe", "logonui.exe":
		return result{State: "outside"}
	}
	return result{State: "active", Name: name}
}

func main() {
	target, ok := parseScope(os.Args[1:])
	if !ok {
		os.Exit(2)
	}
	if json.NewEncoder(os.Stdout).Encode(observe(target)) != nil {
		os.Exit(1)
	}
}
