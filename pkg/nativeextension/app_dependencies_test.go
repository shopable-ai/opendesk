package nativeextension

import (
	"bytes"
	"context"
	"crypto/sha256"
	"debug/pe"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestValidateAppDependencies(t *testing.T) {
	valid := AppDependency{
		ID: "com.example.app", Version: "1.2.3-beta.1+build", Target: AppTargetWindowsAMD64,
		ManifestSHA256: strings.Repeat("a", 64), ExecutableSHA256: strings.Repeat("b", 64),
	}
	if err := ValidateAppDependencies([]AppDependency{valid}); err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		name   string
		change func(*AppDependency)
		code   string
	}{
		{"ID casing", func(d *AppDependency) { d.ID = "Com.example.app" }, "invalid_app_dependency"},
		{"reserved ESP32 ID", func(d *AppDependency) { d.ID = "org.opendesk.esp32-usb-hid" }, "invalid_app_dependency"},
		{"device ID", func(d *AppDependency) { d.ID = "con.bundle" }, "invalid_app_dependency"},
		{"version range", func(d *AppDependency) { d.Version = "^1.0.0" }, "invalid_app_dependency"},
		{"wrong target", func(d *AppDependency) { d.Target = "windows-arm64" }, "unsupported_app_dependency_target"},
		{"uppercase digest", func(d *AppDependency) { d.ManifestSHA256 = strings.Repeat("A", 64) }, "invalid_app_dependency"},
		{"missing digest", func(d *AppDependency) { d.ExecutableSHA256 = "" }, "invalid_app_dependency"},
	} {
		t.Run(test.name, func(t *testing.T) {
			dep := valid
			test.change(&dep)
			requireAppRegistryCode(t, ValidateAppDependencies([]AppDependency{dep}), test.code)
		})
	}
	requireAppRegistryCode(t, ValidateAppDependencies([]AppDependency{valid, valid}), "duplicate_plugin_id")
	requireAppRegistryCode(t, ValidateAppDependencies(make([]AppDependency, AppMaxDependencies+1)), "invalid_app_dependency")
}

func TestInspectAppDependenciesAndRevalidate(t *testing.T) {
	root := t.TempDir()
	manifest := appTestManifest("com.example.app", "appCalc")
	image := appTestImage(t)
	dep, bundle := writeAppTestBundle(t, root, manifest, image)
	deps := []AppDependency{dep}
	registry, err := InspectAppDependencies(root, deps)
	if err != nil {
		t.Fatal(err)
	}
	deps[0].ManifestSHA256 = ""
	plugin, ok := registry.LookupNamespace("appCalc")
	if !ok || plugin.ID != dep.ID || plugin.RootKind != RootAppPrivate || plugin.Version != dep.Version ||
		plugin.ExecutableSHA256 != dep.ExecutableSHA256 || plugin.ManifestSHA256 != dep.ManifestSHA256 ||
		plugin.ExecutablePath != filepath.Join(bundle, manifest.Executable) || plugin.Methods["hello"].WireMethod != "hello" {
		t.Fatalf("unexpected snapshot: %#v", plugin)
	}
	plugin.Methods["hello"] = MethodBinding{}
	if plugin, err := registry.ValidateArtifact(dep.ID); err != nil || plugin.Methods["hello"].WireMethod != "hello" {
		t.Fatalf("validate artifact: %#v, %v", plugin, err)
	}
	file, err := registry.OpenAppExecutable(dep.ID)
	if err != nil {
		t.Fatal(err)
	}
	opened, readErr := io.ReadAll(file)
	file.Close()
	if readErr != nil || !bytes.Equal(opened, image) {
		t.Fatalf("unexpected open executable: %d bytes, %v", len(opened), readErr)
	}
	extra := filepath.Join(root, defaultExecutableDirectory, "undeclared")
	mustAppTest(t, os.Mkdir(extra, 0o700))
	_, err = registry.OpenAppExecutable(dep.ID)
	requireAppRegistryCode(t, err, "artifact_changed")
	mustAppTest(t, os.Remove(extra))
	manifestPath := filepath.Join(bundle, appManifestName)
	approvedManifest, err := os.ReadFile(manifestPath)
	mustAppTest(t, err)
	mustAppTest(t, os.WriteFile(manifestPath, append(approvedManifest, '\n'), 0o600))
	_, err = registry.ValidateArtifact(dep.ID)
	requireAppRegistryCode(t, err, "artifact_changed")
	mustAppTest(t, os.WriteFile(manifestPath, approvedManifest, 0o600))
	mustAppTest(t, os.WriteFile(filepath.Join(bundle, manifest.Executable), []byte("changed"), 0o600))
	_, err = registry.ValidateArtifact(dep.ID)
	requireAppRegistryCode(t, err, "artifact_changed")
}

func TestInspectAppDependenciesRejectsReplacedAppRoot(t *testing.T) {
	base := t.TempDir()
	root := filepath.Join(base, "app")
	manifest := appTestManifest("com.example.app", "appCalc")
	image := appTestImage(t)
	dep, _ := writeAppTestBundle(t, root, manifest, image)
	registry, err := InspectAppDependencies(root, []AppDependency{dep})
	mustAppTest(t, err)
	mustAppTest(t, os.Rename(root, filepath.Join(base, "previous-app")))
	writeAppTestBundle(t, root, manifest, image)
	replacement, err := InspectAppDependencies(root, []AppDependency{dep})
	mustAppTest(t, err)
	if registry.AppRootIdentity() == "" || registry.AppRootIdentity() == replacement.AppRootIdentity() {
		t.Fatal("identical bytes in replaced directories must have distinct root identities")
	}
	_, err = registry.OpenAppExecutableContext(context.Background(), dep.ID)
	requireAppRegistryCode(t, err, "artifact_changed")
	canceled, cancel := context.WithCancel(context.Background())
	cancel()
	if file, err := replacement.OpenAppExecutableContext(canceled, dep.ID); file != nil || !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled validation = %v, %v", file, err)
	}
}

func TestInspectAppDependenciesRejectsInvalidBundle(t *testing.T) {
	for _, test := range []struct {
		name   string
		change func(*Manifest, []byte)
		mutate func(*testing.T, string, *AppDependency)
		code   string
	}{
		{name: "undeclared DLL", mutate: func(t *testing.T, bundle string, _ *AppDependency) {
			mustAppTest(t, os.WriteFile(filepath.Join(bundle, "sidecar.dll"), nil, 0o600))
		}, code: "invalid_app_dependency_layout"},
		{name: "executable case mismatch", mutate: func(t *testing.T, bundle string, _ *AppDependency) {
			mustAppTest(t, os.Remove(filepath.Join(bundle, "calc.exe")))
			mustAppTest(t, os.WriteFile(filepath.Join(bundle, "CALC.exe"), appTestImage(t), 0o600))
		}, code: "invalid_app_dependency_layout"},
		{name: "nested executable", change: func(m *Manifest, _ []byte) { m.Executable = "bin/calc.exe" }, code: "invalid_app_dependency_layout"},
		{name: "device executable", change: func(m *Manifest, _ []byte) { m.Executable = "LPT1.calc.exe" }, code: "invalid_app_dependency_layout"},
		{name: "version pin", mutate: func(_ *testing.T, _ string, d *AppDependency) { d.Version = "1.2.3" }, code: "app_dependency_identity_mismatch"},
		{name: "manifest pin", mutate: func(_ *testing.T, _ string, d *AppDependency) {
			d.ManifestSHA256 = strings.Repeat("a", 64)
		}, code: "manifest_digest_mismatch"},
		{name: "executable pin", mutate: func(_ *testing.T, _ string, d *AppDependency) {
			d.ExecutableSHA256 = strings.Repeat("a", 64)
		}, code: "digest_mismatch"},
		{name: "manifest executable pin", change: func(m *Manifest, _ []byte) {
			m.ExecutableSHA256 = strings.Repeat("a", 64)
		}, code: "digest_mismatch"},
		{name: "reserved shim", change: func(m *Manifest, _ []byte) { m.JavaScript.Namespace = "ESP32USBHID" }, code: "reserved_namespace"},
		{name: "reserved global", change: func(m *Manifest, _ []byte) { m.JavaScript.Namespace = "HardwareKeyboard" }, code: "reserved_namespace"},
		{name: "wrong PE machine", change: func(_ *Manifest, image []byte) {
			binary.LittleEndian.PutUint16(image[132:], pe.IMAGE_FILE_MACHINE_ARM64)
		}, code: "invalid_app_executable"},
		{name: "DLL masquerading as exe", change: func(_ *Manifest, image []byte) {
			binary.LittleEndian.PutUint16(image[150:], pe.IMAGE_FILE_EXECUTABLE_IMAGE|pe.IMAGE_FILE_DLL)
		}, code: "invalid_app_executable"},
		{name: "non-PE", change: func(_ *Manifest, image []byte) { clear(image) }, code: "invalid_app_executable"},
		{name: "executable exceeds cap", mutate: func(t *testing.T, bundle string, _ *AppDependency) {
			mustAppTest(t, os.Truncate(filepath.Join(bundle, "calc.exe"), AppMaxExecutableBytes+1))
		}, code: "executable_too_large"},
		{name: "manifest exceeds cap", mutate: func(t *testing.T, bundle string, _ *AppDependency) {
			mustAppTest(t, os.Truncate(filepath.Join(bundle, appManifestName), ManifestMaxBytes+1))
		}, code: "manifest_too_large"},
	} {
		t.Run(test.name, func(t *testing.T) {
			root := t.TempDir()
			manifest := appTestManifest("com.example.app", "appCalc")
			image := appTestImage(t)
			if test.change != nil {
				test.change(&manifest, image)
			}
			dep, bundle := writeAppTestBundle(t, root, manifest, image)
			if test.mutate != nil {
				test.mutate(t, bundle, &dep)
			}
			registry, err := InspectAppDependencies(root, []AppDependency{dep})
			if registry != nil {
				t.Fatalf("invalid package produced a registry: %#v", registry.Plugins())
			}
			requireAppRegistryCode(t, err, test.code)
		})
	}
}

func TestInspectAppDependenciesRejectsLinks(t *testing.T) {
	for _, part := range []string{"root", "extensions", "bundle", "manifest", "executable", "hard link"} {
		t.Run(part, func(t *testing.T) {
			root := t.TempDir()
			dep, bundle := writeAppTestBundle(t, root, appTestManifest("com.example.app", "appCalc"), appTestImage(t))
			paths := map[string]string{
				"root": root, "extensions": filepath.Dir(bundle), "bundle": bundle, "manifest": filepath.Join(bundle, appManifestName),
				"executable": filepath.Join(bundle, "calc.exe"), "hard link": filepath.Join(bundle, "calc.exe"),
			}
			original := paths[part]
			// Keep the renamed entry outside the reserved directory so only the link
			// itself can cause the rejection.
			target := filepath.Join(t.TempDir(), "target")
			mustAppTest(t, os.Rename(original, target))
			var err error
			if part == "hard link" {
				err = os.Link(target, original)
			} else {
				err = os.Symlink(target, original)
			}
			if err != nil && runtime.GOOS == "windows" {
				t.Skipf("cannot create test link on this Windows filesystem: %v", err)
			}
			mustAppTest(t, err)
			if _, err := InspectAppDependencies(root, []AppDependency{dep}); err == nil {
				t.Fatal("followed a link")
			}
		})
	}
}

func TestInspectAppDependenciesRequiresExactDeclarations(t *testing.T) {
	root := t.TempDir()
	registry, err := InspectAppDependencies(root, nil)
	if err != nil || len(registry.Plugins()) != 0 {
		t.Fatalf("legacy App returned %v, %v", registry, err)
	}
	dep, _ := writeAppTestBundle(t, root, appTestManifest("com.example.app", "appCalc"), appTestImage(t))
	_, err = InspectAppDependencies(root, nil)
	requireAppRegistryCode(t, err, "undeclared_app_dependency")
	_, err = InspectAppDependencies(t.TempDir(), []AppDependency{dep})
	requireAppRegistryCode(t, err, "invalid_app_dependency_layout")
	second, _ := writeAppTestBundle(t, root, appTestManifest("com.example.other", "APPCALC"), appTestImage(t))
	_, err = InspectAppDependencies(root, []AppDependency{dep, second})
	requireAppRegistryCode(t, err, "duplicate_namespace")
	root = t.TempDir()
	mustAppTest(t, os.Mkdir(filepath.Join(root, "Native-Extensions"), 0o700))
	_, err = InspectAppDependencies(root, nil)
	requireAppRegistryCode(t, err, "invalid_app_dependency_layout")
}

func TestDiscoverForAppKeepsSnapshotsPrivateAndRejectsConflicts(t *testing.T) {
	makeSnapshot := func(namespace string) *Registry {
		root := t.TempDir()
		dep, _ := writeAppTestBundle(t, root, appTestManifest("com.example.app", namespace), appTestImage(t))
		snapshot, err := InspectAppDependencies(root, []AppDependency{dep})
		mustAppTest(t, err)
		return snapshot
	}
	app := makeSnapshot("appCalc")
	otherApp := makeSnapshot("otherCalc")
	runtimeRoot := secureTestRoot(t)
	options := DiscoveryOptions{Roots: []DiscoveryRoot{{Kind: RootTest, Path: runtimeRoot}}}
	writeTestBundle(t, runtimeRoot, "com.example.runtime", "runtimeCalc", "bin/calc.exe", "runtime fixture")
	for _, snapshot := range []*Registry{app, otherApp} {
		combined, err := DiscoverForApp(options, snapshot)
		mustAppTest(t, err)
		if len(combined.Plugins()) != 2 || len(snapshot.Plugins()) != 1 {
			t.Fatalf("combined: %v, snapshot: %v", combined.Plugins(), snapshot.Plugins())
		}
		want, _ := snapshot.Lookup("com.example.app")
		got, ok := combined.Lookup("com.example.app")
		if !ok || got.Namespace != want.Namespace || got.ExecutablePath != want.ExecutablePath {
			t.Fatalf("wrong App private binding: %#v", got)
		}
	}
	plain, err := DiscoverForApp(options, nil)
	mustAppTest(t, err)
	if _, ok := plain.Lookup("com.example.app"); ok || len(plain.Plugins()) != 1 {
		t.Fatalf("ordinary discovery included private plugins: %v", plain.Plugins())
	}
	_, err = DiscoverForApp(options, plain)
	requireAppRegistryCode(t, err, "invalid_app_snapshot")
	appPlugin, _ := app.Lookup("com.example.app")
	_, err = Discover(DiscoveryOptions{Roots: []DiscoveryRoot{{Kind: RootAppPrivate, Path: appPlugin.RootPath}}})
	requireAppRegistryCode(t, err, "invalid_root")
	writeTestBundle(t, runtimeRoot, "com.example.conflict", "APPCALC", "bin/calc.exe", "runtime fixture")
	_, err = DiscoverForApp(options, app)
	requireAppRegistryCode(t, err, "duplicate_namespace")
	writeTestBundle(t, runtimeRoot, "com.example.duplicate", "appcalc", "bin/calc.exe", "runtime fixture")
	quarantined, err := Discover(options)
	mustAppTest(t, err)
	if len(quarantined.Plugins()) != 1 {
		t.Fatalf("expected two quarantined namespaces: %v", quarantined.Plugins())
	}
	_, err = DiscoverForApp(options, app)
	requireAppRegistryCode(t, err, "duplicate_namespace")
	writeTestBundle(t, runtimeRoot, "com.example.app", "firstRuntime", "bin/calc.exe", "runtime fixture")
	_, err = DiscoverForApp(options, otherApp)
	requireAppRegistryCode(t, err, "duplicate_plugin_id")
	otherRuntime := secureTestRoot(t)
	writeTestBundle(t, otherRuntime, "com.example.app", "secondRuntime", "bin/calc.exe", "runtime fixture")
	options.Roots = append(options.Roots, DiscoveryRoot{Kind: RootTest, Path: otherRuntime})
	_, err = DiscoverForApp(options, otherApp)
	requireAppRegistryCode(t, err, "duplicate_plugin_id")
}

func appTestImage(t *testing.T) []byte {
	t.Helper()
	const peOffset = 128
	image := make([]byte, 1024)
	copy(image, "MZ")
	binary.LittleEndian.PutUint32(image[60:], peOffset)
	copy(image[peOffset:], "PE\x00\x00")
	var headers bytes.Buffer
	mustAppTest(t, binary.Write(&headers, binary.LittleEndian, pe.FileHeader{
		Machine: pe.IMAGE_FILE_MACHINE_AMD64, NumberOfSections: 1,
		SizeOfOptionalHeader: uint16(binary.Size(pe.OptionalHeader64{})), Characteristics: pe.IMAGE_FILE_EXECUTABLE_IMAGE,
	}))
	mustAppTest(t, binary.Write(&headers, binary.LittleEndian, pe.OptionalHeader64{
		Magic: 0x20b, AddressOfEntryPoint: 0x1000, ImageBase: 0x140000000,
		SectionAlignment: 0x1000, FileAlignment: 0x200, SizeOfImage: 0x2000, SizeOfHeaders: 0x200,
		Subsystem: pe.IMAGE_SUBSYSTEM_WINDOWS_CUI, NumberOfRvaAndSizes: 16,
	}))
	section := pe.SectionHeader32{
		VirtualSize: 1, VirtualAddress: 0x1000, PointerToRawData: 0x200, SizeOfRawData: 0x200,
		Characteristics: pe.IMAGE_SCN_CNT_CODE | pe.IMAGE_SCN_MEM_EXECUTE | pe.IMAGE_SCN_MEM_READ,
	}
	copy(section.Name[:], ".text")
	mustAppTest(t, binary.Write(&headers, binary.LittleEndian, section))
	copy(image[peOffset+4:], headers.Bytes())
	return image
}

func appTestManifest(id, namespace string) Manifest {
	return testManifest(id, namespace, "calc.exe", map[string]ManifestMethod{"hello": {WireMethod: "hello", TimeoutMS: 1000}})
}

func writeAppTestBundle(t *testing.T, root string, manifest Manifest, image []byte) (AppDependency, string) {
	t.Helper()
	bundle := filepath.Join(root, defaultExecutableDirectory, manifest.ID)
	executable := filepath.Join(bundle, filepath.FromSlash(manifest.Executable))
	mustAppTest(t, os.MkdirAll(filepath.Dir(executable), 0o700))
	raw, err := json.Marshal(manifest)
	mustAppTest(t, err)
	mustAppTest(t, os.WriteFile(filepath.Join(bundle, appManifestName), raw, 0o600))
	mustAppTest(t, os.WriteFile(executable, image, 0o600))
	return AppDependency{ID: manifest.ID, Version: manifest.Version, Target: AppTargetWindowsAMD64,
		ManifestSHA256: fmt.Sprintf("%x", sha256.Sum256(raw)), ExecutableSHA256: fmt.Sprintf("%x", sha256.Sum256(image))}, bundle
}

func requireAppRegistryCode(t *testing.T, err error, code string) {
	t.Helper()
	var registryError *RegistryError
	if !errors.As(err, &registryError) || registryError.Code != code {
		t.Fatalf("got %v, want RegistryError %q", err, code)
	}
}

func mustAppTest(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}
