//go:build darwin && cgo

package autostart

/*
#cgo LDFLAGS: -framework Foundation -framework AppKit -framework ServiceManagement
#include <stdlib.h>
int timereview_legacy_login_status(const char *path);
int timereview_open_login_items(const char *uri);
int timereview_dialog_frontmost_pid(void);
void timereview_remember_dialog_focus(pid_t frontmost);
void timereview_restore_dialog_focus(pid_t frontmost);
*/
import "C"

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"time"
	"unsafe"
)

func systemSupported() bool { return true }

func DialogFrontmostPID() int { return int(C.timereview_dialog_frontmost_pid()) }

func RememberDialogFocus(pid int) { C.timereview_remember_dialog_focus(C.pid_t(pid)) }

func RestoreDialogFocus(pid int) { C.timereview_restore_dialog_focus(C.pid_t(pid)) }

func guiDomain() string { return "gui/" + strconv.Itoa(os.Getuid()) }

type launchctlRunner func(...string) ([]byte, error)

func runLaunchctl(args ...string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	data, err := exec.CommandContext(ctx, "/bin/launchctl", args...).CombinedOutput()
	if ctx.Err() != nil {
		err = ctx.Err()
	}
	if err != nil {
		err = fmt.Errorf("launchctl %s: %w: %s", args[0], err, strings.TrimSpace(string(data)))
	}
	return data, err
}

func legacyAuthorization(path string) string {
	p := C.CString(path)
	defer C.free(unsafe.Pointer(p))
	switch C.timereview_legacy_login_status(p) {
	case -1:
		return "unavailable"
	case 0:
		return "not-registered"
	case 1:
		return "enabled"
	case 2:
		return "requires-approval"
	case 3:
		return "not-found"
	default:
		return "unknown"
	}
}

func launchctlDisabled(data []byte, label string) (bool, error) {
	block := strings.TrimSpace(string(data))
	if !strings.HasPrefix(block, "disabled services = {") || !strings.HasSuffix(block, "}") {
		return false, errors.New("unrecognized launchctl disabled services response")
	}
	for _, line := range strings.Split(block, "\n") {
		name, value, ok := strings.Cut(line, "=>")
		if !ok || strings.TrimSpace(name) != strconv.Quote(label) {
			continue
		}
		switch strings.TrimSpace(value) {
		case "true", "disabled":
			return true, nil
		case "false", "enabled":
			return false, nil
		default:
			return false, fmt.Errorf("unrecognized launchctl state for %q: %s", label, value)
		}
	}
	return false, nil
}

func observeSystem(path, label string) (registration, error) {
	return observeRegistration(label, legacyAuthorization(path), runLaunchctl)
}

func observeRegistration(label, authorization string, run launchctlRunner) (registration, error) {
	r := registration{authorization: authorization}
	if authorization == "unknown" {
		return r, errors.New("cannot query macOS login item authorization")
	}
	domain := guiDomain()
	data, err := run("print-disabled", domain)
	if err != nil {
		return r, err
	}
	r.disabled, err = launchctlDisabled(data, label)
	if err != nil {
		return r, err
	}
	data, err = run("print", domain+"/"+label)
	if err == nil {
		r.loaded = true
	} else if strings.Contains(string(data), "Could not find service") {
		err = nil
	}
	return r, err
}

func enableSystem(path, label string, before registration) error {
	return enableRegistration(path, label, before, runLaunchctl, observeSystem)
}

func enableRegistration(path, label string, before registration, run launchctlRunner, observe func(string, string) (registration, error)) error {
	switch before.authorization {
	case "", "unknown":
		return errors.New("cannot enable login item without its authorization status")
	case "requires-approval":
		return nil
	}
	domain := guiDomain()
	if before.disabled {
		if _, err := run("enable", domain+"/"+label); err != nil {
			return err
		}
	}
	if before.loaded {
		return nil
	}
	_, bootstrapErr := run("bootstrap", domain, path)
	// Background Task Management may publish consent after bootstrap returns,
	// including when launchctl reports a failure pending user approval.
	deadline := time.Now().Add(2 * time.Second)
	for {
		after, err := observe(path, label)
		if err != nil {
			return errors.Join(bootstrapErr, err)
		}
		if after.authorization == "requires-approval" {
			return nil
		}
		if after.disabled {
			return errors.Join(bootstrapErr, errors.New("login item remains disabled"))
		}
		pending := after.authorization == "not-found" || after.authorization == "not-registered"
		if !pending || !time.Now().Before(deadline) {
			if after.loaded {
				return nil
			}
			if bootstrapErr != nil {
				return bootstrapErr
			}
			return fmt.Errorf("login item was not loaded after bootstrap (authorization %s)", after.authorization)
		}
		time.Sleep(100 * time.Millisecond)
	}
}

func disableSystem(label string) error {
	_, err := runLaunchctl("disable", guiDomain()+"/"+label)
	return err
}

func openSystemSettings() error {
	uri := C.CString("x-apple.systempreferences:com.apple.LoginItems-Settings.extension")
	defer C.free(unsafe.Pointer(uri))
	switch result := C.timereview_open_login_items(uri); result {
	case 1:
		return nil
	case 0:
		return errors.New("NSWorkspace refused to open Login Items settings")
	case -1:
		return errors.New("NSWorkspace raised an exception opening Login Items settings")
	case -2:
		return errors.New("invalid Login Items settings URL")
	default:
		return fmt.Errorf("unexpected NSWorkspace Login Items result: %d", result)
	}
}
