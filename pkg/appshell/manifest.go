package appshell

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"

	"opendesk/pkg/nativeextension"
	"opendesk/pkg/officialconfig"
)

const ManifestFileName = "opendesk.app.json"
const CurrentManifestSchemaVersion = 1

const appNativeExtensionsMinRuntimeVersion = "2.17.0"

const (
	ActionOpen     = "opendesk.open"
	ActionRecorder = "opendesk.recorder"
	ActionQuit     = "opendesk.quit"

	screenRecorderPackageID = "com.opendesk.screen-recorder"

	RecorderMenuLabel        = "打开 Recorder"
	ProductRecorderMenuLabel = "录制自动化"
)

var (
	actionIDPattern        = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]*$`)
	packageIDPattern       = regexp.MustCompile(`^[a-z](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$`)
	windowIDPattern        = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_-]{0,63}$`)
	capabilityPattern      = regexp.MustCompile(`^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$`)
	localizationKeyPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]*$`)
)

type Manifest struct {
	SchemaVersion      int                             `json:"schemaVersion,omitempty"`
	ID                 string                          `json:"id"`
	Version            string                          `json:"version,omitempty"`
	Name               string                          `json:"name,omitempty"`
	Runtime            RuntimeCompatibilityManifest    `json:"runtime,omitempty"`
	Entry              string                          `json:"entry"`
	SingleInstance     bool                            `json:"singleInstance"`
	Window             WindowManifest                  `json:"window"`
	Tray               TrayManifest                    `json:"tray"`
	Capabilities       []string                        `json:"capabilities,omitempty"`
	NativeExtensions   []nativeextension.AppDependency `json:"nativeExtensions,omitempty"`
	productSupportMenu []officialconfig.SupportMenuItem
	productMarketplace bool
	instanceScope      string
}

type RuntimeCompatibilityManifest struct {
	MinVersion string `json:"minVersion,omitempty"`
}

type WindowManifest struct {
	MainID        string `json:"mainId"`
	CloseBehavior string `json:"closeBehavior,omitempty"`
}

type TrayManifest struct {
	Enabled       bool       `json:"enabled"`
	Icons         TrayIcons  `json:"icons,omitempty"`
	Tooltip       string     `json:"tooltip,omitempty"`
	PrimaryAction string     `json:"primaryAction,omitempty"`
	MenuMode      string     `json:"menuMode,omitempty"`
	Menu          []MenuItem `json:"menu,omitempty"`
}

type TrayIcons struct {
	Windows string `json:"windows,omitempty"`
	MacOS   string `json:"macos,omitempty"`
}

type MenuItem struct {
	Type     string     `json:"type,omitempty"`
	ID       string     `json:"id,omitempty"`
	LabelKey string     `json:"labelKey,omitempty"`
	Label    string     `json:"label,omitempty"`
	Action   string     `json:"action,omitempty"`
	Enabled  *bool      `json:"enabled,omitempty"`
	Visible  *bool      `json:"visible,omitempty"`
	Children []MenuItem `json:"children,omitempty"`

	system bool
}

// Package is the fully resolved, startup-safe App Mode package. Every path is
// canonical and contained by Root; callers never re-resolve manifest paths
// against the process working directory.
type Package struct {
	Root            string
	ManifestPath    string
	ManifestSHA256  [32]byte
	EntryPath       string
	WindowsIconPath string
	MacOSIconPath   string
	// MacOSIconTemplate is derived from the PNG pixels during package
	// validation. Monochrome icons use AppKit template tinting; chromatic
	// application icons preserve their authored brand colors.
	MacOSIconTemplate bool
	Manifest          Manifest
	NativeExtensions  *nativeextension.Registry
}

func LoadManifest(packageDir string) (Manifest, error) {
	appPackage, err := LoadPackage(packageDir)
	if err != nil {
		return Manifest{}, err
	}
	return appPackage.Manifest, nil
}

func LoadPackage(packageDir string) (*Package, error) {
	validation, err := ValidatePackage(packageDir)
	if err != nil {
		return nil, err
	}
	return validation.Package, nil
}

func ParseManifest(data []byte) (Manifest, error) {
	schemaVersion, hasSchemaVersion, err := detectManifestSchemaVersion(data)
	if err != nil {
		field := "manifest"
		expected := "one valid JSON object"
		fix := "fix the manifest JSON syntax and keep exactly one JSON object"
		if hasSchemaVersion {
			field = "schemaVersion"
			expected = "an integer when present"
			fix = "set schemaVersion to an integer supported by this OpenDesk Runtime"
		}
		return Manifest{}, newPackageError(ErrManifestInvalid, field, expected, "invalid", fix, fmt.Errorf("invalid %s: %w", ManifestFileName, err))
	}
	if hasSchemaVersion && schemaVersion != CurrentManifestSchemaVersion {
		return Manifest{}, newPackageError(
			ErrManifestSchemaUnsupported,
			"schemaVersion",
			fmt.Sprintf("%d", CurrentManifestSchemaVersion),
			fmt.Sprintf("%d", schemaVersion),
			"upgrade OpenDesk for a newer manifest schema or publish the app using a supported schemaVersion",
			fmt.Errorf("unsupported %s schemaVersion %d", ManifestFileName, schemaVersion),
		)
	}

	type manifestWire struct {
		SchemaVersion    *int                         `json:"schemaVersion"`
		ID               string                       `json:"id"`
		Version          string                       `json:"version"`
		Name             string                       `json:"name"`
		Runtime          RuntimeCompatibilityManifest `json:"runtime"`
		Entry            string                       `json:"entry"`
		SingleInstance   *bool                        `json:"singleInstance"`
		Window           WindowManifest               `json:"window"`
		Tray             TrayManifest                 `json:"tray"`
		Capabilities     []string                     `json:"capabilities"`
		NativeExtensions json.RawMessage              `json:"nativeExtensions"`
	}
	var wire manifestWire
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&wire); err != nil {
		return Manifest{}, newPackageError(ErrManifestInvalid, "manifest", "only documented schema fields", "invalid", "remove unknown fields or fix the JSON syntax", fmt.Errorf("invalid %s: %w", ManifestFileName, err))
	}
	if err := ensureJSONEOF(decoder); err != nil {
		return Manifest{}, newPackageError(ErrManifestInvalid, "manifest", "one JSON object", "multiple values", "keep exactly one JSON object in opendesk.app.json", fmt.Errorf("invalid %s: %w", ManifestFileName, err))
	}
	singleInstance := true
	if wire.SingleInstance != nil {
		singleInstance = *wire.SingleInstance
	}
	manifest := Manifest{
		ID:             wire.ID,
		Version:        wire.Version,
		Name:           wire.Name,
		Runtime:        wire.Runtime,
		Entry:          wire.Entry,
		SingleInstance: singleInstance,
		Window:         wire.Window,
		Tray:           wire.Tray,
		Capabilities:   wire.Capabilities,
	}
	if wire.NativeExtensions != nil {
		decoder := json.NewDecoder(bytes.NewReader(wire.NativeExtensions))
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(&manifest.NativeExtensions); err != nil || len(manifest.NativeExtensions) == 0 {
			return Manifest{}, newPackageError(ErrManifestInvalid, "nativeExtensions", "a non-empty array of declared bundles", "invalid", "omit this field or declare pinned private bundles", err)
		}
	}
	if wire.SchemaVersion != nil {
		manifest.SchemaVersion = *wire.SchemaVersion
	}
	if err := manifest.Validate(); err != nil {
		var packageErr *PackageError
		if errors.As(err, &packageErr) {
			return Manifest{}, err
		}
		return Manifest{}, newPackageError(
			ErrManifestInvalid,
			"manifest",
			"a semantically valid App Package manifest",
			"invalid",
			"fix the reported manifest constraint",
			err,
		)
	}
	return manifest, nil
}

func detectManifestSchemaVersion(data []byte) (int, bool, error) {
	var envelope map[string]json.RawMessage
	decoder := json.NewDecoder(bytes.NewReader(data))
	if err := decoder.Decode(&envelope); err != nil {
		return 0, false, err
	}
	if envelope == nil {
		return 0, false, errors.New("manifest must be a JSON object")
	}
	if err := ensureJSONEOF(decoder); err != nil {
		return 0, false, err
	}
	raw, ok := envelope["schemaVersion"]
	if !ok {
		return 0, false, nil
	}
	var version int
	if err := json.Unmarshal(raw, &version); err != nil {
		return 0, true, err
	}
	return version, true, nil
}

func ensureJSONEOF(decoder *json.Decoder) error {
	var extra any
	if err := decoder.Decode(&extra); errors.Is(err, io.EOF) {
		return nil
	} else if err != nil {
		return err
	}
	return errors.New("multiple JSON values are not allowed")
}

func (m *Manifest) Validate() error {
	if err := m.validateContractMetadata(); err != nil {
		return err
	}
	if m.NativeExtensions != nil {
		if err := m.validateNativeExtensionDeclarations(); err != nil {
			return newPackageError(ErrManifestInvalid, "nativeExtensions", "valid pinned native dependencies", "invalid", "correct the dependency declarations and Runtime minimum", err)
		}
	}

	m.ID = strings.TrimSpace(m.ID)
	if len(m.ID) > 255 || !packageIDPattern.MatchString(m.ID) || !validPackageIDSegments(m.ID) {
		cause := fmt.Errorf("id %q is invalid: expected a lowercase reverse-DNS package identity", m.ID)
		return newPackageError(ErrPackageIDInvalid, "id", "lowercase reverse-DNS identity, max 255 bytes and 63 bytes per segment", packageErrorActual(m.ID), "use a stable value such as com.example.my-app", cause)
	}
	entry, err := validateSafeRelativePath("entry", m.Entry, true)
	if err != nil {
		return err
	}
	m.Entry = entry

	m.Window.MainID = strings.TrimSpace(m.Window.MainID)
	if !windowIDPattern.MatchString(m.Window.MainID) {
		return fmt.Errorf("window.mainId %q is invalid: expected a stable Custom UI window id", m.Window.MainID)
	}
	if m.Window.CloseBehavior == "" {
		m.Window.CloseBehavior = "quit"
	}
	switch m.Window.CloseBehavior {
	case "hide", "quit":
	default:
		return fmt.Errorf("invalid window.closeBehavior %q: expected hide or quit", m.Window.CloseBehavior)
	}

	if m.Tray.MenuMode == "" {
		m.Tray.MenuMode = "merge"
	}
	switch m.Tray.MenuMode {
	case "merge":
	case "custom":
		if !m.Tray.Enabled || IsOpenDeskProduct(*m) {
			return errors.New("tray.menuMode=custom requires an enabled ordinary app tray")
		}
	default:
		return fmt.Errorf("invalid tray.menuMode %q: expected merge or custom", m.Tray.MenuMode)
	}
	if m.Tray.Enabled {
		windowsIcon, err := validateSafeRelativePath("tray.icons.windows", m.Tray.Icons.Windows, true)
		if err != nil {
			return err
		}
		if !strings.EqualFold(filepath.Ext(windowsIcon), ".ico") {
			return newPackageError(ErrPackageResourceInvalid, "tray.icons.windows", "a package-local .ico path", windowsIcon, "use a Windows .ico tray resource", errors.New("tray.icons.windows must reference an .ico file"))
		}
		macOSIcon, err := validateSafeRelativePath("tray.icons.macos", m.Tray.Icons.MacOS, true)
		if err != nil {
			return err
		}
		if !strings.EqualFold(filepath.Ext(macOSIcon), ".png") {
			return newPackageError(ErrPackageResourceInvalid, "tray.icons.macos", "a package-local .png path", macOSIcon, "use a macOS PNG tray resource", errors.New("tray.icons.macos must reference a .png image"))
		}
		m.Tray.Icons.Windows = windowsIcon
		m.Tray.Icons.MacOS = macOSIcon
	} else if m.Tray.Icons.Windows != "" || m.Tray.Icons.MacOS != "" || m.Tray.Tooltip != "" || m.Tray.PrimaryAction != "" || len(m.Tray.Menu) != 0 {
		return errors.New("tray configuration requires tray.enabled=true")
	}

	actions := make(map[string]struct{})
	ids := make(map[string]struct{}, len(m.Tray.Menu))
	if err := m.validateMenuItems(m.Tray.Menu, "tray.menu", ids, actions); err != nil {
		return err
	}

	m.Tray.PrimaryAction = strings.TrimSpace(m.Tray.PrimaryAction)
	if m.Tray.Enabled {
		if m.Tray.PrimaryAction == "" {
			return errors.New("tray.primaryAction is required when tray is enabled")
		}
		if err := validateActionID("tray.primaryAction", m.Tray.PrimaryAction, true); err != nil {
			return err
		}
		if m.Tray.PrimaryAction == ActionQuit {
			return fmt.Errorf("tray.primaryAction cannot be %s", ActionQuit)
		}
		if m.Tray.PrimaryAction != ActionOpen {
			if _, ok := actions[m.Tray.PrimaryAction]; !ok {
				return fmt.Errorf("tray.primaryAction %q does not reference a declared business action", m.Tray.PrimaryAction)
			}
		}
	}
	if m.Window.CloseBehavior == "hide" {
		if m.Tray.Enabled && m.Tray.PrimaryAction != ActionOpen {
			return fmt.Errorf("window.closeBehavior=hide requires tray.primaryAction=%s when tray is enabled", ActionOpen)
		}
		if !m.Tray.Enabled && !m.SingleInstance {
			return errors.New("window.closeBehavior=hide requires singleInstance=true when tray is disabled")
		}
	}
	return nil
}

func (m *Manifest) validateMenuItems(items []MenuItem, path string, ids, actions map[string]struct{}) error {
	for i := range items {
		item := &items[i]
		field := fmt.Sprintf("%s[%d]", path, i)
		switch item.Type {
		case "separator":
			if item.ID != "" || item.LabelKey != "" || item.Label != "" || item.Action != "" || item.Enabled != nil || item.Visible != nil || item.Children != nil {
				return fmt.Errorf("%s: separator must be exactly {\"type\":\"separator\"}", field)
			}
		case "":
			item.ID = strings.TrimSpace(item.ID)
			item.LabelKey = strings.TrimSpace(item.LabelKey)
			item.Label = strings.TrimSpace(item.Label)
			item.Action = strings.TrimSpace(item.Action)
			if item.ID == "" {
				return fmt.Errorf("%s.id is required", field)
			}
			if item.LabelKey == "" && item.Label == "" {
				return fmt.Errorf("%s.label or %s.labelKey is required", field, field)
			}
			if item.LabelKey != "" && !localizationKeyPattern.MatchString(item.LabelKey) {
				return fmt.Errorf("%s.labelKey %q is invalid", field, item.LabelKey)
			}
			if err := validateActionID(field+".id", item.ID, item.system); err != nil {
				return err
			}
			if _, exists := ids[item.ID]; exists {
				return fmt.Errorf("duplicate tray menu item id %q", item.ID)
			}
			ids[item.ID] = struct{}{}
			if item.Children != nil {
				if len(item.Children) == 0 || item.Action != "" {
					return fmt.Errorf("%s: submenu requires nonempty children and cannot declare an action", field)
				}
				if err := m.validateMenuItems(item.Children, field+".children", ids, actions); err != nil {
					return err
				}
			} else if item.Action == "" {
				if item.Enabled == nil || *item.Enabled {
					return fmt.Errorf("%s without action must be permanently disabled", field)
				}
			} else {
				if err := validateActionID(field+".action", item.Action, item.system); err != nil && !allowsOpenDeskProductManifestAction(*m, item.Action) {
					return err
				}
				actions[item.Action] = struct{}{}
			}
		default:
			return fmt.Errorf("%s.type %q is invalid: expected separator or omitted", field, item.Type)
		}
	}
	return nil
}

func (m *Manifest) validateContractMetadata() error {
	switch m.SchemaVersion {
	case 0:
		if m.Version != "" || m.Name != "" || m.Runtime.MinVersion != "" || len(m.Capabilities) != 0 {
			return newPackageError(ErrManifestSchemaUnsupported, "schemaVersion", "1 when versioned package metadata is used", "missing", "add \"schemaVersion\": 1 or remove v1-only metadata", errors.New("legacy manifest cannot use version, name, runtime, or capabilities fields"))
		}
	case CurrentManifestSchemaVersion:
		m.Version = strings.TrimSpace(m.Version)
		if _, ok := parseSemVersion(m.Version); !ok {
			return newPackageError(ErrPackageVersionInvalid, "version", "SemVer such as 1.0.0", packageErrorActual(m.Version), "set version to a valid SemVer without a leading v", fmt.Errorf("version %q is invalid", m.Version))
		}
		if m.Name != "" {
			m.Name = strings.TrimSpace(m.Name)
			if m.Name == "" || len(m.Name) > 128 {
				return newPackageError(ErrManifestInvalid, "name", "1-128 bytes when present", m.Name, "use a short human-readable application name", fmt.Errorf("name %q is invalid", m.Name))
			}
		}
		m.Runtime.MinVersion = strings.TrimSpace(m.Runtime.MinVersion)
		if m.Runtime.MinVersion != "" {
			if _, ok := parseSemVersion(m.Runtime.MinVersion); !ok {
				return newPackageError(ErrManifestInvalid, "runtime.minVersion", "SemVer such as 0.1.0", m.Runtime.MinVersion, "set runtime.minVersion to a valid SemVer without a leading v", fmt.Errorf("runtime.minVersion %q is invalid", m.Runtime.MinVersion))
			}
		}
		seen := make(map[string]struct{}, len(m.Capabilities))
		for i := range m.Capabilities {
			capability := strings.TrimSpace(m.Capabilities[i])
			field := fmt.Sprintf("capabilities[%d]", i)
			if !capabilityPattern.MatchString(capability) {
				return newPackageError(ErrPackageCapabilityInvalid, field, "a lowercase capability token", packageErrorActual(capability), "use a stable token such as custom-ui or desktop-automation", fmt.Errorf("capability %q is invalid", capability))
			}
			if _, exists := seen[capability]; exists {
				return newPackageError(ErrPackageCapabilityInvalid, field, "unique capability tokens", capability, "remove the duplicate capability", fmt.Errorf("duplicate capability %q", capability))
			}
			seen[capability] = struct{}{}
			m.Capabilities[i] = capability
		}
	default:
		return newPackageError(ErrManifestSchemaUnsupported, "schemaVersion", fmt.Sprintf("%d", CurrentManifestSchemaVersion), fmt.Sprintf("%d", m.SchemaVersion), "upgrade OpenDesk or publish using a supported schemaVersion", fmt.Errorf("unsupported %s schemaVersion %d", ManifestFileName, m.SchemaVersion))
	}
	return nil
}

func ValidateRuntimeCompatibility(manifest Manifest, currentRuntimeVersion string) error {
	minimum := strings.TrimSpace(manifest.Runtime.MinVersion)
	if minimum == "" {
		return nil
	}
	required, ok := parseSemVersion(minimum)
	if !ok {
		return newPackageError(ErrManifestInvalid, "runtime.minVersion", "SemVer", minimum, "fix runtime.minVersion in opendesk.app.json", fmt.Errorf("runtime.minVersion %q is invalid", minimum))
	}
	currentRuntimeVersion = strings.TrimSpace(currentRuntimeVersion)
	current, ok := parseSemVersion(currentRuntimeVersion)
	if !ok {
		return newPackageError(ErrRuntimeVersionInvalid, "runtime", "a versioned OpenDesk Runtime", packageErrorActual(currentRuntimeVersion), "use an official versioned OpenDesk build", fmt.Errorf("OpenDesk Runtime version %q is invalid", currentRuntimeVersion))
	}
	if compareSemVersion(current, required) < 0 {
		return newPackageError(ErrRuntimeTooOld, "runtime.minVersion", ">="+minimum, currentRuntimeVersion, "upgrade OpenDesk before running this app package", fmt.Errorf("OpenDesk Runtime %s is older than required %s", currentRuntimeVersion, minimum))
	}
	return nil
}

func (m Manifest) validateNativeExtensionDeclarations() error {
	if m.SchemaVersion != CurrentManifestSchemaVersion {
		return fmt.Errorf("nativeExtensions requires schemaVersion %d", CurrentManifestSchemaVersion)
	}
	if len(m.NativeExtensions) == 0 {
		return errors.New("nativeExtensions must be omitted or be a non-empty array")
	}
	minimum, ok := parseSemVersion(strings.TrimSpace(m.Runtime.MinVersion))
	firstRelease, _ := parseSemVersion(appNativeExtensionsMinRuntimeVersion)
	if !ok || compareSemVersion(minimum, firstRelease) < 0 {
		return fmt.Errorf("nativeExtensions requires runtime.minVersion >= %s", appNativeExtensionsMinRuntimeVersion)
	}
	if err := nativeextension.ValidateAppDependencies(m.NativeExtensions); err != nil {
		return err
	}
	macOSRelease, _ := parseSemVersion("2.18.0")
	for _, dependency := range m.NativeExtensions {
		if dependency.Target != nativeextension.AppTargetWindowsAMD64 && compareSemVersion(minimum, macOSRelease) < 0 {
			return errors.New("macOS nativeExtensions requires runtime.minVersion >= 2.18.0")
		}
	}
	return nil
}

func validPackageIDSegments(value string) bool {
	for _, segment := range strings.Split(value, ".") {
		if len(segment) == 0 || len(segment) > 63 {
			return false
		}
	}
	return true
}

func (m Manifest) InstanceKey() string {
	identity := m.ID
	if m.instanceScope != "" {
		identity += "\x00" + m.instanceScope
	}
	sum := sha256.Sum256([]byte(identity))
	return hex.EncodeToString(sum[:])
}

// WithPrivateInstanceScope keeps standalone copies at distinct canonical roots
// from activating an unrelated instance with the same application ID.
func (m Manifest) WithPrivateInstanceScope(packageSnapshot string) Manifest {
	m.instanceScope = packageSnapshot
	return m
}

// UsesCustomTrayMenu reports whether the application owns its tray and may run without a main window.
func (m Manifest) UsesCustomTrayMenu() bool {
	return m.Tray.Enabled && m.Tray.MenuMode == "custom" && !IsOpenDeskProduct(m)
}

// findMenuItem searches in display order, including nested submenus.
func findMenuItem(items []MenuItem, matches func(MenuItem) bool) *MenuItem {
	for i := range items {
		item := &items[i]
		if matches(*item) {
			return item
		}
		if found := findMenuItem(item.Children, matches); found != nil {
			return found
		}
	}
	return nil
}

func (m Manifest) menuItem(itemID string) *MenuItem {
	return findMenuItem(m.Tray.Menu, func(item MenuItem) bool { return item.Type == "" && item.ID == itemID })
}

func (m Manifest) MenuAction(itemID string) (string, bool) {
	if item := m.menuItem(itemID); item != nil && item.Action != "" {
		return item.Action, true
	}
	return "", false
}

func (m Manifest) StatusOnlyMenuItem(itemID string) bool {
	item := m.menuItem(itemID)
	return item != nil && item.Children == nil && item.Action == ""
}

// AllowsWindowChrome pins each approved main document independently of the
// digest supplied by the script. The caller must also verify the file bytes.
func (m Manifest) AllowsWindowChrome(id, digest string) bool {
	if id != m.Window.MainID || m.Entry != "native-app.js" {
		return false
	}
	switch m.ID {
	case screenRecorderPackageID, screenRecorderPackageID + ".review":
		return id == "screenRecorder" && strings.EqualFold(digest, "4ccfd3d98e940ce0a113ac7e96725ee3da1032edbc09bd0f073eb16bfcea8976")
	}
	return false
}

func EnsureRecorderMenu(manifest Manifest) Manifest {
	if !manifest.Tray.Enabled || manifest.UsesCustomTrayMenu() || manifest.ID == OpenDeskAssistantPackageID || manifest.ID == screenRecorderPackageID {
		return manifest
	}
	for _, item := range manifest.Tray.Menu {
		if item.Type == "" && item.ID == ActionRecorder {
			return manifest
		}
	}
	recorderLabel := RecorderMenuLabel
	recorderLabelKey := ""
	if IsOpenDeskProduct(manifest) {
		recorderLabel = ProductRecorderMenuLabel
		recorderLabelKey = "menu.recorder"
	}
	recorder := MenuItem{ID: ActionRecorder, LabelKey: recorderLabelKey, Label: recorderLabel, Action: ActionRecorder, system: true}
	if len(manifest.Tray.Menu) == 0 {
		manifest.Tray.Menu = []MenuItem{recorder}
		return manifest
	}
	menu := make([]MenuItem, 0, len(manifest.Tray.Menu)+2)
	menu = append(menu, recorder)
	if !IsOpenDeskProduct(manifest) && manifest.Tray.Menu[0].Type != "separator" {
		menu = append(menu, MenuItem{Type: "separator"})
	}
	menu = append(menu, manifest.Tray.Menu...)
	manifest.Tray.Menu = menu
	return manifest
}

func validateActionID(field, value string, allowBuiltins bool) error {
	value = strings.TrimSpace(value)
	if !actionIDPattern.MatchString(value) {
		return fmt.Errorf("%s %q is invalid", field, value)
	}
	if strings.HasPrefix(strings.ToLower(value), "opendesk.") {
		if allowBuiltins && isBuiltinAction(value) {
			return nil
		}
		return fmt.Errorf("%s %q uses reserved opendesk.* namespace", field, value)
	}
	return nil
}

func isBuiltinAction(value string) bool {
	switch value {
	case ActionOpen, ActionRecorder, ActionQuit:
		return true
	default:
		return false
	}
}

func validateSafeRelativePath(field, value string, required bool) (string, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		if required {
			code := ErrPackageResourceMissing
			fix := "provide a package-local resource path"
			if field == "entry" {
				code = ErrPackageEntryMissing
				fix = "set entry to the package-local JavaScript entry file"
			}
			cause := fmt.Errorf("%s is required", field)
			return "", newPackageError(code, field, "a package-relative path", "empty", fix, cause)
		}
		return "", nil
	}
	if strings.ContainsRune(value, '\x00') {
		cause := fmt.Errorf("%s contains NUL", field)
		return "", newPackageError(ErrPackageResourceInvalid, field, "a portable package-relative path", value, "remove NUL characters from the path", cause)
	}
	portable := strings.ReplaceAll(value, "\\", "/")
	if path.IsAbs(portable) || filepath.IsAbs(value) || filepath.VolumeName(value) != "" || looksLikeWindowsDrivePath(portable) {
		cause := fmt.Errorf("%s must be a relative package path", field)
		return "", newPackageError(ErrPackageResourceEscape, field, "a path inside the package root", value, "use a relative path such as main.js or assets/tray.png", cause)
	}
	clean := path.Clean(portable)
	if clean == "." || clean == ".." || strings.HasPrefix(clean, "../") {
		cause := fmt.Errorf("%s escapes the app package", field)
		return "", newPackageError(ErrPackageResourceEscape, field, "a path inside the package root", value, "remove parent-directory traversal from the path", cause)
	}
	return clean, nil
}

func canonicalPackageRoot(packageDir string) (string, error) {
	value := strings.TrimSpace(packageDir)
	if value == "" {
		return "", newPackageError(ErrPackageRootInvalid, "packageRoot", "an App Mode package directory", "empty", "pass -app <directory>", errors.New("-app directory is required"))
	}
	abs, err := filepath.Abs(value)
	if err != nil {
		return "", newPackageError(ErrPackageRootInvalid, "packageRoot", "a resolvable directory", value, "pass an existing package directory", fmt.Errorf("resolve app package root: %w", err))
	}
	root, err := filepath.EvalSymlinks(abs)
	if err != nil {
		return "", newPackageError(ErrPackageRootInvalid, "packageRoot", "an existing directory", abs, "pass an existing package directory", fmt.Errorf("resolve app package root symlinks: %w", err))
	}
	info, err := os.Stat(root)
	if err != nil {
		return "", newPackageError(ErrPackageRootInvalid, "packageRoot", "an existing directory", root, "pass an existing package directory", fmt.Errorf("stat app package root: %w", err))
	}
	if !info.IsDir() {
		return "", newPackageError(ErrPackageRootInvalid, "packageRoot", "a directory", root, "pass the package directory rather than a file", fmt.Errorf("app package root is not a directory: %s", root))
	}
	return filepath.Clean(root), nil
}

func resolvePackageFile(root, field, relative string) (string, error) {
	joined := filepath.Join(root, filepath.FromSlash(relative))
	resolved, err := filepath.EvalSymlinks(joined)
	if err != nil {
		code, fix := missingPackageFileError(field)
		return "", newPackageError(code, field, "an existing package-local regular file", packageErrorActual(relative), fix, fmt.Errorf("resolve %s: %w", field, err))
	}
	contained, err := filepath.Rel(root, resolved)
	if err != nil || contained == ".." || strings.HasPrefix(contained, ".."+string(filepath.Separator)) || filepath.IsAbs(contained) {
		cause := fmt.Errorf("%s escapes the app package through a symlink", field)
		return "", newPackageError(ErrPackageResourceEscape, field, "a real path inside the package root", relative, "replace the escaping symlink with a package-local file", cause)
	}
	info, err := os.Stat(resolved)
	if err != nil {
		code, fix := missingPackageFileError(field)
		return "", newPackageError(code, field, "an existing package-local regular file", packageErrorActual(relative), fix, fmt.Errorf("stat %s: %w", field, err))
	}
	if !info.Mode().IsRegular() {
		cause := fmt.Errorf("%s must reference a regular file", field)
		return "", newPackageError(ErrPackageResourceInvalid, field, "a regular file", relative, "reference a regular file rather than a directory or special file", cause)
	}
	return filepath.Clean(resolved), nil
}

func missingPackageFileError(field string) (string, string) {
	if field == "entry" {
		return ErrPackageEntryMissing, "add the entry file inside the app package"
	}
	return ErrPackageResourceMissing, "add the referenced file inside the app package"
}

func packageErrorActual(value string) string {
	if value == "" {
		return "empty"
	}
	return value
}

func looksLikeWindowsDrivePath(value string) bool {
	return len(value) >= 2 && ((value[0] >= 'A' && value[0] <= 'Z') || (value[0] >= 'a' && value[0] <= 'z')) && value[1] == ':'
}

// IsThirdPartyPackageID checks the product-owned linked-app identity boundary.
func IsThirdPartyPackageID(id string) bool {
	return len(id) <= 255 && id != OpenDeskProductPackageID && packageIDPattern.MatchString(id) && validPackageIDSegments(id)
}
