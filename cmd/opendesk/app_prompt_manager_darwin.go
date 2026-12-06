//go:build darwin && cgo

package main

/*
#cgo LDFLAGS: -framework CoreFoundation -framework CoreServices -framework Security
#include <CoreFoundation/CoreFoundation.h>
#include <CoreServices/CoreServices.h>
#include <Security/Security.h>
#include <libproc.h>
#include <stdlib.h>
#include <string.h>

static int odPromptCheckRegistration(const char *path, const char *bundleID) {
    CFStringRef identifier = CFStringCreateWithCString(NULL, bundleID, kCFStringEncodingUTF8);
    if (!identifier) return 0;
    CFArrayRef matches = LSCopyApplicationURLsForBundleIdentifier(identifier, NULL);
    CFRelease(identifier);
    if (!matches) return 0;

    int registered = 0;
    if (CFArrayGetCount(matches) == 1) {
        UInt8 actual[PROC_PIDPATHINFO_MAXSIZE];
        CFURLRef url = (CFURLRef)CFArrayGetValueAtIndex(matches, 0);
        registered = CFURLGetFileSystemRepresentation(url, true, actual, sizeof(actual)) &&
            strcmp((const char *)actual, path) == 0;
    }
    CFRelease(matches);
    return registered;
}

static int odPromptCheckSignature(const char *path, const char *expression, int pid) {
    CFStringRef text = CFStringCreateWithCString(NULL, expression, kCFStringEncodingUTF8);
    if (!text) return 0;
    SecRequirementRef requirement = NULL;
    OSStatus status = SecRequirementCreateWithString(text, kSecCSDefaultFlags, &requirement);
    CFRelease(text);
    if (status != errSecSuccess) return 0;
    if (pid != 0) {
        char actual[PROC_PIDPATHINFO_MAXSIZE];
        if (proc_pidpath(pid, actual, sizeof(actual)) <= 0 || strcmp(actual, path) != 0) {
            CFRelease(requirement);
            return 0;
        }
        SecCodeRef code = NULL;
        CFNumberRef number = CFNumberCreate(NULL, kCFNumberIntType, &pid);
        if (!number) {
            CFRelease(requirement);
            return 0;
        }
        const void *keys[] = {kSecGuestAttributePid};
        const void *values[] = {number};
        CFDictionaryRef attributes = CFDictionaryCreate(NULL, keys, values, 1,
            &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
        status = attributes ? SecCodeCopyGuestWithAttributes(NULL, attributes, kSecCSDefaultFlags, &code) : errSecParam;
        if (status == errSecSuccess) status = SecCodeCheckValidity(code, kSecCSDefaultFlags, requirement);
        if (code) CFRelease(code);
        if (attributes) CFRelease(attributes);
        CFRelease(number);
    } else {
        CFURLRef url = CFURLCreateFromFileSystemRepresentation(NULL, (const UInt8 *)path, strlen(path), true);
        SecStaticCodeRef code = NULL;
        status = url ? SecStaticCodeCreateWithPath(url, kSecCSDefaultFlags, &code) : errSecParam;
        if (status == errSecSuccess) {
            SecCSFlags flags = kSecCSStrictValidate | kSecCSCheckAllArchitectures | kSecCSCheckNestedCode;
            status = SecStaticCodeCheckValidity(code, flags, requirement);
            SecRequirementRef designated = NULL;
            if (status == errSecSuccess) status = SecCodeCopyDesignatedRequirement(code, kSecCSDefaultFlags, &designated);
            if (status == errSecSuccess) status = SecStaticCodeCheckValidity(code, flags, designated);
            if (designated) CFRelease(designated);
        }
        if (code) CFRelease(code);
        if (url) CFRelease(url);
    }
    CFRelease(requirement);
    return status == errSecSuccess;
}
*/
import "C"

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"os"
	"os/user"
	"path/filepath"
	"strings"
	"unsafe"

	"opendesk/pkg/appshell"
)

const promptManagerBundleID = "com.opendesk.prompt-shortcuts.dev"

var bundledPromptManagerEntrySHA256 string
var bundledPromptManagerSources string

func readPinnedPromptManagerSources(root string) map[string]string {
	pin, err := hex.DecodeString(bundledPromptManagerSources)
	if err != nil || len(pin) != sha256.Size {
		return nil
	}
	names, err := os.ReadDir(root) // ReadDir returns names sorted byte-wise.
	if err != nil {
		return nil
	}
	manifest := sha256.New()
	sources := make(map[string]string)
	for _, file := range names {
		name := file.Name()
		if filepath.Ext(name) != ".js" {
			continue
		}
		if !file.Type().IsRegular() || strings.ContainsAny(name, ":\n\r") {
			return nil
		}
		source, err := os.ReadFile(filepath.Join(root, name))
		if err != nil {
			return nil
		}
		digest := sha256.Sum256(source)
		_, _ = manifest.Write([]byte(name + ":" + hex.EncodeToString(digest[:]) + "\n"))
		sources[name] = string(source)
	}
	if !bytes.Equal(manifest.Sum(nil), pin) {
		return nil
	}
	return sources
}

func trustedStandalonePromptManager(config *Config, app *appshell.Package) *promptManagerOwner {
	leaf, err := hex.DecodeString(bundledPromptManagerSigningLeaf)
	if err != nil || len(leaf) != 20 || !config.bundledAppMode || config.CustomUIHostPath != "" ||
		app.Manifest.ID != promptManagerBundleID || app.Manifest.Tray.Enabled || !app.Manifest.SingleInstance ||
		app.Manifest.Window.MainID != "promptToolbar" || app.Manifest.Window.CloseBehavior != "quit" {
		return nil
	}
	entryPin, err := hex.DecodeString(bundledPromptManagerEntrySHA256)
	if err != nil || len(entryPin) != sha256.Size {
		return nil
	}
	executable, err := os.Executable()
	if err != nil {
		return nil
	}
	executable, err = filepath.EvalSymlinks(executable)
	if err != nil || filepath.Base(executable) != "opendesk" {
		return nil
	}
	contents := filepath.Dir(filepath.Dir(executable))
	bundle := filepath.Dir(contents)
	root := filepath.Join(contents, "Resources", "AppMode")
	if filepath.Ext(bundle) != ".app" || executable != filepath.Join(contents, "MacOS", "opendesk") ||
		app.Root != root || app.EntryPath != filepath.Join(root, "app-mode.js") ||
		!checkPromptRegistration(bundle, promptManagerBundleID) {
		return nil
	}
	uiBundle := filepath.Join(contents, "Helpers", "OpenDesk UI.app")
	uiExecutable := filepath.Join(uiBundle, "Contents", "MacOS", "opendesk-ui-host")
	for _, path := range []string{root, app.EntryPath, uiExecutable} {
		if canonical, err := filepath.EvalSymlinks(path); err != nil || path != canonical {
			return nil
		}
	}
	requirement := func(id string) string {
		return `identifier "` + id + `" and certificate leaf = H"` + bundledPromptManagerSigningLeaf + `"`
	}
	mainRequirement, uiRequirement := requirement(promptManagerBundleID), requirement(promptManagerBundleID+".ui-host")
	if !checkPromptSignature(executable, mainRequirement, os.Getpid()) ||
		!checkPromptSignature(bundle, mainRequirement, 0) || !checkPromptSignature(uiBundle, uiRequirement, 0) {
		return nil
	}
	sources := readPinnedPromptManagerSources(root)
	entry := []byte(sources["app-mode.js"])
	digest := sha256.Sum256(entry)
	if len(entry) == 0 || !bytes.Equal(digest[:], entryPin) {
		return nil
	}
	owner, err := user.Current()
	if err != nil || !filepath.IsAbs(owner.HomeDir) {
		return nil
	}
	parent := filepath.Join(owner.HomeDir, "Library", "Application Support")
	if canonical, err := filepath.EvalSymlinks(parent); err != nil || canonical != parent {
		return nil
	}
	return &promptManagerOwner{
		entry:       entry,
		sources:     sources,
		libraryPath: filepath.Join(parent, promptManagerBundleID), uiHostPath: uiExecutable,
		verifyUIHost: func(path string, pid int) error {
			if path != uiExecutable || pid <= 0 || !checkPromptSignature(path, uiRequirement, pid) {
				return errors.New("standalone editor UI host identity mismatch")
			}
			return nil
		},
	}
}

func checkPromptRegistration(path, bundleID string) bool {
	name := C.CString(path)
	identifier := C.CString(bundleID)
	defer C.free(unsafe.Pointer(name))
	defer C.free(unsafe.Pointer(identifier))
	return C.odPromptCheckRegistration(name, identifier) != 0
}

func checkPromptSignature(path, requirement string, pid int) bool {
	name := C.CString(path)
	check := C.CString(requirement)
	defer C.free(unsafe.Pointer(name))
	defer C.free(unsafe.Pointer(check))
	return C.odPromptCheckSignature(name, check, C.int(pid)) != 0
}
