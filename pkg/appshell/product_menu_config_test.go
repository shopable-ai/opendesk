package appshell

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"

	"opendesk/pkg/appdata"
	"opendesk/pkg/localization"
)

func TestProductMenuConfigDefaultAndExclusiveTemplate(t *testing.T) {
	home := t.TempDir()
	policy, err := LoadProductMenuConfig(map[string]string{"HOME": home})
	if err != nil {
		t.Fatal(err)
	}
	wantPath := filepath.Join(home, ".opendesk", "apps", OpenDeskProductPackageID, "menu.json")
	if _, err := os.Stat(wantPath); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("loading created the file or failed to check it: %v", err)
	}
	if len(policy.hidden) != 0 {
		t.Fatalf("missing file should use safe defaults: %+v", policy)
	}
	path, err := policy.EnsureConfigFile()
	if err != nil || path != wantPath {
		t.Fatalf("EnsureConfigFile() = %q, %v; want %q", path, err, wantPath)
	}
	body, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if config, err := parseProductMenuConfig(body); err != nil || len(config.order) != 0 || len(config.hidden) != 0 {
		t.Fatalf("template is not a valid default: %+v, %v", config, err)
	}
	writeMenuFixture(t, path, "in-progress user edit")
	if reopened, err := policy.EnsureConfigFile(); err != nil || reopened != path {
		t.Fatalf("opening existing invalid file: %q, %v", reopened, err)
	}
	if err := policy.CheckEditorFile(); err != nil {
		t.Fatalf("malformed content should remain editable: %v", err)
	}
	if body, err := os.ReadFile(path); err != nil || string(body) != "in-progress user edit" {
		t.Fatalf("existing file changed: %q, %v", body, err)
	}
}

func TestProductMenuConfigConcurrentFirstOpen(t *testing.T) {
	root := t.TempDir()
	env := map[string]string{appdata.RootEnvironment: root}
	policy, err := LoadProductMenuConfig(env)
	if err != nil {
		t.Fatal(err)
	}
	wantPath := filepath.Join(root, "menu.json")
	const callers = 24
	type result struct {
		path string
		err  error
	}
	ready := make(chan struct{}, callers)
	start := make(chan struct{})
	results := make(chan result, callers)
	for range callers {
		go func() {
			ready <- struct{}{}
			<-start
			path, err := policy.EnsureConfigFile()
			if err == nil {
				err = policy.CheckEditorFile()
			}
			if err == nil {
				// The file must already be complete when it is handed to an opener.
				var body []byte
				if body, err = os.ReadFile(path); err == nil {
					_, err = parseProductMenuConfig(body)
				}
			}
			results <- result{path, err}
		}()
	}
	for range callers {
		<-ready
	}
	close(start)
	for range callers {
		if got := <-results; got.err != nil || got.path != wantPath {
			t.Errorf("concurrent first open returned %q, %v; want %q", got.path, got.err, wantPath)
		}
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 || entries[0].Name() != "menu.json" {
		t.Fatalf("first open should leave only menu.json, got %v", entries)
	}
}

func TestProductMenuConfigRejectsWholeInvalidOverlay(t *testing.T) {
	for _, tc := range []struct{ name, body, issueKey, detail string }{
		{"version missing", `{}`, "versionRequired", "schemaVersion"},
		{"version unsupported", `{"schemaVersion":3}`, "futureVersion", "newer"},
		{"version invalid", `{"schemaVersion":0}`, "version", "schemaVersion"},
		{"malformed", `{"schemaVersion":?}`, "syntax", "byte 18"},
		{"invalid UTF-8", "{\"schemaVersion\":1}\n\xff", "encoding", ""},
		{"trailing document", `{"schemaVersion":1} {}`, "trailing", "unexpected content"},
		{"duplicate field", `{"schemaVersion":1,"shortcuts":[],"shortc\u0075ts":[]}`, "duplicateField", "duplicate field shortcuts"},
		{"duplicate ID", `{"schemaVersion":1,"hiddenBuiltinItems":["open-examples","open-examples"]}`, "duplicateID", "hiddenBuiltinItems[1]"},
		{"duplicate shortcut", `{"schemaVersion":1,"shortcuts":["prompt-shortcuts","prompt-shortcuts"]}`, "duplicateID", "shortcuts[1]"},
		{"unknown field", `{"schemaVersion":1,"raw-user-value":true}`, "unknown", "unknown field"},
		{"unknown tool", `{"schemaVersion":1,"shortcuts":["raw-user-value"],"hiddenBuiltinItems":["open-examples"]}`, "item", "shortcuts[0]"},
		{"protected item", `{"schemaVersion":1,"shortcuts":[],"hiddenBuiltinItems":["opendesk.quit"]}`, "item", "hiddenBuiltinItems[0]"},
		{"null array", `{"schemaVersion":1,"shortcuts":null}`, "array", "shortcuts"},
		{"oversized", `{"schemaVersion":1}` + strings.Repeat(" ", productMenuConfigLimit), "size", "16 KiB"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			root := t.TempDir()
			path := filepath.Join(root, "menu.json")
			writeMenuFixture(t, path, tc.body)
			policy, err := LoadProductMenuConfig(map[string]string{appdata.RootEnvironment: root})
			var issue *productMenuIssue
			if !errors.As(err, &issue) || issue.key != tc.issueKey {
				t.Fatalf("load error = %v, want issue %q", err, tc.issueKey)
			}
			if message := err.Error(); !strings.Contains(strings.ToLower(message), strings.ToLower(tc.detail)) || strings.Contains(message, "raw-user-value") {
				t.Fatalf("unexpected error: %q; want detail %q and no raw data", message, tc.detail)
			}
			if diagnostic := ProductMenuConfigDiagnostic(err); strings.TrimSpace(diagnostic) == "" || strings.Contains(diagnostic, "raw-user-value") {
				t.Fatalf("unexpected user diagnostic: %q; want guidance without raw data", diagnostic)
			}
			if !policy.allowsProductMenuAction(ActionProductMenuConfig) || len(policy.hidden) != 0 {
				t.Fatalf("invalid overlay changed defaults: %+v", policy)
			}
			if body, err := os.ReadFile(path); err != nil || string(body) != tc.body {
				t.Fatal("invalid user data was changed", err)
			}
		})
	}
}

func TestProductMenuConfigDoesNotFollowSymlink(t *testing.T) {
	root := t.TempDir()
	target := filepath.Join(root, "target.json")
	writeMenuFixture(t, target, `{"schemaVersion":1,"shortcuts":[]}`)
	if err := os.Symlink(target, filepath.Join(root, "menu.json")); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	policy, err := LoadProductMenuConfig(map[string]string{appdata.RootEnvironment: root})
	if err == nil || !policy.allowsProductMenuAction(ActionProductMenuConfig) {
		t.Fatalf("symlink was accepted: %+v, %v", policy, err)
	}
	if _, err := policy.EnsureConfigFile(); err == nil {
		t.Fatal("editor path must not follow a symlink")
	}
	if err := policy.CheckEditorFile(); err == nil {
		t.Fatal("editor handoff must not follow a symlink")
	}
	if got, reveal, err := policy.ConfigFinderTarget(); err != nil || reveal || got != root {
		t.Fatalf("Finder target for symlink = (%q, %t, %v), want containing folder %q", got, reveal, err, root)
	}
}

func TestProductMenuConfigFinderTarget(t *testing.T) {
	root := filepath.Join(t.TempDir(), "app-data")
	policy, err := LoadProductMenuConfig(map[string]string{appdata.RootEnvironment: root})
	if err != nil {
		t.Fatal(err)
	}
	check := func(wantPath string, wantReveal bool) {
		t.Helper()
		if got, reveal, err := policy.ConfigFinderTarget(); err != nil || got != wantPath || reveal != wantReveal {
			t.Fatalf("Finder target = (%q, %t, %v), want (%q, %t, nil)", got, reveal, err, wantPath, wantReveal)
		}
	}
	check(root, false)
	path := filepath.Join(root, "menu.json")
	if _, err := os.Lstat(path); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("Finder lookup must not create menu.json: %v", err)
	}
	// Invalid contents still have a file the user can reveal and repair.
	writeMenuFixture(t, path, "incomplete user edit")
	check(path, true)
	if err := os.Rename(root, root+".moved"); err != nil {
		t.Fatal(err)
	}
	if got, reveal, err := policy.ConfigFinderTarget(); err == nil || got != "" || reveal {
		t.Fatalf("Finder target after folder moved = (%q, %t, %v), want no target", got, reveal, err)
	}
}

func TestProductMenuConfigRechecksEditorPath(t *testing.T) {
	root := t.TempDir()
	policy, err := LoadProductMenuConfig(map[string]string{appdata.RootEnvironment: root})
	if err != nil {
		t.Fatal(err)
	}
	path, err := policy.EnsureConfigFile()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := policy.CheckEditorFile(); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("editor handoff after removal = %v, want missing file", err)
	}
	if err := os.Mkdir(path, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := policy.CheckEditorFile(); err == nil {
		t.Fatal("editor handoff accepted a directory in place of menu.json")
	}
	if _, err := policy.EnsureConfigFile(); err == nil {
		t.Fatal("reopening must reject a directory in place of menu.json")
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	// A valid file at the size limit is editable. One more byte is rejected
	// even when it would not change the JSON interpretation.
	body := `{"schemaVersion":1}`
	body += strings.Repeat(" ", 16*1024-len(body))
	writeMenuFixture(t, path, body)
	if err := policy.CheckEditorFile(); err != nil {
		t.Fatalf("editor handoff rejected a file at the size limit: %v", err)
	}
	writeMenuFixture(t, path, body+"\n")
	if err := policy.CheckEditorFile(); err == nil {
		t.Fatal("editor handoff accepted an oversized replacement")
	}
}

func TestProductMenuConfigRestartAndRecovery(t *testing.T) {
	root := t.TempDir()
	env := map[string]string{appdata.RootEnvironment: root}
	load := func() *ProductMenuPolicy {
		t.Helper()
		policy, err := LoadProductMenuConfig(env)
		if err != nil {
			t.Fatal(err)
		}
		return policy
	}
	check := func(policy *ProductMenuPolicy, compact bool) {
		t.Helper()
		if policy.hidesItem(menuItemExamples) != compact || policy.hidesItem(menuItemAPIDocs) != compact ||
			!policy.allowsProductMenuAction(ActionProductMenuConfig) {
			t.Fatalf("unexpected policy: %+v; want compact = %t", policy, compact)
		}
	}
	initial := load()
	if err := initial.ReviewConfigFile(); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("review before creation = %v, want missing file", err)
	}
	path, err := initial.EnsureConfigFile()
	if err != nil {
		t.Fatal(err)
	}
	body := `{ "hiddenBuiltinItems": ["open-api-docs", "open-examples"], "shortcuts": [], "schemaVersion": 1 }` + "\r\n"
	bad := `{"schemaVersion":?}`
	writeMenuFixture(t, path, bad)
	if err := initial.ReviewConfigFile(); err == nil || !strings.Contains(strings.ToLower(err.Error()), "byte 18") {
		t.Fatalf("review should report the syntax error position: %v", err)
	}
	if got, err := os.ReadFile(path); err != nil || string(got) != bad {
		t.Fatalf("review altered the invalid file: %q, %v", got, err)
	}
	writeMenuFixture(t, path, body)
	if err := initial.ReviewConfigFile(); err != nil {
		t.Fatalf("review rejected the repaired file: %v", err)
	}
	check(initial, false)
	compact := load()
	check(compact, true)
	backup := path + ".backup"
	if err := os.Rename(path, backup); err != nil {
		t.Fatal(err)
	}
	check(compact, true)
	check(load(), false)
	if _, err := os.Lstat(path); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("recovery startup must not recreate menu.json: %v", err)
	}
	if got, err := os.ReadFile(backup); err != nil || string(got) != body {
		t.Fatalf("saved configuration changed: %q, %v", got, err)
	}
}

func TestPersonalProductMenuCompositionAndDispatch(t *testing.T) {
	manifest := personalMenuManifest(t)
	root := t.TempDir()
	env := map[string]string{appdata.RootEnvironment: root}
	defaultPolicy, err := LoadProductMenuConfig(env)
	if err != nil {
		t.Fatal(err)
	}
	defaultItems := nativeMenuWithProductPolicy(manifest, defaultPolicy)
	recorder := slices.IndexFunc(defaultItems, func(item nativeMenuItem) bool { return item.ID == ActionRecorder })
	if recorder < 0 || recorder+1 >= len(defaultItems) || defaultItems[recorder+1].Type != "separator" {
		t.Fatal("default additions are missing or misplaced")
	}

	path := filepath.Join(root, "menu.json")
	writeMenuFixture(t, path, `{"schemaVersion":1,"shortcuts":[],"hiddenBuiltinItems":["open-examples","open-api-docs"]}`)
	compact, err := LoadProductMenuConfig(env)
	if err != nil {
		t.Fatal(err)
	}
	writeMenuFixture(t, path, `{"schemaVersion":1,"shortcuts":["prompt-shortcuts"],"hiddenBuiltinItems":["open-examples"]}`)
	legacy, err := LoadProductMenuConfig(env)
	if err != nil {
		t.Fatalf("old opt-in must not invalidate the overlay: %v", err)
	}
	writeMenuFixture(t, path, `{"schemaVersion":2,"hiddenBuiltinItems":["open-ai-assistant","open-examples"],"builtinItemOrder":["open-ai-assistant","opendesk.recorder"]}`)
	legacyLayout, err := LoadProductMenuConfig(env)
	if err != nil {
		t.Fatalf("retired layout IDs must not invalidate the overlay: %v", err)
	}
	for _, tc := range []struct {
		name   string
		policy *ProductMenuPolicy
		absent []string
	}{
		{"trusted defaults", defaultPolicy, []string{retiredPromptMenuItem, retiredAssistantMenuItem}},
		{"trusted compact snapshot", compact, []string{retiredPromptMenuItem, retiredAssistantMenuItem, menuItemExamples, menuItemAPIDocs}},
		{"legacy opt-in", legacy, []string{retiredPromptMenuItem, retiredAssistantMenuItem, menuItemExamples}},
		{"legacy layout", legacyLayout, []string{retiredPromptMenuItem, retiredAssistantMenuItem, menuItemExamples}},
		{"untrusted original menu", nil, []string{retiredPromptMenuItem, retiredAssistantMenuItem}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			menu := nativeMenuWithProductPolicy(manifest, tc.policy)
			absent := append(slices.Clone(tc.absent), ActionProductMenuConfig)
			for _, id := range absent {
				if _, ok := findNativeMenuItem(menu, id); ok {
					t.Errorf("unexpected menu entry %q", id)
				}
			}
			for _, item := range []string{ActionOpen, ActionRecorder, ActionQuit, ActionProductInstallFlow} {
				if _, ok := findNativeMenuItem(menu, item); !ok {
					t.Errorf("core item missing: %s", item)
				}
			}
			if tc.policy != nil {
				for i, item := range menu {
					if item.Type == "separator" && (i == 0 || i == len(menu)-1 || menu[i-1].Type == "separator") {
						t.Errorf("redundant separator at %d", i)
					}
				}
			}
			shell, err := NewWithProductMenu(manifest, nil, tc.policy)
			if err != nil {
				t.Fatal(err)
			}
			var config, business []string
			if err := shell.BindPersonalMenuConfigAction(func(event ActionEvent) error {
				config = append(config, event.ID)
				return nil
			}); err != nil {
				t.Fatal(err)
			}
			if err := shell.BindActionSink(func(event ActionEvent) error {
				business = append(business, event.ID)
				return nil
			}); err != nil {
				t.Fatal(err)
			}
			for _, id := range []string{retiredPromptMenuItem, retiredAssistantMenuItem, ActionProductMenuConfig, menuItemExamples, menuItemAPIDocs} {
				shell.DispatchMenuItem(id, "tray-menu")
				if _, ok := shell.MenuItemState(id); ok == slices.Contains(absent, id) {
					t.Errorf("shell/native state diverged for %q", id)
				}
			}
			if err := shell.DispatchAction(ActionProductMenuConfig, "tray-menu"); err != nil || len(config) != 0 {
				t.Fatalf("hidden menu configuration action dispatched: %v, %v", err, config)
			}
			wantBusiness := withoutMenuIDs([]string{menuItemExamples, menuItemAPIDocs}, tc.absent)
			for i, id := range wantBusiness {
				wantBusiness[i], _ = manifest.MenuAction(id)
			}
			if !slices.Equal(business, wantBusiness) {
				t.Fatalf("unexpected business dispatch: got %v, want %v", business, wantBusiness)
			}
			if tc.policy == compact {
				if err := shell.DispatchAction(ActionProductExamples, "tray-menu"); err != nil || len(business) != 0 {
					t.Fatalf("raw tray callback bypassed the hidden item: %v, %v", err, business)
				}
				if err := shell.DispatchAction(ActionProductExamples, "official-window"); err != nil || !slices.Equal(business, []string{ActionProductExamples}) {
					t.Fatalf("hiding the tray item broke its official action: %v, %v", err, business)
				}
			}
		})
	}
}

func TestPersonalProductMenuNativeQuitRequestsJavaScriptDecision(t *testing.T) {
	manifest := personalMenuManifest(t)
	policy, err := LoadProductMenuConfig(map[string]string{appdata.RootEnvironment: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name   string
		policy *ProductMenuPolicy
	}{
		{"trusted product", policy},
		{"product manifest without trust", nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			native := &fakeNative{}
			shell, err := NewWithProductMenu(manifest, native, tc.policy)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(shell.CancelAsync)
			quitCalls := 0
			shell.SetQuitHook(func() { quitCalls++ })
			if err := shell.Start(context.Background()); err != nil {
				t.Fatal(err)
			}
			// Select Quit before the JS action sink is ready.
			native.handler(ActionQuit, "tray-menu")
			if tc.policy == nil {
				if quitCalls != 1 || shell.State() != StateQuitting {
					t.Fatalf("native quit did not shut down: hook=%d state=%s", quitCalls, shell.State())
				}
				return
			}
			if err := shell.DispatchAction(ActionUserQuitRequested, "tray-menu"); err != nil {
				t.Fatal(err)
			}
			var events []ActionEvent
			if err := shell.BindActionSink(func(event ActionEvent) error {
				events = append(events, event)
				return nil
			}); err != nil {
				t.Fatal(err)
			}
			want := []ActionEvent{{ID: "app.quit-requested", Source: "tray-menu"}}
			if !slices.Equal(events, want) || quitCalls != 0 || shell.State() != StateRunning {
				t.Fatalf("native request should reach JS without quitting: events=%+v hook=%d state=%s", events, quitCalls, shell.State())
			}
			if err := shell.RequestQuit(); err != nil {
				t.Fatal(err)
			}
			if !slices.Equal(events, want) || quitCalls != 1 || shell.State() != StateQuitting {
				t.Fatalf("programmatic quit should shut down directly: events=%+v hook=%d state=%s", events, quitCalls, shell.State())
			}
		})
	}
}

func TestPersonalProductMenuNativeQuitDoesNotForceShutdownOnQueueOverflow(t *testing.T) {
	policy, err := LoadProductMenuConfig(map[string]string{appdata.RootEnvironment: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	shell, err := NewWithProductMenu(personalMenuManifest(t), nil, policy)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(shell.CancelAsync)
	for range pendingEventCapacity {
		if err := shell.DispatchAction(ActionProductAPIDocs, "tray-menu"); err != nil {
			t.Fatal(err)
		}
	}
	shell.DispatchMenuItem(ActionQuit, "tray-menu")
	if shell.State() != StateRunning || shell.TerminalError() != nil {
		t.Fatalf("failed enqueue must leave the app running: state=%s error=%v", shell.State(), shell.TerminalError())
	}
}

func TestPersonalProductMenuLocaleRefreshRetainsPolicy(t *testing.T) {
	manifest := personalMenuManifest(t)
	root := t.TempDir()
	writeMenuFixture(t, filepath.Join(root, "menu.json"), `{"schemaVersion":1,"hiddenBuiltinItems":["open-examples"]}`)
	policy, err := LoadProductMenuConfig(map[string]string{appdata.RootEnvironment: root})
	if err != nil {
		t.Fatal(err)
	}
	manager := localization.ConfigureDefault(localization.Options{
		CatalogDir:     filepath.Join("..", "..", "apps", "opendesk", "locales"),
		PreferencePath: filepath.Join(root, "preferences.json"),
		SystemLocale:   func() (string, error) { return localization.LocaleZhCN, nil },
	})
	t.Cleanup(func() {
		localization.ConfigureDefault(localization.Options{
			PreferencePath: filepath.Join(root, "restore-preferences.json"),
			SystemLocale:   func() (string, error) { return localization.LocaleZhCN, nil },
		})
	})
	native := newRecordingLocalizedNative(nativeMenuWithProductPolicy(manifest, policy))
	host := newLocalizedNativeHost(manifest, native, manager, policy).(*localizedNativeHost)
	for _, tc := range []struct {
		locale string
		label  string
	}{
		{localization.LocaleEnUS, "Settings"},
		{localization.LocaleZhCN, "设置"},
	} {
		if err := host.switchLocale(context.Background(), tc.locale); err != nil {
			t.Fatal(err)
		}
		state, ok := native.snapshot(menuProductSettings)
		if !ok || state.Label == nil || *state.Label != tc.label {
			t.Fatalf("%s: missing localized Settings label %q", tc.locale, tc.label)
		}
		if _, ok := native.snapshot(ActionProductMenuConfig); ok {
			t.Fatal("locale refresh restored the menu configuration entry")
		}
		if _, ok := native.snapshot(menuItemExamples); ok {
			t.Fatal("locale refresh restored a hidden row")
		}
	}
}

func personalMenuManifest(t *testing.T) Manifest {
	t.Helper()
	app, err := LoadPackage(filepath.Join("..", "..", "apps", "opendesk"))
	if err != nil {
		t.Fatal(err)
	}
	return EnsureRecorderMenu(app.Manifest)
}

func withoutMenuIDs(ids, excluded []string) []string {
	return slices.DeleteFunc(ids, func(id string) bool { return slices.Contains(excluded, id) })
}

func writeMenuFixture(t *testing.T, path, body string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestProductMenuV2ExactDefaultAndScopedLayout(t *testing.T) {
	manifest := personalMenuManifest(t)
	root := t.TempDir()
	env := map[string]string{appdata.RootEnvironment: root}
	load := func() *ProductMenuPolicy {
		t.Helper()
		policy, err := LoadProductMenuConfig(env)
		if err != nil {
			t.Fatal(err)
		}
		return policy
	}
	check := func(policy *ProductMenuPolicy, want []string) {
		t.Helper()
		var got []string
		menu := nativeMenuWithProductPolicy(manifest, policy)
		for _, item := range menu {
			if item.Type == "separator" {
				got = append(got, "|")
			} else {
				got = append(got, item.ID)
			}
		}
		if !slices.Equal(got, want) {
			t.Fatalf("menu IDs and separators:\n got %v\nwant %v", got, want)
		}
		settings, _ := findNativeMenuItem(menu, menuProductSettings)
		wantSettings := []string{menuProductLanguage}
		if nativeBrowserStatusAvailable {
			wantSettings = append(wantSettings, menuProductBrowser)
		}
		var gotSettings []string
		for _, item := range settings.Children {
			gotSettings = append(gotSettings, item.ID)
			if item.ID != menuProductLanguage && len(item.Children) != 0 {
				t.Fatalf("unexpected submenu in Settings: %+v", item)
			}
		}
		if !slices.Equal(gotSettings, wantSettings) {
			t.Fatalf("Settings menu = %v, want %v", gotSettings, wantSettings)
		}
	}
	prefix := []string{ActionOpen, ActionProductInstallFlow, "|",
		ActionRecorder, "|",
		"open-scheduler-center", "new-schedule", "|", "open-permissions", "|", menuProductDeveloper, "|"}
	defaults := slices.Concat(prefix, []string{menuProductSettings, "|", menuProductHelp, "|", ActionProductAbout, "|", ActionQuit})
	initial := load()
	check(initial, defaults)
	developer, _ := findNativeMenuItem(nativeMenuWithProductPolicy(manifest, initial), menuProductDeveloper)
	var developerIDs []string
	for _, item := range developer.Children {
		developerIDs = append(developerIDs, item.ID)
	}
	if !slices.Equal(developerIDs, []string{"open-runtime-log", ActionProductStatus, ActionProductLogsOpen, "", ActionProductMeasurement, ActionProductInspectorOpen, "", menuItemAPIDocs, menuItemExamples}) {
		t.Fatalf("unexpected developer menu: %v", developerIDs)
	}
	edit := initial.EditLayout(manifest)
	if !edit.CanSave() || edit.Issue() != nil || !reflect.DeepEqual(edit.Groups(), edit.DefaultGroups()) {
		t.Fatalf("new file editor state: %v, %v", edit.CanSave(), edit.Issue())
	}
	wantGroupIDs := []string{"connections", "tools", "scheduling", "diagnostics", "developer", "developerRuntime", "resources"}
	wantRows := slices.Clone(productMenuLayoutIDs)
	if nativeBrowserStatusAvailable {
		wantGroupIDs = append(wantGroupIDs, "browser")
	} else {
		wantRows = withoutMenuIDs(wantRows, []string{menuProductBrowser})
	}
	wantGroupIDs = append(wantGroupIDs, "support", "about")
	var groupIDs, rowIDs []string
	for _, group := range edit.Groups() {
		groupIDs = append(groupIDs, group.ID)
		for _, row := range group.Items {
			rowIDs = append(rowIDs, row.ID)
			if row.Label == "" || !row.Shown {
				t.Fatalf("incomplete default row: %+v", row)
			}
		}
	}
	if !slices.Equal(groupIDs, wantGroupIDs) || !slices.Equal(rowIDs, wantRows) {
		t.Fatalf("editor scope = %v, %v", groupIDs, rowIDs)
	}
	hidden := []string{"open-scheduler-center", "new-schedule", menuItemExamples, menuItemAPIDocs, menuProductDeveloper, menuProductHelp, ActionProductAbout}
	order := []string{"open-runtime-log", "open-permissions", menuItemAPIDocs, menuItemExamples}
	if err := edit.Save(hidden, order); err != nil {
		t.Fatal(err)
	}
	check(initial, defaults) // No change to the running menu.
	changed := load()
	check(changed, slices.Concat([]string{ActionOpen, ActionProductInstallFlow, "|", ActionRecorder,
		"|", "open-permissions", "|"}, []string{menuProductSettings, "|", ActionQuit}))
	if got := changed.EditLayout(manifest).Groups()[5].Items; len(got) != 1 || got[0].ID != "open-runtime-log" || !got[0].Shown {
		t.Fatalf("editor did not retain the independently configurable runtime log: %+v", got)
	}
	if err := edit.Save(hidden[:len(hidden)-1], order); err != nil {
		t.Fatal(err)
	}
	if _, ok := findNativeMenuItem(nativeMenuWithProductPolicy(manifest, load()), ActionProductAbout); !ok {
		t.Fatal("restoring a single item did not show About")
	}
	if err := edit.Save(nil, nil); err != nil {
		t.Fatal(err)
	}
	check(load(), defaults)
	// Older preferences could move Browser Connection ahead of Install Flow.
	writeMenuFixture(t, initial.ConfigPath(), `{"schemaVersion":2,"builtinItemOrder":["opendesk.menu.browser","opendesk.flow.install"]}`)
	check(load(), defaults)
	writeMenuFixture(t, initial.ConfigPath(), `{"schemaVersion":2,"hiddenBuiltinItems":["opendesk.menu.browser"]}`)
	if _, ok := findNativeMenuItem(nativeMenuWithProductPolicy(manifest, load()), menuProductBrowser); ok {
		t.Fatal("relocating Browser Connection restored a hidden item")
	}
}

func TestProductMenuV2RejectsInvalidLayoutIDs(t *testing.T) {
	for _, tc := range []struct{ field, ids, key string }{
		{"hiddenBuiltinItems", "\"opendesk.open\"", "item"},
		{"builtinItemOrder", "\"opendesk.menu.language\"", "item"},
		{"hiddenBuiltinItems", "\"opendesk.quit\"", "item"},
		{"builtinItemOrder", "\"opendesk.menu.config\"", "item"},
		{"hiddenBuiltinItems", "\"restore-promotions\"", "item"},
		{"builtinItemOrder", "\"opendesk.browser.status\"", "item"},
		{"hiddenBuiltinItems", "\"not-a-menu\"", "item"},
		{"builtinItemOrder", "\"open-examples\",\"open-examples\"", "duplicateID"},
		{"shortcuts", "", "unknown"},
	} {
		t.Run(tc.field+tc.ids, func(t *testing.T) {
			body := `{"schemaVersion":2,"` + tc.field + `":[` + tc.ids + `]}`
			cfg, err := parseProductMenuConfig([]byte(body))
			var issue *productMenuIssue
			if !errors.As(err, &issue) || issue.key != tc.key || cfg.hidden != nil || cfg.order != nil {
				t.Fatalf("invalid layout accepted: %+v, %v", cfg, err)
			}
		})
	}
}

func TestProductMenuEditorReadsLegacyPreferencesWithoutRestoringRetiredTools(t *testing.T) {
	manifest := personalMenuManifest(t)
	for _, body := range []string{
		`{"schemaVersion":1,"shortcuts":["prompt-shortcuts"],"hiddenBuiltinItems":["open-examples"]}`,
		`{"schemaVersion":1,"shortcuts":[],"hiddenBuiltinItems":["open-examples"]}`,
		`{"schemaVersion":2,"hiddenBuiltinItems":["opendesk.prompt-shortcuts","open-ai-assistant","open-examples"],"builtinItemOrder":["new-schedule","open-ai-assistant","opendesk.prompt-shortcuts","open-scheduler-center"]}`,
	} {
		root := t.TempDir()
		path := filepath.Join(root, "menu.json")
		writeMenuFixture(t, path, body)
		policy, err := LoadProductMenuConfig(map[string]string{appdata.RootEnvironment: root})
		if err != nil || !policy.hidesItem(menuItemExamples) {
			t.Fatalf("other saved preferences must still apply: %+v, %v", policy, err)
		}
		editor := policy.EditLayout(manifest)
		tools := editor.Groups()[1].Items
		if len(tools) != 1 || tools[0].ID != ActionRecorder || editor.HasUnavailablePreferences() {
			t.Fatalf("retired entry remains in the layout: %+v", tools)
		}
		if strings.Contains(body, "builtinItemOrder") && !slices.Equal(policy.order, []string{"new-schedule", "open-scheduler-center"}) {
			t.Fatalf("relative order of current entries was lost: %v", policy.order)
		}
		if got, err := os.ReadFile(path); err != nil || string(got) != body {
			t.Fatalf("loading legacy config changed it: %v", err)
		}
		menu := nativeMenuWithProductPolicy(manifest, policy)
		for _, id := range []string{retiredPromptMenuItem, retiredAssistantMenuItem} {
			if _, ok := findNativeMenuItem(menu, id); ok || policy.hidesItem(id) {
				t.Fatalf("retired menu ID %q still affects the layout", id)
			}
			if err := editor.Save([]string{id}, nil); err == nil {
				t.Fatalf("the editor allowed hiding retired row %q", id)
			}
			if err := editor.Save(nil, []string{id}); err == nil {
				t.Fatalf("the editor allowed ordering retired row %q", id)
			}
		}
		if err := editor.Save([]string{menuItemExamples}, policy.order); err != nil {
			t.Fatal(err)
		}
		if got, err := os.ReadFile(path); err != nil || strings.Contains(string(got), "prompt-shortcuts") || strings.Contains(string(got), retiredAssistantMenuItem) || !strings.Contains(string(got), "open-examples") {
			t.Fatalf("save did not retain only current preferences: %s, %v", got, err)
		}
	}
}

func TestProductMenuVisibilityEditKeepsImplicitResourceOrder(t *testing.T) {
	manifest := personalMenuManifest(t)
	root := t.TempDir()
	env := map[string]string{appdata.RootEnvironment: root}
	path := filepath.Join(root, "menu.json")
	previous := []string{"open-runtime-log", "open-permissions"}
	writeMenuFixture(t, path, `{"schemaVersion":2,"builtinItemOrder":["open-runtime-log","open-permissions"]}`)
	policy, err := LoadProductMenuConfig(env)
	if err != nil {
		t.Fatal(err)
	}
	editor := policy.EditLayout(manifest)
	var order []string
	for _, group := range editor.Groups() {
		for _, row := range group.Items {
			order = append(order, row.ID)
		}
	}
	if err := editor.Save([]string{menuItemExamples}, order); err != nil {
		t.Fatal(err)
	}
	updated, err := LoadProductMenuConfig(env)
	if err != nil || !slices.Equal(updated.order, previous) || !updated.hidesItem(menuItemExamples) {
		t.Fatalf("visibility-only save changed stored ordering: %+v, %v", updated, err)
	}
}

func TestProductMenuEditorDoesNotOverwriteStaleOrUnsafeState(t *testing.T) {
	manifest := personalMenuManifest(t)
	for _, scenario := range []string{"edit in place", "replace identical save", "new file", "replace with symlink", "replace directory"} {
		t.Run(scenario, func(t *testing.T) {
			root := filepath.Join(t.TempDir(), "app-data")
			policy, err := LoadProductMenuConfig(map[string]string{appdata.RootEnvironment: root})
			if err != nil {
				t.Fatal(err)
			}
			path := policy.ConfigPath()
			original := `{"schemaVersion":1}`
			if scenario != "new file" {
				writeMenuFixture(t, path, original)
			}
			edit := policy.EditLayout(manifest)
			other := `{"schemaVersion":2,"hiddenBuiltinItems":["open-examples"]}`
			checkPath := path
			switch scenario {
			case "replace identical save":
				if err := edit.Save(nil, nil); err != nil {
					t.Fatal(err)
				}
				if err := os.Rename(path, path+".previous"); err != nil {
					t.Fatal(err)
				}
				other = productMenuConfigTemplate
			case "replace with symlink":
				checkPath = filepath.Join(root, "outside.json")
				if err := os.Remove(path); err != nil {
					t.Fatal(err)
				}
				if err := os.Symlink(checkPath, path); err != nil {
					t.Skipf("symlinks unavailable: %v", err)
				}
			case "replace directory":
				if err := os.Rename(root, root+".old"); err != nil {
					t.Fatal(err)
				}
				if err := os.Mkdir(root, 0o700); err != nil {
					t.Fatal(err)
				}
				other = original
			}
			writeMenuFixture(t, checkPath, other)
			if err := edit.Save(nil, nil); !errors.Is(err, errProductMenuConflict) {
				t.Fatalf("stale save returned %v", err)
			}
			if got, err := os.ReadFile(checkPath); err != nil || string(got) != other {
				t.Fatalf("stale save changed the file: %q, %v", got, err)
			}
			if scenario == "replace with symlink" {
				blocked := policy.EditLayout(manifest)
				if blocked.CanSave() || !errors.Is(blocked.Save(nil, nil), errProductMenuRegular) {
					t.Fatalf("symlink draft is writable: %v", blocked.Issue())
				}
				if _, err := os.Readlink(path); err != nil {
					t.Fatal(err)
				}
			}
		})
	}
}

func TestProductMenuEditorProtectsFutureAndBacksUpMalformedBytes(t *testing.T) {
	manifest := personalMenuManifest(t)
	root := t.TempDir()
	policy, err := LoadProductMenuConfig(map[string]string{appdata.RootEnvironment: root})
	if err != nil {
		t.Fatal(err)
	}
	path := policy.ConfigPath()
	for _, body := range []string{`{"futureField":true,"schemaVersion":3}`,
		`{"schemaVersion":2,"schemaVersion":4}`, `{"schemaVersion":9999999999999999999999999,`} {
		writeMenuFixture(t, path, body)
		edit := policy.EditLayout(manifest)
		if edit.CanSave() || !errors.Is(edit.Issue(), errProductMenuFuture) || !errors.Is(edit.Save(nil, nil), errProductMenuFuture) {
			t.Fatalf("future schema must be protected: %v", edit.Issue())
		}
		if got, err := os.ReadFile(path); err != nil || string(got) != body {
			t.Fatalf("future contents changed: %q, %v", got, err)
		}
	}
	malformed := "invalid user data \xff\r\n"
	writeMenuFixture(t, path, malformed)
	edit := policy.EditLayout(manifest)
	if !edit.CanSave() || edit.Issue() == nil || !reflect.DeepEqual(edit.Groups(), edit.DefaultGroups()) {
		t.Fatalf("invalid regular file must give recoverable defaults: %v, %v", edit.CanSave(), edit.Issue())
	}
	if entries, err := os.ReadDir(root); err != nil || len(entries) != 1 {
		t.Fatalf("opening the editor wrote files: %v, %v", entries, err)
	}
	if err := edit.Save([]string{ActionOpen}, nil); err == nil {
		t.Fatal("fixed items cannot be saved as hidden")
	}
	if err := edit.Save(nil, nil); err != nil {
		t.Fatal(err)
	}
	backups, err := filepath.Glob(filepath.Join(root, "menu.json.invalid-*.backup"))
	if err != nil || len(backups) != 1 {
		t.Fatalf("expected one private backup: %v, %v", backups, err)
	}
	if got, err := os.ReadFile(backups[0]); err != nil || string(got) != malformed {
		t.Fatalf("backup not byte exact: %q, %v", got, err)
	}
	backup, err := os.Open(backups[0])
	if err != nil {
		t.Fatal(err)
	}
	defer backup.Close()
	if err := checkPrivateMenuFile(backup); err != nil {
		t.Fatalf("backup is not private: %v", err)
	}
	if err := policy.ReviewConfigFile(); err != nil {
		t.Fatalf("repaired layout does not parse: %v", err)
	}
}

func TestProductMenuEditorTemplateOnlyAdoptsItsOwnCreation(t *testing.T) {
	for _, external := range []bool{false, true} {
		t.Run(fmt.Sprintf("external=%t", external), func(t *testing.T) {
			policy, err := LoadProductMenuConfig(map[string]string{appdata.RootEnvironment: t.TempDir()})
			if err != nil {
				t.Fatal(err)
			}
			edit := policy.EditLayout(personalMenuManifest(t))
			if external {
				if err := os.WriteFile(policy.path, []byte(productMenuConfigTemplate), 0600); err != nil {
					t.Fatal(err)
				}
			}
			if path, err := edit.EnsureConfigFile(); path != policy.path || err != nil {
				t.Fatalf("open template: path=%q err=%v", path, err)
			}
			err = edit.Save([]string{menuItemExamples}, []string{})
			if external {
				if !errors.Is(err, errProductMenuConflict) {
					t.Fatalf("draft adopted an external creation: %v", err)
				}
			} else if err != nil {
				t.Fatalf("draft conflicted with its own template: %v", err)
			}
		})
	}
}

func TestHiddenDeveloperMenuAllowsInternalRuntimeLogUpdate(t *testing.T) {
	policy, err := LoadProductMenuConfig(map[string]string{appdata.RootEnvironment: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	policy.hidden = []string{menuProductDeveloper}
	native := &fakeNative{}
	shell, err := NewWithProductMenu(personalMenuManifest(t), native, policy)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	if err := shell.Start(ctx); err != nil {
		t.Fatal(err)
	}
	label, visible := "Run output", true
	if err := shell.UpdateMenuItem(ctx, "open-runtime-log", MenuItemPatch{Label: &label, Visible: &visible}); err != nil {
		t.Fatal(err)
	}
	if state := shell.hiddenMenuState["open-runtime-log"]; state.Label == nil || *state.Label != label {
		t.Fatalf("runtime log state did not update: %+v", state)
	}
	if _, ok := shell.MenuItemState("open-runtime-log"); ok || len(native.updates) != 0 {
		t.Fatal("the runtime update recreated a hidden menu item")
	}
	if err := shell.UpdateMenuItem(ctx, "unknown", MenuItemPatch{Visible: &visible}); err == nil {
		t.Fatal("unknown menu item update succeeded")
	}
}

type replaceableMenuFake struct {
	*localizationFakeNative
	items []nativeMenuItem
	fail  error
}

func (f *replaceableMenuFake) replaceMenu(_ context.Context, items []nativeMenuItem) error {
	if f.fail != nil {
		return f.fail
	}
	f.items = items
	f.state = make(map[string]MenuItemPatch)
	visitNativeMenu(items, func(item nativeMenuItem) {
		if item.ID != "" {
			label := item.Label
			f.state[item.ID] = MenuItemPatch{Label: &label, Enabled: item.Enabled, Visible: item.Visible}
		}
	})
	return nil
}

func TestProductMenuEditorAppliesAndRestoresLiveLayout(t *testing.T) {
	ctx := context.Background()
	manifest := personalMenuManifest(t)
	policy, err := LoadProductMenuConfig(map[string]string{appdata.RootEnvironment: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	systemLocale := "zh-CN"
	manager := localization.ConfigureDefault(localizationTestOptions(t, &systemLocale))
	native := &replaceableMenuFake{localizationFakeNative: newLocalizationFakeNative(manifest)}
	host := newLocalizedNativeHost(manifest, native, manager, policy).(*localizedNativeHost)
	shell, err := NewWithProductMenu(manifest, host, policy)
	if err != nil {
		t.Fatal(err)
	}
	if err := shell.Start(ctx); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(shell.CancelAsync)
	var actions []string
	if err := shell.BindActionSink(func(event ActionEvent) error {
		actions = append(actions, event.ID)
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	draft := policy.EditLayout(manifest)
	save := func(hidden, order []string) {
		t.Helper()
		if saved, err := shell.SaveProductMenu(ctx, draft, hidden, order); err != nil || !saved {
			t.Fatalf("save and apply: saved=%t, err=%v", saved, err)
		}
	}
	save([]string{menuItemExamples, menuProductDeveloper}, []string{"new-schedule", "open-scheduler-center"})
	newSchedule := slices.IndexFunc(native.items, func(item nativeMenuItem) bool { return item.ID == "new-schedule" })
	if newSchedule < 0 || newSchedule+1 >= len(native.items) || native.items[newSchedule+1].ID != "open-scheduler-center" {
		t.Fatal("running menu did not reorder the requested slots")
	}
	for _, id := range []string{menuItemExamples, ActionProductLogsOpen} {
		if _, ok := findNativeMenuItem(native.items, id); ok {
			t.Fatalf("hidden entry %s is still rendered", id)
		}
		native.handler(id, "tray-menu")
	}
	if len(actions) != 0 {
		t.Fatalf("stale menu actions delivered: %v", actions)
	}
	label, enabled := "Runtime log title", false
	if err := shell.UpdateMenuItem(ctx, ActionProductLogsOpen, MenuItemPatch{Label: &label, Enabled: &enabled}); err != nil {
		t.Fatal(err)
	}
	if err := host.switchLocale(ctx, localization.LocaleEnUS); err != nil {
		t.Fatalf("locale refresh did not use the new layout: %v", err)
	}
	save(nil, nil)
	requireNativeLabel(t, native.items, ActionOpen, "Show OpenDesk")
	requireNativeLabel(t, native.items, ActionProductLogsOpen, label)
	if item, _ := findNativeMenuItem(native.items, ActionProductLogsOpen); item.Enabled == nil || *item.Enabled {
		t.Fatalf("restored item lost its disabled state: %+v", item)
	}
	if err := host.switchLocale(ctx, localization.LocaleZhCN); err != nil {
		t.Fatal(err)
	}
	if restored, _ := native.menuState(ActionProductLogsOpen); restored.Label == nil || *restored.Label != label {
		t.Fatalf("locale selection overwrote a restored runtime label: %+v", restored)
	}
	native.handler(menuItemExamples, "tray-menu")
	if !slices.Equal(actions, []string{ActionProductExamples}) {
		t.Fatalf("restored entry did not dispatch: %v", actions)
	}

	native.fail = errors.New("native menu unavailable")
	if saved, err := shell.SaveProductMenu(ctx, draft, []string{menuItemExamples}, []string{}); !saved || !errors.Is(err, native.fail) {
		t.Fatalf("native refresh failure: saved=%t, err=%v", saved, err)
	}
	if _, ok := shell.MenuItemState(menuItemExamples); !ok {
		t.Fatal("refresh failure changed the running action policy")
	}
	reloaded, err := LoadProductMenuConfig(map[string]string{appdata.RootEnvironment: filepath.Dir(policy.path)})
	if err != nil || !reloaded.hidesItem(menuItemExamples) {
		t.Fatalf("refresh failure did not preserve the saved file: %v", err)
	}

	native.fail = nil
	writeMenuFixture(t, policy.path, `{"schemaVersion":2}`)
	if saved, err := shell.SaveProductMenu(ctx, draft, []string{menuItemExamples}, []string{}); saved || !errors.Is(err, errProductMenuConflict) {
		t.Fatalf("conflicting save: saved=%t, err=%v", saved, err)
	}
	if _, ok := findNativeMenuItem(native.items, menuItemExamples); !ok {
		t.Fatal("the conflicting draft was applied to the menu")
	}
}

func TestProductMenuEditorWriteFailureLeavesConfigIntact(t *testing.T) {
	root := t.TempDir()
	policy, err := LoadProductMenuConfig(map[string]string{appdata.RootEnvironment: root})
	if err != nil {
		t.Fatal(err)
	}
	const body = `{"schemaVersion":1,"shortcuts":[]}`
	writeMenuFixture(t, policy.ConfigPath(), body)
	edit := policy.EditLayout(personalMenuManifest(t))
	if err := os.Chmod(root, 0o500); err != nil {
		t.Skipf("cannot set directory read-only: %v", err)
	}
	t.Cleanup(func() { _ = os.Chmod(root, 0o700) })
	if probe, err := os.CreateTemp(root, ".permission-probe-*"); err == nil {
		_ = probe.Close()
		_ = os.Remove(probe.Name())
		t.Skip("filesystem or test runner permits writes to the read-only directory")
	}
	if err := edit.Save(nil, nil); !errors.Is(err, errProductMenuSave) || !errors.Is(err, os.ErrPermission) {
		t.Fatalf("write failure = %v", err)
	}
	if got, err := os.ReadFile(policy.ConfigPath()); err != nil || string(got) != body {
		t.Fatalf("failed save changed the file: %q, %v", got, err)
	}
	if entries, err := os.ReadDir(root); err != nil || len(entries) != 1 {
		t.Fatalf("failed save left files: %v, %v", entries, err)
	}
}
