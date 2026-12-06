//go:build !darwin || !cgo

package autostart

import "errors"

func systemSupported() bool { return false }

func DialogFrontmostPID() int { return 0 }

func RememberDialogFocus(int) {}

func RestoreDialogFocus(int) {}

func observeSystem(path, label string) (registration, error) {
	return registration{authorization: "unavailable"}, errors.ErrUnsupported
}

func enableSystem(path, label string, before registration) error { return errors.ErrUnsupported }

func disableSystem(label string) error { return errors.ErrUnsupported }

func openSystemSettings() error { return errors.ErrUnsupported }
