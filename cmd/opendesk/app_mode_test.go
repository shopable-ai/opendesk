package main

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"opendesk/pkg/appshell"
	"opendesk/pkg/nativeextension"
)

func TestPrivateAppInstanceScopeIsBoundToLoadedPackage(t *testing.T) {
	manifest := appshell.Manifest{ID: "com.example.app", Version: "1.0.0"}
	app := &appshell.Package{Manifest: manifest, Root: filepath.Join("test-root", "A"), NativeExtensions: &nativeextension.Registry{}}
	entry := []byte("approved entry")
	key := privateAppInstanceManifest(app, entry, "").InstanceKey()
	if key == manifest.InstanceKey() || key != privateAppInstanceManifest(app, entry, "").InstanceKey() {
		t.Fatal("private launches must have a stable key distinct from legacy App Mode")
	}
	if privateAppInstanceManifest(app, []byte("changed entry"), "").InstanceKey() == key {
		t.Fatal("a changed entry can activate the previous snapshot")
	}
	app.Manifest.Version = "1.0.1"
	if privateAppInstanceManifest(app, entry, "").InstanceKey() == key {
		t.Fatal("another package version can activate the previous snapshot")
	}
	app.Manifest = manifest
	app.Root = filepath.Join("test-root", "B")
	if privateAppInstanceManifest(app, entry, "").InstanceKey() == key {
		t.Fatal("another package root can activate the previous snapshot")
	}
}

func TestIncompleteWindowsPortableStillSelectsAppMode(t *testing.T) {
	root := t.TempDir()
	app := filepath.Join(root, "app-mode")
	if got := windowsDesktopAppPath(root, false); got != "" {
		t.Fatalf("bare Runtime selected an App: %q", got)
	}
	if got := windowsDesktopAppPath(root, true); got != app {
		t.Fatalf("required App payload fell back to legacy startup: %q", got)
	}
	provenance := filepath.Join(root, "app-build-provenance.json")
	if err := os.WriteFile(provenance, []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := windowsDesktopAppPath(root, false); got != app {
		t.Fatalf("Builder artifact fell back to legacy startup: %q", got)
	}
	if err := os.Remove(provenance); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(app, 0o700); err != nil {
		t.Fatal(err)
	}
	if got := windowsDesktopAppPath(root, false); got != app {
		t.Fatalf("incomplete App directory fell back to legacy startup: %q", got)
	}
}

func TestPrivateNativeExtensionFlagRequiresExplicitApp(t *testing.T) {
	for _, config := range []*Config{
		{AllowAppNativeExtensions: true},
		{AllowAppNativeExtensions: true, AppPath: "bundled", bundledAppMode: true},
		{AllowAppNativeExtensions: true, AppPath: "development", ScriptPath: "script.js"},
	} {
		if err := validateAppModeConfig(config); err == nil {
			t.Fatalf("non-App-Mode entry accepted: %+v", config)
		}
	}
	if err := validateAppModeConfig(&Config{AllowAppNativeExtensions: true, AppPath: "development"}); err != nil {
		t.Fatal(err)
	}
}

func TestAppModeInstanceHandoffQueuesUntilPrimaryIsReady(t *testing.T) {
	handoff := &appModeInstanceHandoff{}
	first := []string{"/tmp/one.odflow"}
	const observedAtMS = int64(1796400000123)
	if !handoff.accept(appshell.InstanceActivation{Paths: first, ObservedAtMS: observedAtMS}) {
		t.Fatal("startup handoff rejected a bounded pending activation")
	}
	first[0] = "/tmp/mutated.odflow"
	var received []appshell.InstanceActivation
	if drained := handoff.bind(func(event appshell.InstanceActivation) bool {
		received = append(received, event)
		return true
	}); drained != 1 {
		t.Fatalf("drained=%d, want 1", drained)
	}
	if len(received) != 1 || len(received[0].Paths) != 1 || received[0].Paths[0] != "/tmp/one.odflow" || received[0].ObservedAtMS != observedAtMS {
		t.Fatalf("pending handoff = %#v", received)
	}
	if !handoff.accept(appshell.InstanceActivation{ObservedAtMS: observedAtMS + 1}) || len(received) != 2 || received[1].ObservedAtMS != observedAtMS+1 {
		t.Fatalf("live activation was not delivered immediately: %#v", received)
	}
}

func TestAppModeInstanceHandoffIsBoundedDuringStartup(t *testing.T) {
	handoff := &appModeInstanceHandoff{}
	for index := 0; index < maxPendingAppModeInstanceActivations; index++ {
		if !handoff.accept(appshell.InstanceActivation{}) {
			t.Fatalf("pending activation %d rejected before limit", index)
		}
	}
	if handoff.accept(appshell.InstanceActivation{}) {
		t.Fatal("pending activation queue exceeded its startup bound")
	}
}

func TestAppModeSingleInstanceGatePrecedesPrimaryOnlyServices(t *testing.T) {
	data, err := os.ReadFile("app_mode.go")
	if err != nil {
		t.Fatal(err)
	}
	source := string(data)
	gate := strings.Index(source, "AcquireSingleInstanceWithActivation")
	if gate < 0 {
		t.Fatal("single-instance gate call is missing")
	}
	for _, token := range []string{
		"runtimeenv.Resolve(",
		"appshell.LoadProductMenuConfig(",
		"appshell.NewNativeHostWithProductMenu(",
		"customui.NewProcessDriver(",
		"measurement.NewService(",
		"flowinstall.NewProductService(",
		"loadMarketplaceProductClient(",
		"startAppSchedulerWithActivity(",
		"newAppRecipeRunner(",
	} {
		position := strings.Index(source, token)
		if position < 0 {
			t.Fatalf("primary-only initializer %q is missing", token)
		}
		if position < gate {
			t.Fatalf("primary-only initializer %q runs before the single-instance gate", token)
		}
	}
}

func TestBundledAppModePathIsOptInForDesktopEntries(t *testing.T) {
	root := t.TempDir()
	macExecutable := filepath.Join(root, "OpenDesk.app", "Contents", "MacOS", "opendesk")
	macPackage := filepath.Join(root, "OpenDesk.app", "Contents", "Resources", "AppMode")
	if err := os.MkdirAll(macPackage, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(macPackage, "opendesk.app.json"), []byte("{}"), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := bundledAppModePathForExecutable(macExecutable, "darwin"); got != macPackage {
		t.Fatalf("macOS bundled package = %q, want %q", got, macPackage)
	}

	windowsExecutable := filepath.Join(root, "opendesk.exe")
	windowsPackage := filepath.Join(root, "app-mode")
	if err := os.MkdirAll(windowsPackage, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(windowsPackage, "opendesk.app.json"), []byte("{}"), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := bundledAppModePathForExecutable(windowsExecutable, "windows"); got != windowsPackage {
		t.Fatalf("Windows bundled package = %q, want %q", got, windowsPackage)
	}
	if got := bundledAppModePathForExecutable(filepath.Join(root, "plain"), "darwin"); got != "" {
		t.Fatalf("plain executable unexpectedly selected package %q", got)
	}
}

func TestPersonalMenuTrustExcludesDerivedAndExternalPackages(t *testing.T) {
	if runtime.GOOS != "darwin" {
		t.Skip("packaged personal menu is macOS only")
	}
	old := bundledProductMenuBuild
	t.Cleanup(func() { bundledProductMenuBuild = old })
	bundledProductMenuBuild = "1"
	temp, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	resources := filepath.Join(temp, "OpenDesk.app", "Contents", "Resources")
	root := filepath.Join(resources, "AppMode")
	if err := os.MkdirAll(root, 0o755); err != nil {
		t.Fatal(err)
	}
	app := &appshell.Package{Root: root, Manifest: appshell.Manifest{ID: appshell.OpenDeskProductPackageID}}
	if !trustedProductMenu(app, root) {
		t.Fatal("official layout was rejected")
	}
	external := *app
	external.Root = t.TempDir()
	if trustedProductMenu(&external, root) {
		t.Fatal("an external package reused the official manifest ID")
	}
	bundledProductMenuBuild = ""
	if trustedProductMenu(app, root) {
		t.Fatal("custom build obtained the personal menu")
	}
	bundledProductMenuBuild = "1"
	receipt := filepath.Join(resources, "OpenDeskAppBuilder", "build-provenance.json")
	if err := os.MkdirAll(filepath.Dir(receipt), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(receipt, []byte("{}"), 0o644); err != nil {
		t.Fatal(err)
	}
	if trustedProductMenu(app, root) {
		t.Fatal("App Builder output inherited the linker marker and personal menu")
	}
}

func TestAppModeRequestedRecognizesFlagWithoutInspectingScriptArguments(t *testing.T) {
	for _, args := range [][]string{{"-app", "example"}, {"-app=example"}, {"-console-mode", "script", "-app", "example"}} {
		if !appModeRequested(args) {
			t.Fatalf("did not detect -app in %v", args)
		}
	}
	if appModeRequested([]string{"--", "-app", "script-data"}) {
		t.Fatal("interpreted script data after -- as App Mode")
	}
}

func TestValidateAppModeConfigRejectsEveryCompetingStartupMode(t *testing.T) {
	tests := []struct {
		name   string
		mutate func(*Config)
		want   string
	}{
		{"script", func(config *Config) { config.ScriptPath = "main.js" }, "-script"},
		{"script text", func(config *Config) { config.ScriptText = "1" }, "-script-text"},
		{"script stdin", func(config *Config) { config.ScriptStdin = true }, "-script-stdin"},
		{"http", func(config *Config) { config.HttpMode = true }, "-http"},
		{"vision OCR", func(config *Config) { config.VisionOCRImagePath = "image.png" }, "vision CLI"},
		{"vision detection", func(config *Config) { config.VisionDetectImagePath = "image.png" }, "vision CLI"},
		{"native extension", func(config *Config) { config.NativeExtension = "extension" }, "-native-extension"},
		{"permission helper", func(config *Config) { config.MacPermissionHelper = "accessibility" }, "-mac-permission-helper"},
		{"disabled UI", func(config *Config) { config.CustomUIDisabled = true }, "-no-ui"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			config := &Config{AppPath: "example"}
			test.mutate(config)
			err := validateAppModeConfig(config)
			if err == nil || !strings.Contains(err.Error(), test.want) {
				t.Fatalf("error=%v", err)
			}
		})
	}
	if err := validateAppModeConfig(&Config{AppPath: "example"}); err != nil {
		t.Fatalf("standalone App Mode rejected: %v", err)
	}
	if err := validateAppModeConfig(&Config{MarketplaceDevelopmentConfig: "local.json"}); err == nil || !strings.Contains(err.Error(), "requires -app") {
		t.Fatalf("development Marketplace config without App Mode error=%v", err)
	}
}

func TestValidateAppModeHelperConflictRunsBeforePrivateHelperDispatch(t *testing.T) {
	if err := validateAppModeHelperConflict([]string{"-app", "example", "--opendesk-internal-macos-notify"}); err == nil || !strings.Contains(err.Error(), "helper") {
		t.Fatalf("helper conflict error=%v", err)
	}
	if err := validateAppModeHelperConflict([]string{"--opendesk-internal-macos-notify"}); err != nil {
		t.Fatalf("ordinary helper invocation rejected: %v", err)
	}
}

func TestPortableInstanceUsesExplicitWindowsProfile(t *testing.T) {
	m := appshell.Manifest{ID: "com.example.app", SingleInstance: true}
	if windowsProfileManifest(m, "").InstanceKey() != m.InstanceKey() {
		t.Fatal("the default Windows profile must retain the established lease")
	}
	root := t.TempDir()
	profile := windowsProfileManifest(m, root).InstanceKey()
	if profile == m.InstanceKey() || profile == windowsProfileManifest(m, filepath.Join(root, "other")).InstanceKey() {
		t.Fatal("a different data profile must not activate an existing instance")
	}
	if profile != windowsProfileManifest(m, strings.ToUpper(root)+string(filepath.Separator)).InstanceKey() {
		t.Fatal("equivalent Windows paths must share the same instance")
	}
}
