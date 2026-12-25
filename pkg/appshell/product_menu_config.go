package appshell

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"unicode/utf8"

	"opendesk/pkg/appdata"
	"opendesk/pkg/localization"
)

const (
	productMenuConfigFile    = "menu.json"
	productMenuConfigLimit   = 16 * 1024
	productMenuSchemaVersion = 2
	legacyPromptShortcut     = "prompt-shortcuts"          // v1 shortcuts value
	retiredPromptMenuItem    = "opendesk.prompt-shortcuts" // v2 layout value
	retiredAssistantMenuItem = "open-ai-assistant"         // v2 layout value
	menuItemExamples         = "open-examples"
	menuItemAPIDocs          = "open-api-docs"
)

const productMenuConfigTemplate = "{\n  \"schemaVersion\": 2,\n  \"hiddenBuiltinItems\": [],\n  \"builtinItemOrder\": []\n}\n"

// ProductMenuPolicy is an immutable menu layout for the trusted OpenDesk product.
// Use the same policy for the shell and its native host. A nil policy preserves
// the original menu; callers must validate package provenance before loading.
type ProductMenuPolicy struct {
	active   bool
	path     string
	hidden   []string
	order    []string
	linkOnly bool
	linkApps *productLinkApps
}

// LoadProductMenuConfig reads the personal configuration without creating or
// rewriting it. The caller supplies the product environment.
// The returned policy is usable even when err reports a recoverable problem.
func LoadProductMenuConfig(environment map[string]string) (*ProductMenuPolicy, error) {
	policy := &ProductMenuPolicy{active: true}
	root, err := appdata.Resolve(OpenDeskProductPackageID, environment)
	if err != nil {
		return policy, fmt.Errorf("resolve %s: %w", productMenuConfigFile, errors.Join(errProductMenuDirectory, err))
	}
	policy.path = filepath.Join(root, productMenuConfigFile)
	data, err := readProductMenuConfig(policy.path)
	var issue *productMenuIssue
	if errors.Is(err, os.ErrNotExist) && !errors.As(err, &issue) {
		return policy, nil
	}
	if err == nil {
		var config productMenuConfig
		config, err = parseProductMenuConfig(data)
		if err == nil {
			policy.hidden, policy.order = config.hidden, config.order
			return policy, nil
		}
	}
	return policy, fmt.Errorf("%s: %w; edit or move the file and restart OpenDesk", productMenuConfigFile, err)
}

// ConfigPath is the startup-resolved location, including when the file is invalid.
func (p *ProductMenuPolicy) ConfigPath() string { return p.path }

// EnsureConfigFile returns the path for the system editor. It creates a
// template exclusively on first use and leaves any existing regular file
// intact, including invalid files the user wants to repair.
func (p *ProductMenuPolicy) EnsureConfigFile() (string, error) {
	if p == nil || p.path == "" {
		return "", errProductMenuDirectory
	}
	_, err := ensureProductMenuFile(p.path)
	return p.path, err
}

// Return a revision only for a template published by this call.
func ensureProductMenuFile(path string) (productMenuRevision, error) {
	dir := filepath.Dir(path)
	before, err := os.Lstat(dir)
	if err != nil || !before.IsDir() {
		return productMenuRevision{}, errors.Join(errProductMenuDirectory, err)
	}
	if _, err := productMenuConfigFileInfo(path); !errors.Is(err, os.ErrNotExist) {
		return productMenuRevision{}, err
	}
	// The final name becomes visible only after the complete template is closed.
	// Link publishes a new name without replacing an existing file or symlink.
	data := []byte(productMenuConfigTemplate)
	temp, info, err := writePrivateMenuFile(dir, ".menu-template-*", data)
	if err != nil {
		return productMenuRevision{}, err
	}
	defer os.Remove(temp)
	if now, err := os.Lstat(dir); err != nil || !os.SameFile(before, now) {
		return productMenuRevision{}, errors.Join(errProductMenuDirectory, err)
	}
	if err := os.Link(temp, path); err != nil {
		if errors.Is(err, os.ErrExist) {
			_, err = productMenuConfigFileInfo(path)
		}
		return productMenuRevision{}, err
	}
	current, err := readProductMenuRevision(path)
	if err != nil || !current.exists || !os.SameFile(before, current.parent) ||
		!os.SameFile(info, current.info) || !bytes.Equal(data, current.data) {
		return productMenuRevision{}, errors.Join(errProductMenuChanged, err)
	}
	return current, nil
}

// CheckEditorFile rechecks the object immediately before handing its absolute
// path to the system text editor. The editor opens the path independently.
func (p *ProductMenuPolicy) CheckEditorFile() error {
	if p == nil || p.path == "" {
		return errProductMenuDirectory
	}
	file, err := openProductMenuConfig(p.path)
	if err != nil {
		return err
	}
	return file.Close()
}

// ReviewConfigFile reports what the next launch would parse without changing
// the menu snapshot of this process.
func (p *ProductMenuPolicy) ReviewConfigFile() error {
	if p == nil || p.path == "" {
		return errProductMenuDirectory
	}
	data, err := readProductMenuConfig(p.path)
	if err != nil {
		return err
	}
	_, err = parseProductMenuConfig(data)
	return err
}

// ConfigFinderTarget rechecks the data directory and chooses whether Finder
// can reveal the file or should just open its containing folder.
func (p *ProductMenuPolicy) ConfigFinderTarget() (path string, reveal bool, err error) {
	if p == nil || p.path == "" {
		return "", false, errProductMenuDirectory
	}
	dir := filepath.Dir(p.path)
	parent, err := os.Lstat(dir)
	if err != nil || !parent.IsDir() {
		return "", false, errors.Join(errProductMenuDirectory, err)
	}
	if _, err := productMenuConfigFileInfo(p.path); err == nil {
		return p.path, true, nil
	}
	return dir, false, nil
}

// ProductMenuEdit is a draft based on the on-disk revision when the editor
// opened. Shell.SaveProductMenu publishes the saved layout to the running menu.
type ProductMenuEdit struct {
	path      string
	revision  productMenuRevision
	defaults  []nativeMenuItem
	available []string
	config    productMenuConfig
	issue     error
	canSave   bool
}

// EditLayout reads the latest file for a fresh draft without changing the tray.
func (p *ProductMenuPolicy) EditLayout(manifest Manifest) *ProductMenuEdit {
	edit := &ProductMenuEdit{issue: errProductMenuDirectory}
	if p.forManifest(manifest) == nil || p.path == "" {
		return edit
	}
	edit.path = p.path
	edit.defaults = defaultOpenDeskProductMenu(manifest, true)
	visitNativeMenu(edit.defaults, func(item nativeMenuItem) {
		if slices.Contains(productMenuLayoutIDs, item.ID) {
			edit.available = append(edit.available, item.ID)
		}
	})
	edit.revision, edit.issue = readProductMenuRevision(p.path)
	if edit.issue == nil {
		if edit.revision.exists {
			edit.config, edit.issue = parseProductMenuConfig(edit.revision.data)
		}
		edit.canSave = !errors.Is(edit.issue, errProductMenuFuture)
	}
	return edit
}

func (e *ProductMenuEdit) Groups() []ProductMenuLayoutGroup {
	ordered := projectProductMenu(e.defaults, nil, e.config.order)
	return productMenuEditorGroups(ordered, e.config.hidden)
}

func (e *ProductMenuEdit) DefaultGroups() []ProductMenuLayoutGroup {
	return productMenuEditorGroups(e.defaults, nil)
}

func (e *ProductMenuEdit) Issue() error  { return e.issue }
func (e *ProductMenuEdit) CanSave() bool { return e.canSave }

// HasUnavailablePreferences reports whether resetting the visible defaults
// can still clear saved preferences for rows absent from this editor.
func (e *ProductMenuEdit) HasUnavailablePreferences() bool {
	for _, list := range [][]string{e.config.hidden, e.config.order} {
		for _, id := range list {
			if !slices.Contains(e.available, id) {
				return true
			}
		}
	}
	return false
}

var productMenuSaveMu sync.Mutex

// EnsureConfigFile creates a template for the external editor. A draft opened
// without a file can still be saved after this window creates that template.
func (e *ProductMenuEdit) EnsureConfigFile() (string, error) {
	if e.path == "" {
		return "", errProductMenuDirectory
	}
	productMenuSaveMu.Lock()
	defer productMenuSaveMu.Unlock()
	created, err := ensureProductMenuFile(e.path)
	if err == nil && created.exists && !e.revision.exists && e.revision.parent != nil && os.SameFile(e.revision.parent, created.parent) {
		e.revision = created
	}
	return e.path, err
}

// Save writes a v2 draft atomically. Passing two nil slices means reset every
// layout preference, including preferences for currently unavailable rows.
// Ordinary edits pass an empty non-nil slice when there are no IDs to submit.
func (e *ProductMenuEdit) Save(hidden, order []string) error {
	if !e.canSave {
		return e.issue
	}
	if hidden == nil && order == nil {
		hidden, order = []string{}, []string{}
	} else {
		for _, field := range []struct {
			name string
			ids  []string
		}{{"hiddenBuiltinItems", hidden}, {"builtinItemOrder", order}} {
			if err := validateProductMenuIDs(field.name, field.ids, e.available); err != nil {
				return err
			}
		}
		hidden = append([]string{}, hidden...)
		for _, id := range e.config.hidden {
			if !slices.Contains(e.available, id) {
				hidden = append(hidden, id)
			}
		}
		order = preserveUnavailableProductMenuOrder(e.available, e.config.order, order)
	}
	data, err := json.MarshalIndent(struct {
		Version int      `json:"schemaVersion"`
		Hidden  []string `json:"hiddenBuiltinItems"`
		Order   []string `json:"builtinItemOrder"`
	}{productMenuSchemaVersion, hidden, order}, "", "  ")
	if err != nil {
		return errors.Join(errProductMenuSave, err)
	}
	productMenuSaveMu.Lock()
	defer productMenuSaveMu.Unlock()
	return e.publish(append(data, '\n'))
}

// productMenuReplacer is private to the standalone product. It does not add
// dynamic menu registration to the Script App runtime.
type productMenuReplacer interface {
	replaceProductMenu(context.Context, *ProductMenuPolicy, map[string]MenuItemPatch) error
}

// SaveProductMenu persists the trusted editor's draft before replacing the
// active menu. saved distinguishes a persistence error from a refresh error.
func (s *Shell) SaveProductMenu(ctx context.Context, edit *ProductMenuEdit, hidden, order []string) (saved bool, err error) {
	s.menuMu.Lock()
	defer s.menuMu.Unlock()
	if err := ctx.Err(); err != nil {
		return false, err
	}
	s.mu.Lock()
	policy := s.productMenu
	running := s.started && !s.teardown && s.state == StateRunning
	native, canReplace := s.native.(productMenuReplacer)
	s.mu.Unlock()
	if !running {
		return false, ErrNotRunning
	}
	if policy == nil || edit == nil || policy.path != edit.path || !canReplace {
		return false, errors.New("personal menu editor is unavailable")
	}
	if err := edit.Save(hidden, order); err != nil {
		return false, err
	}
	next := *policy
	// Use the exact revision just saved, even if an external editor writes
	// a later revision before the native menu can be rebuilt.
	next.hidden, next.order = edit.config.hidden, edit.config.order
	if err := native.replaceProductMenu(ctx, &next, s.menuOverrides); err != nil {
		return true, err
	}
	visible, hiddenState := productMenuStates(s.manifest, &next, s.menuOverrides)
	s.mu.Lock()
	if !s.teardown && s.state == StateRunning {
		s.productMenu = &next
		s.menuState, s.hiddenMenuState = visible, hiddenState
	}
	s.mu.Unlock()
	return true, nil
}

type productMenuRevision struct {
	parent os.FileInfo
	info   os.FileInfo
	data   []byte
	exists bool
}

func readProductMenuRevision(path string) (productMenuRevision, error) {
	dir := filepath.Dir(path)
	parent, err := os.Lstat(dir)
	if err != nil || !parent.IsDir() {
		return productMenuRevision{}, errors.Join(errProductMenuDirectory, err)
	}
	file, err := openProductMenuConfig(path)
	if errors.Is(err, os.ErrNotExist) && !errors.Is(err, errProductMenuChanged) && !errors.Is(err, errProductMenuDirectory) {
		return productMenuRevision{parent: parent}, nil
	}
	if err != nil {
		return productMenuRevision{}, err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return productMenuRevision{}, err
	}
	data, err := readProductMenuConfigBytes(file)
	if err != nil {
		return productMenuRevision{}, err
	}
	now, err := os.Lstat(dir)
	if err != nil || !os.SameFile(parent, now) {
		return productMenuRevision{}, errors.Join(errProductMenuChanged, err)
	}
	current, err := productMenuConfigFileInfo(path)
	if err != nil || !os.SameFile(info, current) || info.Size() != current.Size() || info.ModTime() != current.ModTime() {
		return productMenuRevision{}, errors.Join(errProductMenuChanged, err)
	}
	return productMenuRevision{parent: parent, info: info, data: data, exists: true}, nil
}

func (e *ProductMenuEdit) checkRevision() error {
	current, err := readProductMenuRevision(e.path)
	old := e.revision
	if err != nil || !os.SameFile(old.parent, current.parent) || old.exists != current.exists ||
		(old.exists && (!os.SameFile(old.info, current.info) || !bytes.Equal(old.data, current.data))) {
		return errors.Join(errProductMenuConflict, err)
	}
	return nil
}

func (e *ProductMenuEdit) publish(data []byte) error {
	if err := e.checkRevision(); err != nil {
		return err
	}
	dir := filepath.Dir(e.path)
	draft, info, err := writePrivateMenuFile(dir, ".menu-save-*", data)
	if err != nil {
		return errors.Join(errProductMenuSave, err)
	}
	defer os.Remove(draft)
	var backup string
	if e.issue != nil {
		backup, _, err = writePrivateMenuFile(dir, "menu.json.invalid-*.backup", e.revision.data)
		if err != nil {
			return errors.Join(errProductMenuBackup, err)
		}
		defer func() {
			if backup != "" {
				_ = os.Remove(backup)
			}
		}()
	}
	if err := e.checkRevision(); err != nil {
		return err
	}
	if e.revision.exists {
		// There is no portable compare-and-rename. An independent writer can
		// still change the path between the final check and this rename.
		err = os.Rename(draft, e.path)
	} else {
		err = os.Link(draft, e.path)
		if errors.Is(err, os.ErrExist) {
			return errors.Join(errProductMenuConflict, err)
		}
	}
	if err != nil {
		return errors.Join(errProductMenuSave, err)
	}
	backup = "" // Keep the user's original malformed bytes after a successful repair.
	// Anchor subsequent saves from this window to the file we just published,
	// even if another writer replaces it immediately after this write.
	e.revision = productMenuRevision{parent: e.revision.parent, info: info, data: data, exists: true}
	e.config, _ = parseProductMenuConfig(data)
	e.issue = nil
	return nil
}

func writePrivateMenuFile(dir, pattern string, data []byte) (string, os.FileInfo, error) {
	file, err := createPrivateMenuFile(dir, pattern)
	if err != nil {
		return "", nil, err
	}
	_, err = file.Write(data)
	if err == nil {
		err = file.Sync()
	}
	// Windows Lstat resolves the file ID lazily. Capture it from the open
	// handle while the staging name still exists, before rename or unlink.
	var info os.FileInfo
	if err == nil {
		info, err = file.Stat()
	}
	if err := errors.Join(err, file.Close()); err != nil {
		_ = os.Remove(file.Name())
		return "", nil, err
	}
	return file.Name(), info, nil
}

func (p *ProductMenuPolicy) forManifest(manifest Manifest) *ProductMenuPolicy {
	if p == nil || !p.active || !IsOpenDeskProduct(manifest) || !manifest.Tray.Enabled {
		return nil
	}
	return p
}

func (p *ProductMenuPolicy) hidesItem(id string) bool {
	return p != nil && slices.Contains(p.hidden, id)
}

func (p *ProductMenuPolicy) allowsProductMenuAction(id string) bool {
	switch id {
	case ActionProductMenuConfig:
		return p != nil && !p.linkOnly
	default:
		return true
	}
}

func productMenuConfigFileInfo(path string) (os.FileInfo, error) {
	info, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, errProductMenuRegular
	}
	return info, nil
}

func openProductMenuConfig(path string) (*os.File, error) {
	dir := filepath.Dir(path)
	parent, err := os.Lstat(dir)
	if err != nil || !parent.IsDir() {
		return nil, errors.Join(errProductMenuDirectory, err)
	}
	info, err := productMenuConfigFileInfo(path)
	if err != nil {
		return nil, err
	}
	file, err := os.OpenFile(path, os.O_RDONLY|productMenuReadFlags, 0)
	if err != nil {
		return nil, err
	}
	opened, err := file.Stat()
	if err != nil {
		_ = file.Close()
		return nil, err
	}
	current, currentErr := productMenuConfigFileInfo(path)
	now, parentErr := os.Lstat(dir)
	if currentErr != nil || parentErr != nil || !os.SameFile(info, opened) || !os.SameFile(current, opened) || !os.SameFile(parent, now) {
		_ = file.Close()
		return nil, errors.Join(errProductMenuChanged, currentErr, parentErr)
	}
	if opened.Size() > productMenuConfigLimit {
		_ = file.Close()
		return nil, errProductMenuSize
	}
	return file, nil
}

func readProductMenuConfig(path string) ([]byte, error) {
	file, err := openProductMenuConfig(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	return readProductMenuConfigBytes(file)
}

func readProductMenuConfigBytes(file *os.File) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(file, productMenuConfigLimit+1))
	if len(data) > productMenuConfigLimit {
		return nil, errProductMenuSize
	}
	return data, err
}

type productMenuIssue struct {
	key, message string
	params       map[string]any
}

func (e *productMenuIssue) Error() string {
	message := e.message
	for key, value := range e.params {
		message = strings.ReplaceAll(message, "{"+key+"}", fmt.Sprint(value))
	}
	return message
}

var (
	errProductMenuDirectory  = &productMenuIssue{key: "directory", message: "The OpenDesk data folder is unavailable."}
	errProductMenuRegular    = &productMenuIssue{key: "regular", message: "menu.json must be a regular file, not a symbolic link or special file."}
	errProductMenuChanged    = &productMenuIssue{key: "changed", message: "The configuration file changed while opening. Try again."}
	errProductMenuSize       = &productMenuIssue{key: "size", message: "menu.json must be at most 16 KiB."}
	errProductMenuFuture     = &productMenuIssue{key: "futureVersion", message: "menu.json was written for a newer menu configuration version. Open its folder to recover it, or use a newer OpenDesk."}
	errProductMenuConflict   = &productMenuIssue{key: "conflict", message: "menu.json changed after Menu Configuration was opened. Reopen Menu Configuration and try again."}
	errProductMenuBackup     = &productMenuIssue{key: "backup", message: "OpenDesk could not back up the invalid menu.json. Nothing was replaced."}
	errProductMenuSave       = &productMenuIssue{key: "save", message: "OpenDesk could not save menu.json."}
	errProductMenuPermission = &productMenuIssue{key: "permission", message: "OpenDesk cannot access menu.json. Check that you can read and write the file and folder."}
)

// ProductMenuConfigDiagnostic describes an error without disclosing config text
// or filesystem errors containing details unrelated to recovery.
func ProductMenuConfigDiagnostic(err error) string {
	var issue *productMenuIssue
	if errors.Is(err, os.ErrPermission) && errors.Is(err, errProductMenuSave) {
		issue = errProductMenuPermission
	} else if !errors.As(err, &issue) {
		switch {
		case errors.Is(err, os.ErrPermission):
			issue = errProductMenuPermission
		case errors.Is(err, os.ErrNotExist):
			issue = &productMenuIssue{key: "missing", message: "menu.json is no longer there. Open Menu Configuration to create a fresh copy."}
		default:
			issue = &productMenuIssue{key: "file", message: "OpenDesk could not read or create menu.json."}
		}
	}
	return localization.TranslateWithFallback("menu.configIssue."+issue.key, issue.message, issue.params)
}

type productMenuConfig struct {
	hidden []string
	order  []string
}

func parseProductMenuConfig(data []byte) (productMenuConfig, error) {
	var config productMenuConfig
	// Detect newer schemas even if they have unknown fields or trailing data.
	if hasFutureProductMenuVersion(data) {
		return config, errProductMenuFuture
	}
	if !utf8.Valid(data) {
		return config, &productMenuIssue{key: "encoding", message: "menu.json must be UTF-8 text."}
	}
	// Validate syntax before interpreting fields so an incomplete value can
	// report its position instead of looking like an unsupported setting.
	if !json.Valid(data) {
		var first json.RawMessage
		decoder := json.NewDecoder(bytes.NewReader(data))
		err := decoder.Decode(&first)
		if err == nil {
			return config, &productMenuIssue{key: "trailing", message: "Unexpected content after the JSON object."}
		}
		offset := len(data) + 1
		var syntax *json.SyntaxError
		if errors.As(err, &syntax) && syntax.Offset > 0 {
			offset = int(syntax.Offset)
		}
		return config, &productMenuIssue{key: "syntax", message: "Invalid JSON at byte {offset}.", params: map[string]any{"offset": offset}}
	}
	objectRequired := &productMenuIssue{key: "object", message: "menu.json must contain one JSON object."}
	decoder := json.NewDecoder(bytes.NewReader(data))
	if token, err := decoder.Token(); err != nil || token != json.Delim('{') {
		return config, objectRequired
	}
	var fields []string
	values := make(map[string]json.RawMessage)
	for decoder.More() {
		token, err := decoder.Token()
		if err != nil {
			return config, objectRequired
		}
		key, _ := token.(string)
		if _, ok := values[key]; ok {
			return config, &productMenuIssue{key: "duplicateField", message: "Duplicate field {field}.", params: map[string]any{"field": key}}
		}
		var raw json.RawMessage
		if err := decoder.Decode(&raw); err != nil {
			return config, objectRequired
		}
		fields, values[key] = append(fields, key), raw
	}
	if token, err := decoder.Token(); err != nil || token != json.Delim('}') {
		return config, objectRequired
	}
	if values["schemaVersion"] == nil {
		return config, &productMenuIssue{key: "versionRequired", message: "Add schemaVersion with the integer 1 or 2."}
	}
	var version int
	if err := json.Unmarshal(values["schemaVersion"], &version); err != nil || (version != 1 && version != productMenuSchemaVersion) {
		return config, &productMenuIssue{key: "version", message: "schemaVersion must be the integer 1 or 2."}
	}
	for _, key := range fields {
		raw := values[key]
		var err error
		switch {
		case key == "schemaVersion":
		case key == "shortcuts" && version == 1:
			_, err = decodeProductMenuIDs(raw, key, legacyPromptShortcut)
		case key == "hiddenBuiltinItems" && version == 1:
			config.hidden, err = decodeProductMenuIDs(raw, key, menuItemExamples, menuItemAPIDocs)
		case key == "hiddenBuiltinItems":
			config.hidden, err = decodePersistedProductMenuLayout(raw, key)
		case key == "builtinItemOrder" && version == productMenuSchemaVersion:
			config.order, err = decodePersistedProductMenuLayout(raw, key)
		default:
			return productMenuConfig{}, &productMenuIssue{key: "unknown", message: "Unknown field for this schemaVersion."}
		}
		if err != nil {
			return productMenuConfig{}, err
		}
	}
	return config, nil
}

// Accept and discard retired IDs when reading older files. Editor writes only
// accept current layout IDs. Reading a file leaves its contents intact.
func decodePersistedProductMenuLayout(raw []byte, key string) ([]string, error) {
	allowed := append(slices.Clone(productMenuLayoutIDs), retiredPromptMenuItem, retiredAssistantMenuItem)
	ids, err := decodeProductMenuIDs(raw, key, allowed...)
	return slices.DeleteFunc(ids, func(id string) bool {
		return id == retiredPromptMenuItem || id == retiredAssistantMenuItem
	}), err
}

func hasFutureProductMenuVersion(data []byte) bool {
	decoder := json.NewDecoder(bytes.NewReader(data))
	if token, err := decoder.Token(); err != nil || token != json.Delim('{') {
		return false
	}
	for decoder.More() {
		key, err := decoder.Token()
		var value json.RawMessage
		if err != nil || decoder.Decode(&value) != nil {
			return false
		}
		if key == "schemaVersion" {
			version, _ := strconv.ParseFloat(string(value), 64)
			if version > productMenuSchemaVersion {
				return true
			}
		}
	}
	return false
}

func decodeProductMenuIDs(raw []byte, field string, allowed ...string) ([]string, error) {
	var values []json.RawMessage
	if err := json.Unmarshal(raw, &values); err != nil || values == nil {
		return nil, &productMenuIssue{key: "array", message: "{field} must be an array of menu IDs.", params: map[string]any{"field": field}}
	}
	ids := make([]string, 0, len(values))
	for _, raw := range values {
		var id string
		_ = json.Unmarshal(raw, &id) // Non-string values are rejected as empty IDs.
		ids = append(ids, id)
	}
	return ids, validateProductMenuIDs(field, ids, allowed)
}

func validateProductMenuIDs(field string, ids, allowed []string) error {
	for index, id := range ids {
		location := fmt.Sprintf("%s[%d]", field, index)
		if !slices.Contains(allowed, id) {
			return &productMenuIssue{key: "item", message: "{location} must be one of: {allowed}.", params: map[string]any{"location": location, "allowed": strings.Join(allowed, ", ")}}
		}
		if slices.Contains(ids[:index], id) {
			return &productMenuIssue{key: "duplicateID", message: "{location} repeats a menu ID.", params: map[string]any{"location": location}}
		}
	}
	return nil
}
