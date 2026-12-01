package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	officialassets "opendesk/internal/officialassets"
	"opendesk/pkg/officialconfig"
)

const (
	productConfigSourcePath = "configs/" + officialconfig.BaseName + ".json"
	productConfigOutputPath = "apps/opendesk/assets/" + officialconfig.BaseName + ".odcfg"
	examplesCanonicalURL    = "https://github.com/shopable-ai/opendesk/tree/master/examples"
)

func readOfficialProductFile(t *testing.T, relative string) []byte {
	t.Helper()
	path := filepath.Join("..", "..", filepath.FromSlash(relative))
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", relative, err)
	}
	return data
}

func TestLoadProductMenuUsesOfficialConfigFallback(t *testing.T) {
	config, err := officialassets.Config()
	if err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	assets := filepath.Join(root, "assets")
	if err := os.Mkdir(assets, 0700); err != nil {
		t.Fatal(err)
	}
	write := func(ext string, data []byte) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(assets, officialconfig.BaseName+ext), data, 0600); err != nil {
			t.Fatal(err)
		}
	}
	config.SupportMenu = []officialconfig.SupportMenuItem{{ID: "help"}}
	plain, err := json.Marshal(config)
	if err != nil {
		t.Fatal(err)
	}
	write(".json", plain)
	if got := loadProductMenuConfig(root).SupportMenu; len(got) != 1 || got[0].ID != "help" {
		t.Fatalf("plaintext menu = %#v", got)
	}
	write(".odcfg", []byte("corrupted"))
	if got := loadProductMenuConfig(root); got.SupportMenu != nil || got.Actions["marketplace"].Visible {
		t.Fatalf("corrupt bundle did not use default menu: %#v", got)
	}
	config.SupportMenu = []officialconfig.SupportMenuItem{}
	compiled, err := officialconfig.Encode(config)
	if err != nil {
		t.Fatal(err)
	}
	write(".odcfg", compiled)
	if got := loadProductMenuConfig(root).SupportMenu; got == nil || len(got) != 0 {
		t.Fatalf("bundle's explicit empty menu = %#v", got)
	}
	config.SupportMenu = nil
	const replacement = "https://example.com/apps"
	config.Actions["marketplace"] = officialconfig.Action{Visible: true, URL: replacement}
	compiled, err = officialconfig.Encode(config)
	if err != nil {
		t.Fatal(err)
	}
	write(".odcfg", compiled)
	if got := loadProductMenuConfig(root).Actions["marketplace"]; !got.Visible || got.URL != replacement {
		t.Fatalf("marketplace dropped when optional support menu was absent: %+v", got)
	}
}

func TestOfficialProductWebsiteComesFromProductConfig(t *testing.T) {
	config, err := officialconfig.ParseSource(readOfficialProductFile(t, productConfigSourcePath))
	if err != nil {
		t.Fatalf("parse product config source: %v", err)
	}
	home := config.Actions["home"]
	if !home.Visible || !strings.HasPrefix(home.URL, "https://") {
		t.Fatalf("official home action must be visible with an HTTPS URL: %+v", home)
	}
	apiDocs := config.Actions["apiDocs"]
	if !apiDocs.Visible || !strings.HasPrefix(apiDocs.URL, "https://") || !strings.HasSuffix(apiDocs.URL, "/docs/api/index.md") {
		t.Fatalf("official API docs action must be visible and target the canonical API index: %+v", apiDocs)
	}

	for _, relative := range []string{
		"polyfills/000-systemBase.js",
		"apps/opendesk/official-shell.js",
		"apps/opendesk/flow-runner.js",
		"apps/opendesk/flow-runner/controller.js",
		"apps/opendesk/recorder/controller.js",
		"apps/opendesk/recorder/controller-core.js",
	} {
		source := readOfficialProductFile(t, relative)
		for label, target := range map[string]string{
			"product website": home.URL,
			"API docs":        apiDocs.URL,
		} {
			if bytes.Contains(source, []byte(target)) {
				t.Fatalf("%s duplicated the configured %s URL literal", relative, label)
			}
		}
	}

	runtimeSource := readOfficialProductFile(t, "polyfills/000-systemBase.js")
	if !bytes.Contains(runtimeSource, []byte("nativeSystem.product")) ||
		!bytes.Contains(runtimeSource, []byte("Object.freeze")) {
		t.Fatal("Runtime product identity must freeze the native configuration-backed System.product object")
	}
	automationSource := readOfficialProductFile(t, "automation/utils.go")
	if !bytes.Contains(automationSource, []byte("officialassets.ProductWebsite()")) {
		t.Fatal("Runtime bootstrap must derive System.product.website from the embedded generated config")
	}
	officialShell := readOfficialProductFile(t, "apps/opendesk/official-shell.js")
	if !bytes.Contains(officialShell, []byte("config.actions.home.url !== productWebsite")) {
		t.Fatal("Official Shell must fail closed when its staged home URL differs from System.product.website")
	}
	recorder := readOfficialProductFile(t, "apps/opendesk/recorder/controller-core.js")
	if !bytes.Contains(recorder, []byte("system.product.website")) {
		t.Fatal("Recorder homepage must resolve from System.product.website")
	}
}

func TestOfficialProductBuildersShareAppModePayloadOwnership(t *testing.T) {
	for _, relative := range []string{
		"scripts/build_macos_app.sh",
		"scripts/build_windows_app.ps1",
	} {
		source := readOfficialProductFile(t, relative)
		if !bytes.Contains(source, []byte("scripts/tools/app-mode-payload")) {
			t.Fatalf("%s must stage App Mode through the shared payload owner", relative)
		}
	}
	windowsDistribution := readOfficialProductFile(t, "scripts/build_windows_distribution.ps1")
	for _, required := range []string{
		"[string]$AppModePackage",
		"$appBuildArguments.AppModePackage = $AppModePackage",
		"./scripts/build_windows_app.ps1 @appBuildArguments",
	} {
		if !strings.Contains(string(windowsDistribution), required) {
			t.Fatalf("Windows distribution must pass AppModePackage through the Windows app builder; missing %q", required)
		}
	}
}

func TestProductConfigCompilesToCommittedReleaseAsset(t *testing.T) {
	source := readOfficialProductFile(t, productConfigSourcePath)
	config, err := officialconfig.ParseSource(source)
	if err != nil {
		t.Fatalf("parse product config source: %v", err)
	}
	if home, ok := config.Actions["home"]; !ok || !home.Visible || !strings.HasPrefix(home.URL, "https://") {
		t.Fatalf("product config source must own the visible HTTPS home action: %+v", home)
	}
	if examples, ok := config.Actions["examples"]; !ok || !examples.Visible || examples.URL != examplesCanonicalURL {
		t.Fatalf("product config source must own the visible canonical Examples action: %+v", examples)
	}
	if apiDocs, ok := config.Actions["apiDocs"]; !ok || !apiDocs.Visible || !strings.HasPrefix(apiDocs.URL, "https://") || !strings.HasSuffix(apiDocs.URL, "/docs/api/index.md") {
		t.Fatalf("product config source must own the visible canonical API docs action: %+v", apiDocs)
	}
	encoded, err := officialconfig.Encode(config)
	if err != nil {
		t.Fatalf("encode product config source: %v", err)
	}
	committed := readOfficialProductFile(t, productConfigOutputPath)
	if !bytes.Equal(encoded, committed) {
		t.Fatalf("committed product.odcfg is stale; run `opendesk config compile --input %s --output %s`", productConfigSourcePath, productConfigOutputPath)
	}
	embeddedConfig, err := officialassets.Config()
	if err != nil {
		t.Fatalf("decode Runtime-embedded product.odcfg: %v", err)
	}
	if examples := embeddedConfig.Actions["examples"]; !examples.Visible || examples.URL != examplesCanonicalURL {
		t.Fatalf("Runtime-embedded product config must preserve canonical Examples action: %+v", examples)
	}
	if apiDocs := embeddedConfig.Actions["apiDocs"]; !apiDocs.Visible || apiDocs.URL != config.Actions["apiDocs"].URL {
		t.Fatalf("Runtime-embedded product config must preserve canonical API docs action: %+v", apiDocs)
	}
	embedded, err := officialconfig.Encode(embeddedConfig)
	if err != nil {
		t.Fatalf("re-encode Runtime-embedded product.odcfg: %v", err)
	}
	if !bytes.Equal(committed, embedded) {
		t.Fatal("Runtime-embedded product.odcfg is stale; run `go generate ./internal/officialassets`")
	}
}

func TestProductConfigReleasePayloadShipsProtectedConfigOnly(t *testing.T) {
	allowlist := string(readOfficialProductFile(t, "apps/opendesk/.release/app-mode-runtime-files.txt"))
	protectedAsset := "assets/" + officialconfig.BaseName + ".odcfg"
	if !strings.Contains(allowlist, protectedAsset) {
		t.Fatalf("OpenDesk AppMode release payload must include %s", protectedAsset)
	}
	for _, forbidden := range []string{
		productConfigSourcePath,
		"configs/official-shell.json",
		"assets/" + officialconfig.BaseName + ".json",
		"assets/official-shell.odcfg",
		"assets/official-shell.json",
	} {
		if strings.Contains(allowlist, forbidden) {
			t.Fatalf("OpenDesk AppMode release payload must not include plaintext or legacy official config %q", forbidden)
		}
	}
}

func TestProductConfigRuntimeBasenameMatchesCompiler(t *testing.T) {
	officialShell := readOfficialProductFile(t, "apps/opendesk/official-shell.js")
	expected := []byte("const CONFIG_BASENAME = '" + officialconfig.BaseName + "';")
	if !bytes.Contains(officialShell, expected) {
		t.Fatalf("Official Shell Runtime basename must match compiler basename %q", officialconfig.BaseName)
	}
}

func TestLegacyOfficialActionsResourcesAreAbsent(t *testing.T) {
	for _, relative := range []string{
		"configs/official-actions.json",
		"apps/opendesk/assets/official-actions.odcfg",
	} {
		path := filepath.Join("..", "..", filepath.FromSlash(relative))
		if _, err := os.Stat(path); !os.IsNotExist(err) {
			t.Fatalf("legacy product config resource must be absent: %s (err=%v)", relative, err)
		}
	}
}
