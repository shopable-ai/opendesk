//go:build timereview_fixture

// This build has no desktop backend. Panic if the sampler attempts to query
// the unselected window or asks for metadata when it should have stopped.
package main

import (
	"encoding/json"
	"os"
)

var fixture struct {
	Foreground uintptr
	Selected   uintptr
	PID        uint32
	Idle       bool
	InputError bool
	Name       string
	Switch     bool
}

func init() {
	if err := json.NewDecoder(os.Stdin).Decode(&fixture); err != nil {
		os.Exit(1)
	}
}

func foreground() uintptr { return fixture.Foreground }

func owner(hwnd uintptr) uint32 {
	if hwnd != fixture.Selected {
		panic("unselected window")
	}
	return fixture.PID
}

func recentInput() (bool, bool) {
	if fixture.Foreground != fixture.Selected {
		panic("unselected window")
	}
	return !fixture.Idle, !fixture.InputError
}

func application(pid uint32) string {
	if pid != fixture.PID || fixture.Idle || fixture.InputError {
		panic("unexpected application lookup")
	}
	if fixture.Switch {
		fixture.Foreground++
	}
	return fixture.Name
}
