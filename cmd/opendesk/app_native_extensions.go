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

	"opendesk/internal/linkapp"
	"opendesk/internal/macosbundle"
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

// The linked-app launcher reports a user decision separately from startup errors.
const linkedAppNativeDeclinedExitCode = 3
const linkedAppNativeChangedExitCode = 4
const linkedAppNativeReviewExitCode = 5
const linkedReleaseEnv = "OPENDESK_LINKED_RELEASE_KEY"

func readLinkedNativeLaunch(ctx context.Context, config *Config, app *appshell.Package, content []byte) (string, *os.File, error) {
	key := os.Getenv(linkedReleaseEnv)
	_ = os.Unsetenv(linkedReleaseEnv)
	if key == "" || !macOSLinkedAppLaunch(config) {
		return "", nil, nil
	}
	if !hasLinkedAppProductParent() {
		return "", nil, errors.New("linked app authorization requires the OpenDesk menu launcher")
	}
	lease, err := inheritedLinkedRelease(app.Root)
	if err != nil {
		return "", nil, err
	}
	if filepath.Base(filepath.Dir(app.Root)) != "linked-apps" || filepath.Base(app.Root) != "app-"+key {
		return "", lease, linkapp.ErrChanged
	}
	store, err := linkapp.Open(ctx, filepath.Dir(filepath.Dir(app.Root)), nil)
	if err != nil {
		return "", lease, err
	}
	digest, err := store.CheckNativeLaunch(ctx, key, app, content)
	return digest, lease, err
}

func privateAppInstanceManifest(app *appshell.Package, entry []byte, managedDigest string) appshell.Manifest {
	if app.NativeExtensions == nil {
		return app.Manifest
	}
	// Only the same root and the same loaded App snapshot may reuse consent.
	snapshot, _ := json.Marshal(app.Manifest)
	scope := fmt.Sprintf("%s\x00%s\x00%x\x00%x", app.NativeExtensions.AppRootIdentity(), strings.ToLower(app.Root), sha256.Sum256(snapshot), sha256.Sum256(entry))
	if managedDigest != "" {
		scope += "\x00" + managedDigest
	}
	return app.Manifest.WithPrivateInstanceScope(scope)
}

func portableNativeExtensionLaunch(config *Config) bool {
	return runtime.GOOS == "windows" && windowsDesktopEntry == "1" && config.bundledAppMode && len(commandLineArgs()) == 0
}

func macOSBundledAppLaunch(config *Config) bool {
	return runtime.GOOS == "darwin" && config.bundledAppMode && len(commandLineArgs()) == 0
}

func macOSLinkedAppLaunch(config *Config) bool {
	if runtime.GOOS != "darwin" || bundledProductMenuBuild != "1" || config.bundledAppMode {
		return false
	}
	executable, err := os.Executable()
	return err == nil && macosbundle.MainExecutableForLinkedApp(executable) != executable
}

func showBundledAppError(config *Config, err error) {
	if (!portableNativeExtensionLaunch(config) && !macOSBundledAppLaunch(config)) || errors.Is(err, errPrivateAppNativeDeclined) {
		return
	}
	appshell.PromptAppStartup(context.Background(), appshell.LinkAppPrompt{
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
	target := runtime.GOOS + "-" + runtime.GOARCH
	for _, dependency := range app.Manifest.NativeExtensions {
		if dependency.Target != target {
			return fmt.Errorf("APP_NATIVE_EXTENSIONS_UNSUPPORTED: extension %q targets %s, but this Runtime is %s", dependency.ID, dependency.Target, target)
		}
	}
	if config.AllowAppNativeExtensions && !config.bundledAppMode {
		return nil
	}
	if macOSBundledAppLaunch(config) || macOSLinkedAppLaunch(config) {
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
	return errors.New("APP_NATIVE_EXTENSIONS_UNAUTHORIZED: use explicit -app with -allow-app-native-extensions or open the app through its desktop entry")
}

func authorizeAppNativeExtensions(ctx context.Context, config *Config, app *appshell.Package, content []byte, managedDigest string) (*nativeextension.Registry, error) {
	if app.NativeExtensions == nil {
		return nil, nil
	}
	registry, err := nativeextension.DiscoverForApp(nativeextension.DiscoveryOptions{}, app.NativeExtensions)
	if err != nil {
		return nil, err
	}
	if managedDigest != "" || config.AllowAppNativeExtensions {
		return registry, nil
	}
	var body strings.Builder
	platform := "Windows"
	if runtime.GOOS == "darwin" {
		platform = "macOS"
	}
	fmt.Fprintf(&body, "Allow this app to run native code with your %s account permissions? Only continue if you trust the package source.\n\nApp: %s %s\nDirectory: %q\nEntry SHA-256: %x\n", platform, app.Manifest.ID, app.Manifest.Version, app.Root, sha256.Sum256(content))
	for _, dependency := range app.Manifest.NativeExtensions {
		fmt.Fprintf(&body, "\n%s %s\nManifest SHA-256: %s\nExecutable SHA-256: %s\n", dependency.ID, dependency.Version, dependency.ManifestSHA256, dependency.ExecutableSHA256)
	}
	_, accepted := appshell.PromptAppStartup(ctx, appshell.LinkAppPrompt{
		Title: "OpenDesk native code permission", Body: body.String(),
		Accept: "Allow this launch", Cancel: "Cancel", DefaultCancel: true,
	})
	if !accepted {
		return nil, errPrivateAppNativeDeclined
	}
	return registry, nil
}

func linkedNativeFingerprints(review *linkapp.NativeReview) string {
	var text strings.Builder
	fmt.Fprintf(&text, "%s %s\n%s %s", linkText("nativePackageDigest", "Package SHA-256"), review.SHA256,
		linkText("nativeEntryDigest", "Entry SHA-256"), review.EntrySHA256)
	for _, extension := range review.Extensions {
		fmt.Fprintf(&text, "\n\n%s %s · %s\n%s %s\n%s %s", extension.ID, extension.Version, extension.Target,
			linkText("nativeManifestDigest", "Manifest SHA-256"), extension.ManifestSHA256,
			linkText("nativeExecutableDigest", "Executable SHA-256"), extension.ExecutableSHA256)
	}
	return text.String()
}
