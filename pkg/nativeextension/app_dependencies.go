package nativeextension

import (
	"context"
	"crypto/sha256"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

const (
	AppTargetWindowsAMD64 = "windows-amd64"
	AppTargetDarwinARM64  = "darwin-arm64"
	AppTargetDarwinAMD64  = "darwin-amd64"
	AppBundleDirectory    = defaultExecutableDirectory
	AppMaxDependencies    = 16
	AppMaxExecutableBytes = 64 << 20
	appManifestName       = "extension.json"
)

var appExecutablePattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,123}\.exe$`)

var appDarwinExecutablePattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`)

// AppDependencyTarget returns the App dependency target for a supported Runtime.
func AppDependencyTarget(goos, goarch string) string {
	switch target := goos + "-" + goarch; target {
	case AppTargetWindowsAMD64, AppTargetDarwinARM64, AppTargetDarwinAMD64:
		return target
	default:
		return ""
	}
}

// AppDependency pins one extension in an App package's native-extensions directory.
type AppDependency struct {
	ID               string `json:"id"`
	Version          string `json:"version"`
	Target           string `json:"target"`
	ManifestSHA256   string `json:"manifestSha256"`
	ExecutableSHA256 string `json:"executableSha256"`
}

type appDependencySnapshot struct {
	root         string
	rootIdentity string
	deps         map[string]AppDependency
	validation   chan struct{}
}

// ValidateAppDependencies validates declaration values without accessing the file system.
func ValidateAppDependencies(deps []AppDependency) error {
	if len(deps) > AppMaxDependencies {
		return appRegistryError("invalid_app_dependency", "nativeExtensions allows at most %d dependencies", AppMaxDependencies)
	}
	ids := make(map[string]struct{}, len(deps))
	for index, dep := range deps {
		if !pluginIDPattern.MatchString(dep.ID) || isReservedMemberIdentifier(dep.ID) || isAppDeviceName(dep.ID) || reservedAppExtensionID(dep.ID) {
			return appRegistryError("invalid_app_dependency", "nativeExtensions[%d].id must be a safe, non-reserved canonical plugin ID", index)
		}
		id := strings.ToLower(dep.ID)
		if _, exists := ids[id]; exists {
			return appRegistryError("duplicate_plugin_id", "App dependency %q is declared more than once", dep.ID)
		}
		ids[id] = struct{}{}
		if len(dep.Version) > ManifestMaxBytes || !versionPattern.MatchString(dep.Version) {
			return appRegistryError("invalid_app_dependency", "App dependency %q must pin a semantic version", dep.ID)
		}
		switch dep.Target {
		case AppTargetWindowsAMD64, AppTargetDarwinARM64, AppTargetDarwinAMD64:
		default:
			return appRegistryError("unsupported_app_dependency_target", "App dependency %q must target %s, %s or %s", dep.ID, AppTargetWindowsAMD64, AppTargetDarwinARM64, AppTargetDarwinAMD64)
		}
		if !digestPattern.MatchString(dep.ManifestSHA256) || !digestPattern.MatchString(dep.ExecutableSHA256) {
			return appRegistryError("invalid_app_dependency", "App dependency %q must pin two lowercase SHA-256 digests", dep.ID)
		}
	}
	return nil
}

// InspectAppDependencies inspects the declared native artifacts on the current
// host. The returned registry is a static snapshot and confers no launch authority.
func InspectAppDependencies(root string, deps []AppDependency) (*Registry, error) {
	if err := ValidateAppDependencies(deps); err != nil {
		return nil, err
	}
	if root == "" {
		return nil, appRegistryError("invalid_root", "App package root is required")
	}
	root, err := filepath.Abs(root)
	if err != nil {
		return nil, appRegistryError("invalid_root", "resolve App package root: %v", err)
	}
	snapshot := &appDependencySnapshot{root: root, deps: make(map[string]AppDependency, len(deps)), validation: make(chan struct{}, 1)}
	for _, dep := range deps {
		snapshot.deps[dep.ID] = dep
	}
	registry := &Registry{plugins: make(map[string]Plugin), namespaces: make(map[string]string), appSnapshot: snapshot}
	extensions, err := snapshot.openDirectory()
	if err != nil {
		return nil, err
	}
	if extensions == nil {
		return registry, nil
	}
	defer extensions.Close()
	idsByNamespace := make(map[string]string, len(deps))
	for _, dep := range deps {
		plugin, executable, err := inspectAppBundle(context.Background(), extensions, dep)
		if err != nil {
			return nil, err
		}
		executable.Close()
		folded := strings.ToLower(plugin.Namespace)
		if previous, exists := idsByNamespace[folded]; exists {
			return nil, appRegistryError("duplicate_namespace", "App dependencies %q and %q use namespace %q", previous, plugin.ID, plugin.Namespace)
		}
		idsByNamespace[folded] = plugin.ID
		registry.plugins[plugin.ID] = plugin
		registry.namespaces[plugin.Namespace] = plugin.ID
		registry.diagnostics = append(registry.diagnostics, DiscoveryDiagnostic{
			RootKind: RootAppPrivate, PluginID: plugin.ID, Namespace: plugin.Namespace,
			SchemaVersion: ManifestSchemaVersion, Executable: plugin.ExecutableRelative,
			ExecutableSHA256: plugin.ExecutableSHA256, Status: "discovered",
		})
	}
	return registry, nil
}

// DiscoverForApp merges Runtime discovery with the exact App snapshot. It never
// discovers an App plugin that was absent from the supplied snapshot.
func DiscoverForApp(options DiscoveryOptions, app *Registry) (*Registry, error) {
	if app != nil && (app.appSnapshot == nil || len(app.plugins) != len(app.appSnapshot.deps)) {
		return nil, appRegistryError("invalid_app_snapshot", "App registry must be an InspectAppDependencies snapshot")
	}
	registry, err := Discover(options)
	if err != nil || app == nil || len(app.plugins) == 0 {
		return registry, err
	}
	runtimeIDs := make(map[string]struct{})
	runtimeNamespaces := make(map[string]struct{})
	for _, diagnostic := range registry.diagnostics {
		// Quarantined candidates retain their names even though they are not callable.
		if diagnostic.Status == "discovered" || diagnostic.Status == "quarantined" {
			runtimeIDs[strings.ToLower(diagnostic.PluginID)] = struct{}{}
			runtimeNamespaces[strings.ToLower(diagnostic.Namespace)] = struct{}{}
		}
	}
	for _, plugin := range app.Plugins() {
		if _, exists := runtimeIDs[strings.ToLower(plugin.ID)]; exists {
			return nil, appRegistryError("duplicate_plugin_id", "App dependency %q conflicts with a Runtime plugin ID", plugin.ID)
		}
		if _, exists := runtimeNamespaces[strings.ToLower(plugin.Namespace)]; exists {
			return nil, appRegistryError("duplicate_namespace", "App dependency %q conflicts with Runtime namespace %q", plugin.ID, plugin.Namespace)
		}
		registry.plugins[plugin.ID] = plugin
		registry.namespaces[plugin.Namespace] = plugin.ID
	}
	registry.diagnostics = append(registry.diagnostics, app.diagnostics...)
	registry.appSnapshot = app.appSnapshot
	return registry, nil
}

// OpenAppExecutable revalidates a private artifact against its App snapshot
// and returns its open executable, positioned at the beginning. The caller owns
// the handle and must verify the digest of the bytes it copies before launching
// the private copy. ExecutablePath is for evidence and must not be launched.
func (r *Registry) OpenAppExecutable(pluginID string) (*os.File, error) {
	return r.openAppExecutable(context.Background(), pluginID)
}

// OpenAppExecutableContext keeps the calling execution responsive even if a
// local disk or filesystem filter stalls a synchronous read.
// At most one validation worker can be outstanding for the App snapshot.
func (r *Registry) OpenAppExecutableContext(ctx context.Context, pluginID string) (*os.File, error) {
	if r == nil || r.appSnapshot == nil {
		return nil, appRegistryError("unknown_plugin", "native extension plugin is not registered as App-private")
	}
	gate := r.appSnapshot.validation
	select {
	case gate <- struct{}{}:
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	type result struct {
		file *os.File
		err  error
	}
	response := make(chan result)
	go func() {
		defer func() { <-gate }()
		file, err := r.openAppExecutable(ctx, pluginID)
		select {
		case response <- result{file, err}:
		case <-ctx.Done():
			if file != nil {
				file.Close()
			}
		}
	}()
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case result := <-response:
		return result.file, result.err
	}
}

func (r *Registry) openAppExecutable(ctx context.Context, pluginID string) (*os.File, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if r == nil || r.appSnapshot == nil {
		return nil, appRegistryError("unknown_plugin", "native extension plugin is not registered as App-private")
	}
	dep, ok := r.appSnapshot.deps[pluginID]
	if !ok {
		return nil, appRegistryError("unknown_plugin", "native extension plugin is not registered as App-private")
	}
	extensions, err := r.appSnapshot.openDirectory()
	if err != nil {
		if ctxErr := ctx.Err(); ctxErr != nil {
			return nil, ctxErr
		}
		return nil, artifactChanged(err)
	}
	defer extensions.Close()
	_, executable, err := inspectAppBundle(ctx, extensions, dep)
	if ctxErr := ctx.Err(); ctxErr != nil {
		if executable != nil {
			executable.Close()
		}
		return nil, ctxErr
	}
	if err != nil {
		return nil, artifactChanged(err)
	}
	return executable, nil
}

func (s *appDependencySnapshot) openDirectory() (*os.File, error) {
	appDir, err := openAppPackageDirectory(s.root)
	if err != nil {
		return nil, appRegistryError("invalid_root", "open App package: %v", err)
	}
	defer appDir.Close()
	identity, err := appPackageDirectoryIdentity(appDir)
	if err != nil {
		return nil, appRegistryError("invalid_root", "identify App package directory: %v", err)
	}
	if s.rootIdentity == "" {
		s.rootIdentity = identity
	} else if s.rootIdentity != identity {
		return nil, appRegistryError("artifact_changed", "App package directory has changed")
	}
	found := false
	err = visitAppEntries(appDir, func(name string) error {
		if !strings.EqualFold(strings.TrimRight(name, " ."), defaultExecutableDirectory) {
			return nil
		}
		if name != defaultExecutableDirectory {
			return appRegistryError("invalid_app_dependency_layout", "App extension directory must be named %q exactly", defaultExecutableDirectory)
		}
		found = true
		return nil
	})
	if err != nil {
		return nil, err
	}
	if !found {
		if len(s.deps) == 0 {
			return nil, nil
		}
		return nil, appRegistryError("invalid_app_dependency_layout", "App package is missing %s", defaultExecutableDirectory)
	}
	dir, err := openAppEntry(appDir, defaultExecutableDirectory, true)
	if err != nil {
		return nil, appRegistryError("invalid_app_dependency_layout", "open %s: %v", defaultExecutableDirectory, err)
	}
	count := 0
	err = visitAppEntries(dir, func(name string) error {
		if _, declared := s.deps[name]; !declared {
			return appRegistryError("undeclared_app_dependency", "unexpected entry %q in %s", name, defaultExecutableDirectory)
		}
		count++
		return nil
	})
	if err == nil && count != len(s.deps) {
		err = appRegistryError("invalid_app_dependency_layout", "%s does not contain every declared extension", defaultExecutableDirectory)
	}
	if err != nil {
		dir.Close()
		return nil, err
	}
	return dir, nil
}

// AppRootIdentity is the filesystem identity captured before user approval.
// It is used only for App Mode single-instance routing, never as package trust.
func (r *Registry) AppRootIdentity() string {
	if r == nil || r.appSnapshot == nil {
		return ""
	}
	return r.appSnapshot.rootIdentity
}

func inspectAppBundle(ctx context.Context, extensions *os.File, dep AppDependency) (Plugin, *os.File, error) {
	fail := func(code, message string, err error) (Plugin, *os.File, error) {
		if err != nil {
			message += ": " + err.Error()
		}
		return Plugin{}, nil, appRegistryError(code, "App dependency %q: %s", dep.ID, message)
	}
	bundle, err := openAppEntry(extensions, dep.ID, true)
	if err != nil {
		return fail("invalid_app_dependency_layout", "open bundle", err)
	}
	defer bundle.Close()
	manifestFile, err := openAppEntry(bundle, appManifestName, false)
	if err != nil {
		return fail("invalid_app_dependency_layout", "open extension.json", err)
	}
	defer manifestFile.Close()
	raw, err := io.ReadAll(io.LimitReader(manifestFile, ManifestMaxBytes+1))
	if err != nil {
		return fail("manifest_unreadable", "read extension.json", err)
	}
	if len(raw) > ManifestMaxBytes {
		return fail("manifest_too_large", "extension.json exceeds the size limit", nil)
	}
	if fmt.Sprintf("%x", sha256.Sum256(raw)) != dep.ManifestSHA256 {
		return fail("manifest_digest_mismatch", "extension.json does not match its pinned SHA-256 digest", nil)
	}
	manifest, err := ParseManifest(raw)
	if err != nil {
		return fail("invalid_manifest", "parse extension.json", err)
	}
	if manifest.ID != dep.ID || manifest.Version != dep.Version {
		return fail("app_dependency_identity_mismatch", "extension.json does not match the pinned ID and version", nil)
	}
	if reservedAppExtensionNamespace(manifest.JavaScript.Namespace) {
		return fail("reserved_namespace", "extension.json uses a reserved ESP32 namespace", nil)
	}
	executableName := manifest.Executable
	if dep.Target == AppTargetWindowsAMD64 {
		if !appExecutablePattern.MatchString(executableName) || isAppDeviceName(executableName) {
			return fail("invalid_app_dependency_layout", "executable must be a safe .exe basename beside extension.json", nil)
		}
	} else if !appDarwinExecutablePattern.MatchString(executableName) || strings.HasSuffix(executableName, ".") ||
		strings.EqualFold(executableName, appManifestName) || isAppDeviceName(executableName) {
		return fail("invalid_app_dependency_layout", "executable must be a safe basename beside extension.json", nil)
	}
	if manifest.ExecutableSHA256 != "" && manifest.ExecutableSHA256 != dep.ExecutableSHA256 {
		return fail("digest_mismatch", "executable SHA-256 pins disagree", nil)
	}
	count := 0
	err = visitAppEntries(bundle, func(name string) error {
		if name != appManifestName && name != manifest.Executable {
			return fmt.Errorf("unexpected bundle entry %q", name)
		}
		count++
		return nil
	})
	if err != nil || count != 2 {
		return fail("invalid_app_dependency_layout", "bundle must contain only extension.json and the exact executable", err)
	}
	executable, err := openAppEntry(bundle, manifest.Executable, false)
	if err != nil {
		return fail("invalid_app_dependency_layout", "open executable", err)
	}
	if err := checkAppSourceStreams(executable); err != nil {
		executable.Close()
		return fail("unsafe_executable", "inspect Windows executable data streams", err)
	}
	if err := validateAppExecutable(ctx, executable, dep); err != nil {
		executable.Close()
		return Plugin{}, nil, fmt.Errorf("App dependency %q: %w", dep.ID, err)
	}
	plugin := Plugin{
		ID: dep.ID, Version: dep.Version, Namespace: manifest.JavaScript.Namespace,
		ProtocolName: manifest.Protocol.Name, ProtocolVersion: manifest.Protocol.Version,
		RootKind: RootAppPrivate, RootPath: extensions.Name(), BundlePath: bundle.Name(),
		ManifestPath: manifestFile.Name(), ExecutablePath: executable.Name(), ExecutableRelative: manifest.Executable,
		ExecutableSHA256: dep.ExecutableSHA256, ManifestSHA256: dep.ManifestSHA256,
		Methods: make(map[string]MethodBinding, len(manifest.Methods)),
	}
	for name, method := range manifest.Methods {
		plugin.Methods[name] = MethodBinding{Name: name, WireMethod: method.WireMethod, TimeoutMS: method.TimeoutMS}
	}
	return plugin, executable, nil
}

// visitAppEntries reads in batches so an oversized directory cannot force an
// unbounded allocation. All callers check the spelling actually stored on disk.
func visitAppEntries(dir *os.File, visit func(string) error) error {
	for {
		names, err := dir.Readdirnames(32)
		for _, name := range names {
			if err := visit(name); err != nil {
				return err
			}
		}
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return appRegistryError("invalid_app_dependency_layout", "read %s: %v", dir.Name(), err)
		}
	}
}

// Keep the built-in transport's identity and compatibility aliases unavailable
// to private bundles without introducing a dependency on its native driver.
func reservedAppExtensionID(id string) bool {
	return strings.EqualFold(id, "org.opendesk.esp32-usb-hid")
}

func reservedAppExtensionNamespace(namespace string) bool {
	switch strings.ToLower(namespace) {
	case "esp32usbhid", "esp32hid", "hardwarekeyboard":
		return true
	default:
		return false
	}
}

func isAppDeviceName(name string) bool {
	base, _, _ := strings.Cut(strings.ToLower(name), ".")
	switch base {
	case "aux", "con", "nul", "prn":
		return true
	}
	return len(base) == 4 && (strings.HasPrefix(base, "com") || strings.HasPrefix(base, "lpt")) && base[3] >= '1' && base[3] <= '9'
}

func appRegistryError(code, format string, args ...any) *RegistryError {
	return &RegistryError{Code: code, Message: fmt.Sprintf(format, args...)}
}
