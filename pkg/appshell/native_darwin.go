//go:build darwin && cgo

package appshell

/*
#cgo CFLAGS: -x objective-c
#cgo LDFLAGS: -framework Cocoa
#include <stdlib.h>
#include "native_darwin.h"
*/
import "C"

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"unsafe"
)

type darwinNativeHost struct {
	appPackage        *Package
	productMenu       *ProductMenuPolicy
	reopenID          uint64
	linkedPrompt      bool
	promptMenuPackage *Package

	mu           sync.RWMutex
	handler      func(string, string)
	openDocument func(string)
	openURL      func(string)
	started      bool
	ready        bool
	closed       bool
	done         chan struct{}
	doneOnce     sync.Once
}

type darwinReopenNativeHost struct{ *darwinNativeHost }

var darwinReopenGeneration atomic.Uint64

func newPlatformReopenNativeHost(linkedPrompt bool) (NativeHost, error) {
	return &darwinReopenNativeHost{&darwinNativeHost{
		reopenID:     darwinReopenGeneration.Add(1),
		linkedPrompt: linkedPrompt,
		done:         make(chan struct{}),
	}}, nil
}

func (h *darwinReopenNativeHost) configurePromptMenu(appPackage *Package) {
	h.promptMenuPackage = appPackage
}

func (h *darwinReopenNativeHost) promptMenuGeneration() uint64 { return h.reopenID }

func (h *darwinReopenNativeHost) promptMenuEnabled() bool { return h.promptMenuPackage != nil }

func (h *darwinReopenNativeHost) setPromptActionsReady(ready bool) {
	value := C.int(0)
	if ready {
		value = 1
	}
	C.ODAppShellSetPromptActionsReady(C.uint64_t(h.reopenID), value)
}

func (h *darwinReopenNativeHost) dockReopenEnabled() bool { return h.linkedPrompt }

func (h *darwinReopenNativeHost) reopenReady() bool {
	return h.isReopenReady()
}

func (h *darwinNativeHost) isReopenReady() bool {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.started && h.ready && !h.closed
}

var darwinActiveHost struct {
	sync.RWMutex
	host *darwinNativeHost
}

func newPlatformNativeHost(appPackage *Package, policy *ProductMenuPolicy) (NativeHost, error) {
	return &darwinNativeHost{appPackage: appPackage, productMenu: policy, done: make(chan struct{})}, nil
}

func (h *darwinNativeHost) Start(_ context.Context, handler func(string, string)) error {
	if handler == nil {
		return fmt.Errorf("AppKit action handler is required")
	}
	darwinActiveHost.Lock()
	if darwinActiveHost.host != nil {
		darwinActiveHost.Unlock()
		return fmt.Errorf("another AppKit App Shell host is already active")
	}
	darwinActiveHost.host = h
	darwinActiveHost.Unlock()
	h.mu.Lock()
	h.handler = handler
	h.mu.Unlock()
	if err := h.startAppKit(); err != nil {
		darwinActiveHost.Lock()
		if darwinActiveHost.host == h {
			darwinActiveHost.host = nil
		}
		darwinActiveHost.Unlock()
		h.mu.Lock()
		h.handler = nil
		h.mu.Unlock()
		return err
	}
	h.mu.Lock()
	h.started = true
	h.mu.Unlock()
	return nil
}

func (h *darwinNativeHost) startAppKit() error {
	var nativeError *C.char
	if h.reopenID != 0 {
		if C.ODAppShellStartReopen(C.uint64_t(h.reopenID), &nativeError) == 0 {
			return darwinError("register Finder reopen delegate", nativeError)
		}
		if h.promptMenuPackage != nil {
			iconPath, err := resolvePackageFile(h.promptMenuPackage.Root, "icon", "assets/prompt-shortcuts-template.png")
			if err == nil {
				var template bool
				template, err = validateMacOSTrayIcon(iconPath)
				if err == nil && !template {
					err = fmt.Errorf("managed prompt menu requires a template icon")
				}
			}
			if err == nil {
				icon := C.CString(iconPath)
				if C.ODAppShellInstallPromptMenu(C.uint64_t(h.reopenID), icon, &nativeError) == 0 {
					err = darwinError("register managed prompt menu", nativeError)
				}
				C.free(unsafe.Pointer(icon))
			}
			if err != nil {
				log.Printf("[PROMPT_MENU] unavailable; Dock retained: %v", err)
			}
		}
		return nil
	}
	menuJSON, err := json.Marshal(nativeMenuWithProductPolicy(h.appPackage.Manifest, h.productMenu))
	if err != nil {
		return fmt.Errorf("encode AppKit tray menu: %w", err)
	}
	icon := C.CString(h.appPackage.MacOSIconPath)
	iconTemplate := C.int(0)
	if h.appPackage.MacOSIconTemplate {
		iconTemplate = 1
	}
	tooltip := C.CString(h.appPackage.Manifest.Tray.Tooltip)
	menu := C.CString(string(menuJSON))
	defer C.free(unsafe.Pointer(icon))
	defer C.free(unsafe.Pointer(tooltip))
	defer C.free(unsafe.Pointer(menu))

	if C.ODAppShellStart(icon, iconTemplate, tooltip, menu, &nativeError) == 0 {
		return darwinError("create macOS menu bar item", nativeError)
	}
	return nil
}

func (h *darwinNativeHost) Activate(context.Context) error {
	if h.reopenID != 0 {
		if h.linkedPrompt {
			return nil
		} // Menu handoff must preserve the real foreground target.
		if h.isReopenReady() {
			C.ODAppShellActivateReopen(C.uint64_t(h.reopenID))
		}
		return nil
	}
	h.mu.RLock()
	closed := h.closed
	h.mu.RUnlock()
	if closed {
		return ErrTornDown
	}
	C.ODAppShellActivate()
	return nil
}

func (h *darwinNativeHost) SetOpenDocumentHandler(handler func(string)) {
	h.mu.Lock()
	h.openDocument = handler
	h.mu.Unlock()
}

func (h *darwinNativeHost) SetOpenURLHandler(handler func(rawURL string)) {
	h.mu.Lock()
	h.openURL = handler
	h.mu.Unlock()
}

func (h *darwinNativeHost) OpenFlowFiles(ctx context.Context) ([]string, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	var pathsJSON *C.char
	var nativeError *C.char
	if C.ODAppShellPickFlowFiles(&pathsJSON, &nativeError) == 0 {
		return nil, darwinError("open Flow file picker", nativeError)
	}
	if pathsJSON == nil {
		return nil, fmt.Errorf("open Flow file picker: native picker returned no paths")
	}
	defer C.ODAppShellFree(pathsJSON)
	var paths []string
	if err := json.Unmarshal([]byte(C.GoString(pathsJSON)), &paths); err != nil {
		return nil, fmt.Errorf("decode Flow file picker paths: %w", err)
	}
	return paths, nil
}

func (h *darwinNativeHost) ConfirmFlowTrust(ctx context.Context, prompt FlowTrustPrompt) (FlowTrustDecision, error) {
	if err := ctx.Err(); err != nil {
		return FlowTrustCancel, err
	}
	flowID := C.CString(prompt.FlowID)
	name := C.CString(prompt.Name)
	publisherID := C.CString(prompt.PublisherID)
	keyID := C.CString(prompt.PublisherKeyID)
	fingerprint := C.CString(prompt.PublisherFingerprint)
	defer C.free(unsafe.Pointer(flowID))
	defer C.free(unsafe.Pointer(name))
	defer C.free(unsafe.Pointer(publisherID))
	defer C.free(unsafe.Pointer(keyID))
	defer C.free(unsafe.Pointer(fingerprint))
	decision := C.int(0)
	var nativeError *C.char
	if C.ODAppShellConfirmFlowTrust(flowID, name, publisherID, keyID, fingerprint, &decision, &nativeError) == 0 {
		return FlowTrustCancel, darwinError("show Flow trust prompt", nativeError)
	}
	switch int(decision) {
	case 1:
		return FlowTrustFlow, nil
	case 2:
		return FlowTrustPublisher, nil
	default:
		return FlowTrustCancel, nil
	}
}

func (h *darwinNativeHost) ConfirmMarketplaceInstall(ctx context.Context, prompt MarketplaceInstallPrompt) (FlowTrustDecision, error) {
	if err := ctx.Err(); err != nil {
		return FlowTrustCancel, err
	}
	flowID := C.CString(prompt.FlowID)
	releaseID := C.CString(prompt.ReleaseID)
	name := C.CString(prompt.Name)
	version := C.CString(prompt.Version)
	publisherID := C.CString(prompt.PublisherID)
	keyID := C.CString(prompt.PublisherKeyID)
	fingerprint := C.CString(prompt.PublisherFingerprint)
	defer C.free(unsafe.Pointer(flowID))
	defer C.free(unsafe.Pointer(releaseID))
	defer C.free(unsafe.Pointer(name))
	defer C.free(unsafe.Pointer(version))
	defer C.free(unsafe.Pointer(publisherID))
	defer C.free(unsafe.Pointer(keyID))
	defer C.free(unsafe.Pointer(fingerprint))
	verified := C.int(0)
	if prompt.VerifiedPublisher {
		verified = 1
	}
	signature := C.int(0)
	if prompt.SignatureVerified {
		signature = 1
	}
	trustRequired := C.int(0)
	if prompt.TrustRequired {
		trustRequired = 1
	}
	decision := C.int(0)
	var nativeError *C.char
	if C.ODAppShellConfirmMarketplaceInstall(flowID, releaseID, name, version, publisherID, keyID, fingerprint, verified, signature, trustRequired, &decision, &nativeError) == 0 {
		return FlowTrustCancel, darwinError("show Marketplace install confirmation", nativeError)
	}
	switch int(decision) {
	case 1:
		return FlowTrustFlow, nil
	case 2:
		return FlowTrustPublisher, nil
	default:
		return FlowTrustCancel, nil
	}
}

func (h *darwinNativeHost) updateTray(ctx context.Context, patch TrayPatch) error {
	if h.appPackage == nil {
		return ErrTrayUpdateUnsupported
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	var icon, tooltip *C.char
	var iconTemplate C.int
	if patch.Icon != nil {
		relative, err := validateSafeRelativePath("icon", *patch.Icon, true)
		if err != nil {
			return err
		}
		if !strings.EqualFold(filepath.Ext(relative), ".png") {
			return fmt.Errorf("tray icon must reference a .png file")
		}
		path, err := resolvePackageFile(h.appPackage.Root, "icon", relative)
		if err != nil {
			return err
		}
		template, err := validateMacOSTrayIcon(path)
		if err != nil {
			return fmt.Errorf("validate tray icon: %w", err)
		}
		icon = C.CString(path)
		defer C.free(unsafe.Pointer(icon))
		if template {
			iconTemplate = 1
		}
	}
	if patch.Tooltip != nil {
		tooltip = C.CString(*patch.Tooltip)
		defer C.free(unsafe.Pointer(tooltip))
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	var nativeError *C.char
	if C.ODAppShellUpdateTray(icon, iconTemplate, tooltip, &nativeError) == 0 {
		return darwinError("update macOS menu bar item", nativeError)
	}
	return nil
}

func (h *darwinNativeHost) UpdateMenuItem(_ context.Context, id string, patch MenuItemPatch) error {
	itemID := C.CString(id)
	defer C.free(unsafe.Pointer(itemID))
	var label *C.char
	hasLabel := 0
	if patch.Label != nil {
		label = C.CString(*patch.Label)
		defer C.free(unsafe.Pointer(label))
		hasLabel = 1
	}
	enabled, hasEnabled := 0, 0
	if patch.Enabled != nil {
		hasEnabled = 1
		if *patch.Enabled {
			enabled = 1
		}
	}
	visible, hasVisible := 0, 0
	if patch.Visible != nil {
		hasVisible = 1
		if *patch.Visible {
			visible = 1
		}
	}
	var nativeError *C.char
	if C.ODAppShellUpdateMenuItem(itemID, label, C.int(hasLabel), C.int(enabled), C.int(hasEnabled), C.int(visible), C.int(hasVisible), &nativeError) == 0 {
		return darwinError("update macOS menu item", nativeError)
	}
	return nil
}

func (h *darwinNativeHost) replaceMenu(ctx context.Context, items []nativeMenuItem) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	data, err := json.Marshal(items)
	if err != nil {
		return fmt.Errorf("encode AppKit tray menu: %w", err)
	}
	menu := C.CString(string(data))
	defer C.free(unsafe.Pointer(menu))
	var nativeError *C.char
	if C.ODAppShellReplaceMenu(menu, &nativeError) == 0 {
		return darwinError("refresh macOS menu bar menu", nativeError)
	}
	return nil
}

func (h *darwinNativeHost) Teardown(context.Context) error {
	h.doneOnce.Do(func() {
		h.mu.Lock()
		started := h.started
		h.closed = true
		h.ready = false
		h.handler = nil
		h.openDocument = nil
		h.openURL = nil
		h.mu.Unlock()
		darwinActiveHost.Lock()
		if darwinActiveHost.host == h {
			darwinActiveHost.host = nil
		}
		darwinActiveHost.Unlock()
		if started {
			if h.reopenID != 0 {
				C.ODAppShellTeardownReopen(C.uint64_t(h.reopenID))
			} else {
				C.ODAppShellTeardown()
			}
		}
		close(h.done)
	})
	return nil
}

func (h *darwinNativeHost) Wait() { <-h.done }

func (h *darwinNativeHost) RunMain(context.Context) error {
	h.mu.RLock()
	started := h.started
	h.mu.RUnlock()
	if !started {
		return ErrNotStarted
	}
	if h.reopenID != 0 {
		var nativeError *C.char
		if C.ODAppShellRunReopen(C.uint64_t(h.reopenID), &nativeError) == 0 {
			return darwinError("run Finder reopen host", nativeError)
		}
		return nil
	}
	C.ODAppShellRun()
	return nil
}

func darwinError(operation string, nativeError *C.char) error {
	message := "unknown AppKit error"
	if nativeError != nil {
		message = C.GoString(nativeError)
		C.ODAppShellFree(nativeError)
	}
	return fmt.Errorf("%s: %s", operation, message)
}

//export opendeskAppShellDarwinReopenEvent
func opendeskAppShellDarwinReopenEvent(generation C.uint64_t, event C.int) {
	darwinActiveHost.RLock()
	host := darwinActiveHost.host
	darwinActiveHost.RUnlock()
	if host == nil || host.reopenID != uint64(generation) || host.reopenID == 0 {
		return
	}
	host.mu.Lock()
	if host.closed || !host.started {
		host.mu.Unlock()
		return
	}
	switch event {
	case C.ODAppShellReopenReady:
		host.ready = true
	case C.ODAppShellReopenStopped:
		host.ready = false
	}
	handler := host.handler
	ready := host.ready
	host.mu.Unlock()
	if handler == nil {
		return
	}
	switch event {
	case C.ODAppShellReopenLaunched:
		if ready && !host.linkedPrompt {
			handler(ActionOpen, "finder-reopen")
		}
	case C.ODAppShellReopenRequested:
		if ready {
			source := "finder-reopen"
			if host.linkedPrompt {
				source = "dock-reopen"
			}
			handler(ActionOpen, source)
		}
	case C.ODAppShellReopenQuitRequested:
		handler(ActionQuit, "os-quit")
	}
}

//export opendeskAppShellDarwinPromptAction
func opendeskAppShellDarwinPromptAction(generation C.uint64_t, itemID *C.char) {
	darwinActiveHost.RLock()
	host := darwinActiveHost.host
	darwinActiveHost.RUnlock()
	if host == nil || host.reopenID != uint64(generation) || host.promptMenuPackage == nil {
		return
	}
	host.mu.RLock()
	handler, ready := host.handler, host.ready && !host.closed
	host.mu.RUnlock()
	if handler != nil && ready {
		handler(C.GoString(itemID), "tray-menu")
	}
}

//export opendeskAppShellDarwinAction
func opendeskAppShellDarwinAction(itemID *C.char, source *C.char) {
	darwinActiveHost.RLock()
	host := darwinActiveHost.host
	darwinActiveHost.RUnlock()
	if host == nil || host.reopenID != 0 {
		return
	}
	host.mu.RLock()
	handler := host.handler
	closed := host.closed
	host.mu.RUnlock()
	if handler != nil && !closed {
		handler(C.GoString(itemID), C.GoString(source))
	}
}

//export opendeskAppShellDarwinOpenDocument
func opendeskAppShellDarwinOpenDocument(path *C.char) {
	darwinActiveHost.RLock()
	host := darwinActiveHost.host
	darwinActiveHost.RUnlock()
	if host == nil || host.reopenID != 0 {
		return
	}
	host.mu.RLock()
	handler := host.openDocument
	closed := host.closed
	host.mu.RUnlock()
	if handler != nil && !closed {
		handler(C.GoString(path))
	}
}

//export opendeskAppShellDarwinOpenURL
func opendeskAppShellDarwinOpenURL(rawURL *C.char) {
	darwinActiveHost.RLock()
	host := darwinActiveHost.host
	darwinActiveHost.RUnlock()
	if host == nil || host.reopenID != 0 || rawURL == nil {
		return
	}
	host.mu.RLock()
	handler := host.openURL
	closed := host.closed
	host.mu.RUnlock()
	if handler != nil && !closed {
		handler(C.GoString(rawURL))
	}
}
