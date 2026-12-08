package main

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"opendesk/pkg/appshell"
	"opendesk/pkg/nativeextension"
)

// The distribution build sets this on the GUI entry. It grants the ability to
// ask for consent, never permission to start an extension.
var windowsDesktopEntry string

// Source distributions built with an App package require that payload even
// when the app-mode directory is missing from the extracted distribution.
var windowsDesktopAppRequired string

func expectedWindowsDesktopApp() string {
	if runtime.GOOS != "windows" || windowsDesktopEntry != "1" {
		return ""
	}
	executable, err := os.Executable()
	if err != nil {
		return ""
	}
	root := filepath.Dir(executable)
	return windowsDesktopAppPath(root, windowsDesktopAppRequired == "1")
}

func windowsDesktopAppPath(root string, required bool) string {
	app := filepath.Join(root, "app-mode")
	if required {
		return app
	}
	if _, err := os.Lstat(filepath.Join(root, "app-build-provenance.json")); !errors.Is(err, os.ErrNotExist) {
		return app
	}
	if _, err := os.Lstat(app); !errors.Is(err, os.ErrNotExist) {
		return app
	}
	return ""
}

var errPrivateAppNativeDeclined = errors.New("APP_NATIVE_EXTENSIONS_UNAUTHORIZED: native code permission was declined")

func privateAppInstanceManifest(app *appshell.Package, entry []byte) appshell.Manifest {
	if app.NativeExtensions == nil {
		return app.Manifest
	}
	// Only the same root and the same loaded App snapshot may reuse consent.
	snapshot, _ := json.Marshal(app.Manifest)
	scope := fmt.Sprintf("%s\x00%s\x00%x\x00%x", app.NativeExtensions.AppRootIdentity(), strings.ToLower(app.Root), sha256.Sum256(snapshot), sha256.Sum256(entry))
	return app.Manifest.WithPrivateInstanceScope(scope)
}

func portableNativeExtensionLaunch(config *Config) bool {
	return runtime.GOOS == "windows" && windowsDesktopEntry == "1" && config.bundledAppMode && len(commandLineArgs()) == 0
}

func showPortableAppError(config *Config, err error) {
	if !portableNativeExtensionLaunch(config) || errors.Is(err, errPrivateAppNativeDeclined) {
		return
	}
	appshell.PromptLinkApp(context.Background(), appshell.LinkAppPrompt{
		Title: "OpenDesk App could not start", Body: err.Error(), Accept: "Close",
	})
}

func checkAppNativeExtensionEntry(config *Config, app *appshell.Package) error {
	if app.NativeExtensions == nil {
		if config.AllowAppNativeExtensions {
			return errors.New("APP_NATIVE_EXTENSIONS_UNDECLARED: -allow-app-native-extensions requires a non-empty nativeExtensions declaration")
		}
		return nil
	}
	if runtime.GOOS != "windows" || runtime.GOARCH != "amd64" {
		return errors.New("APP_NATIVE_EXTENSIONS_UNSUPPORTED: private Native Extensions require Windows x64")
	}
	if config.AllowAppNativeExtensions && !config.bundledAppMode {
		return nil
	}
	if portableNativeExtensionLaunch(config) {
		executable, err := os.Executable()
		if err != nil {
			return err
		}
		root := filepath.Join(filepath.Dir(executable), "app-mode")
		if samePath(app.Root, root) {
			return nil
		}
		return errors.New("APP_NATIVE_EXTENSIONS_UNAUTHORIZED: the portable app-mode directory must be beside the desktop executable")
	}
	return errors.New("APP_NATIVE_EXTENSIONS_UNAUTHORIZED: use explicit -app with -allow-app-native-extensions or open the Windows portable desktop entry")
}

func authorizeAppNativeExtensions(ctx context.Context, config *Config, app *appshell.Package, content []byte) (*nativeextension.Registry, error) {
	if app.NativeExtensions == nil {
		return nil, nil
	}
	registry, err := nativeextension.DiscoverForApp(nativeextension.DiscoveryOptions{}, app.NativeExtensions)
	if err != nil {
		return nil, err
	}
	if config.AllowAppNativeExtensions {
		return registry, nil
	}
	var body strings.Builder
	fmt.Fprintf(&body, "Allow this app to run native code with your Windows account permissions? Only continue if you trust the package source.\n\nApp: %s %s\nDirectory: %q\nEntry SHA-256: %x\n", app.Manifest.ID, app.Manifest.Version, app.Root, sha256.Sum256(content))
	for _, dependency := range app.Manifest.NativeExtensions {
		fmt.Fprintf(&body, "\n%s %s\nManifest SHA-256: %s\nExecutable SHA-256: %s\n", dependency.ID, dependency.Version, dependency.ManifestSHA256, dependency.ExecutableSHA256)
	}
	_, accepted := appshell.PromptLinkApp(ctx, appshell.LinkAppPrompt{
		Title: "OpenDesk native code permission", Body: body.String(),
		Accept: "Allow this launch", Cancel: "Cancel", DefaultCancel: true,
	})
	if !accepted {
		return nil, errPrivateAppNativeDeclined
	}
	return registry, nil
}
