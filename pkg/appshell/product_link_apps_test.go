package appshell

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"

	"opendesk/pkg/localization"
	"opendesk/pkg/officialconfig"
)

func TestProductLinkAppMenuDispatchAndRefresh(t *testing.T) {
	ctx := context.Background()
	manifest := personalMenuManifest(t)
	var events []ProductLinkAppEvent
	policy := (*ProductMenuPolicy)(nil).WithProductLinkApps([]ProductLinkApp{{Key: "v1", Label: "Example"}}, func(e ProductLinkAppEvent) {
		events = append(events, e)
	})
	native := &replaceableMenuFake{localizationFakeNative: newLocalizationFakeNative(manifest)}
	locale := "en-US"
	manager := localization.NewManager(localizationTestOptions(t, &locale))
	host := newLocalizedNativeHost(manifest, native, manager, policy)
	shell, err := NewWithProductMenu(manifest, host, policy)
	if err != nil {
		t.Fatal(err)
	}
	if err := shell.Start(ctx); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = shell.Teardown() })
	first := linkAppAction("launch", "v1")
	shell.DispatchMenuItem(first, "tray-primary")
	shell.DispatchMenuItem(first, "tray-menu")
	shell.DispatchMenuItem(linkAppAction("rollback", "v1"), "tray-menu")
	shell.DispatchMenuItem(linkAppAdd, "tray-menu")
	next := []ProductLinkApp{{Key: "v2", Label: "Example", HasPrevious: true}}
	refreshErr := errors.New("native menu unavailable")
	native.fail = refreshErr
	if err := shell.RefreshProductLinkApps(ctx, next); !errors.Is(err, refreshErr) {
		t.Fatalf("refresh error = %v, want %v", err, refreshErr)
	}
	shell.DispatchMenuItem(first, "tray-menu")
	shell.DispatchMenuItem(linkAppAction("launch", "v2"), "tray-menu")
	native.fail = nil
	if err := shell.RefreshProductLinkApps(ctx, next); err != nil {
		t.Fatal(err)
	}
	shell.DispatchMenuItem(first, "tray-menu")
	shell.DispatchMenuItem(linkAppAction("launch", "v2"), "tray-menu")
	shell.DispatchMenuItem(linkAppAction("rollback", "v2"), "tray-menu")
	want := []ProductLinkAppEvent{{Action: "launch", Key: "v1"}, {Action: "add"}, {Action: "launch", Key: "v1"}, {Action: "launch", Key: "v2"}, {Action: "rollback", Key: "v2"}}
	if !slices.Equal(events, want) {
		t.Fatalf("unexpected events: %+v", events)
	}
	var projected []string
	visitNativeMenu(native.items, func(item nativeMenuItem) { projected = append(projected, item.ID) })
	if slices.Contains(projected, first) || slices.Contains(projected, ActionProductMenuConfig) {
		t.Fatalf("incorrect link-only menu after refresh: %v", projected)
	}
	recorder := slices.IndexFunc(native.items, func(item nativeMenuItem) bool { return item.ID == ActionRecorder })
	if recorder < 0 || recorder+1 >= len(native.items) || native.items[recorder+1].ID != linkAppAction("launch", "v2") || len(native.items[recorder+1].Children) != 0 {
		t.Fatalf("app must be directly below Recorder: %+v", native.items)
	}
}

func TestManagedProductLinkAppMenu(t *testing.T) {
	manifest := personalMenuManifest(t).WithOfficialProductMenu(officialconfig.Config{
		Actions: map[string]officialconfig.Action{"marketplace": {Visible: true, URL: "https://example.com/mini-apps"}},
	})
	var entries []ProductLinkApp
	for i := 1; i <= 5; i++ {
		entries = append(entries, ProductLinkApp{Key: fmt.Sprint(i), Label: fmt.Sprintf("Example %d", i), PinPosition: i % 5})
	}
	entries[0], entries[2] = entries[2], entries[0]
	base := &ProductMenuPolicy{active: true}
	var events []ProductLinkAppEvent
	for _, count := range []int{0, 4, 5} {
		t.Run(fmt.Sprintf("%d installed", count), func(t *testing.T) {
			var events []ProductLinkAppEvent
			policy := base.WithProductLinkAppManager(entries[:count], func(event ProductLinkAppEvent) { events = append(events, event) })
			want := []string{ActionOpen, ActionRecorder}
			if count > 0 {
				want = append(want, linkAppAction("launch", "1"), linkAppAction("launch", "2"), linkAppAction("launch", "3"), linkAppAction("launch", "4"))
			}
			want = append(want, "|", "open-scheduler-center", "new-schedule", "|", ActionProductInstallFlow, linkAppPrefix+"menu.apps",
				"|", "open-permissions", menuProductSettings, menuProductDeveloper, menuProductHelp, ActionProductAbout, "|", ActionQuit)
			var got []string
			for _, item := range nativeMenuWithProductPolicy(manifest, policy) {
				if item.Type == "separator" {
					got = append(got, "|")
				} else {
					got = append(got, item.ID)
				}
				if item.ID == linkAppPrefix+"menu.apps" {
					wantChildren := []string{ActionProductMarketplace, linkAppAdd, linkAppManage}
					var children []string
					for _, child := range item.Children {
						children = append(children, child.ID)
						if child.Enabled != nil && !*child.Enabled {
							t.Fatalf("menu item %q is disabled", child.ID)
						}
					}
					if !slices.Equal(children, wantChildren) {
						t.Fatalf("Apps submenu = %v, want %v", children, wantChildren)
					}
				}
				if item.ID == menuProductSettings {
					wantSettings := []string{menuProductLanguage}
					if nativeBrowserStatusAvailable {
						wantSettings = append(wantSettings, menuProductBrowser)
					}
					var gotSettings []string
					for _, child := range item.Children {
						gotSettings = append(gotSettings, child.ID)
					}
					if !slices.Equal(gotSettings, wantSettings) {
						t.Fatalf("Settings = %v, want %v", gotSettings, wantSettings)
					}
				}
			}
			if !slices.Equal(got, want) {
				t.Fatalf("menu = %v, want %v", got, want)
			}
			policy.linkApps.dispatch(linkAppManage)
			policy.linkApps.dispatch(linkAppAdd)
			if want := []ProductLinkAppEvent{{Action: "manage"}, {Action: "add"}}; !slices.Equal(events, want) {
				t.Fatalf("events = %+v, want %+v", events, want)
			}
		})
	}
	policy := base.WithProductLinkAppManager(entries, func(event ProductLinkAppEvent) { events = append(events, event) })
	for _, id := range []string{"opendesk.links.more", linkAppAction("launch", "5"), linkAppAction("update", "1"), linkAppAction("launch", "1")} {
		policy.linkApps.dispatch(id)
	}
	if wantEvents := []ProductLinkAppEvent{{Action: "launch", Key: "1"}}; !slices.Equal(events, wantEvents) {
		t.Fatalf("events = %+v, want %+v", events, wantEvents)
	}
	if path := ProductLinkAppMenuPath(entries, "1"); len(path) != 1 || path[0] != "Example 1" {
		t.Fatalf("wrong path for a pinned app: %v", path)
	}
	wantPath := []string{linkAppLabel("apps", "Apps"), linkAppLabel("manageApps", "Manage Apps"), "Example 5", linkAppLabel("wizard.manageOpen", "Open")}
	if path := ProductLinkAppMenuPath(entries, "5"); !slices.Equal(path, wantPath) {
		t.Fatalf("path for an unpinned app = %v, want %v", path, wantPath)
	}
	if path := ProductLinkAppMenuPath(entries, "not-published"); len(path) != 0 {
		t.Fatalf("unpublished app had a menu path: %v", path)
	}
	policy.hidden = []string{ActionRecorder, "open-scheduler-center", "new-schedule", ActionProductInstallFlow, ActionProductAbout}
	items := nativeMenuWithProductPolicy(manifest, policy)
	if len(items) < 7 || items[1].ID != linkAppAction("launch", "1") || items[4].ID != linkAppAction("launch", "4") || items[5].Type != "separator" || items[6].ID != linkAppPrefix+"menu.apps" {
		t.Fatalf("hidden rows displaced pins or left an empty group: %+v", items)
	}
}

func TestProductLinkAppTopLevelCaptions(t *testing.T) {
	prefix := "企业工作流"
	entries := []ProductLinkApp{
		{Key: "prompt", Label: "提示词快捷栏", PinPosition: 1},
		{Key: "long-a", Label: prefix + "甲版", PinPosition: 2},
		{Key: "long-b", Label: prefix + "乙版", PinPosition: 3},
		{Key: "at-limit", Label: prefix + "…", PinPosition: 4},
		{Key: "unpinned", Label: "A longer name in the app management window"},
	}
	want := map[string]string{
		"prompt": "提示词快捷栏", "at-limit": prefix + "…",
		"long-a":   "企业工作… 2",
		"long-b":   "企业工作… 3",
		"unpinned": "A longer n…",
	}
	for _, managed := range []bool{false, true} {
		policy := (*ProductMenuPolicy)(nil).withProductLinkApps(entries, nil, managed)
		menu := projectProductLinkApps([]nativeMenuItem{{ID: ActionRecorder}, {ID: ActionQuit}}, policy)
		management, found := findNativeMenuItem(menu, linkAppPrefix+"menu.manage")
		if !managed && (!found || len(management.Children) != len(entries)) {
			t.Fatalf("missing legacy management rows: %+v", management)
		}
		for i, entry := range entries {
			item, found := findNativeMenuItem(menu, linkAppAction("launch", entry.Key))
			if managed && entry.PinPosition == 0 {
				if found {
					t.Fatal("unpinned app has a launch menu item")
				}
				if path := ProductLinkAppMenuPath(entries, entry.Key); len(path) != 4 || path[2] != entry.Label {
					t.Fatalf("management path lost the full app name: %v", path)
				}
				continue
			}
			if !found || item.Label != want[entry.Key] {
				t.Fatalf("managed=%t: %s caption = %q, want %q", managed, entry.Key, item.Label, want[entry.Key])
			}
			if managed {
				wantPath := []string{item.Label}
				if item.Label != entry.Label {
					wantPath = []string{linkAppLabel("apps", "Apps"), linkAppLabel("manageApps", "Manage Apps"), entry.Label, linkAppLabel("wizard.manageOpen", "Open")}
				}
				if path := ProductLinkAppMenuPath(entries, entry.Key); !slices.Equal(path, wantPath) {
					t.Fatalf("installer path for %s = %v, want %v", entry.Key, path, wantPath)
				}
			} else if name := management.Children[i].Label; name != entry.Label {
				t.Fatalf("management name = %q, want %q", name, entry.Label)
			}
		}
	}
}

func TestLinkAppCaptionDisplayWidth(t *testing.T) {
	for _, test := range []struct{ name, want string }{
		{"提示词快捷栏", "提示词快捷栏"},
		{"提示词快捷栏管理", "提示词快捷…"},
		{"ABCDEFGHIJKL", "ABCDEFGHIJKL"},
		{"ABCDEFGHIJKLM", "ABCDEFGHIJ…"},
		{"AI 提示词管理工具", "AI 提示词…"},
		{"ＡＢＣＤＥＦＧ", "ＡＢＣＤＥ…"},
		{"가나다라마바사", "가나다라마…"},
		{strings.Repeat("é", 13), strings.Repeat("é", 10) + "…"},
	} {
		if got := linkAppCaption(test.name, ""); got != test.want {
			t.Errorf("caption for %q = %q, want %q", test.name, got, test.want)
		}
	}
}

func TestProductMarketplaceNativeMenuDispatch(t *testing.T) {
	for _, test := range []struct {
		name    string
		action  officialconfig.Action
		visible bool
	}{
		{name: "configured", action: officialconfig.Action{Visible: true, URL: "https://example.com/mini-apps"}, visible: true},
		{name: "missing URL", action: officialconfig.Action{Visible: true}},
		{name: "hidden", action: officialconfig.Action{URL: "https://example.com/mini-apps"}},
	} {
		t.Run(test.name, func(t *testing.T) {
			ctx := context.Background()
			manifest := personalMenuManifest(t).WithOfficialProductMenu(officialconfig.Config{
				Actions: map[string]officialconfig.Action{"marketplace": test.action},
			})
			policy := (*ProductMenuPolicy)(nil).WithProductLinkAppManager(nil, nil)
			apps, found := findNativeMenuItem(nativeMenuWithProductPolicy(manifest, policy), linkAppPrefix+"menu.apps")
			if !found {
				t.Fatal("Apps submenu is missing")
			}
			var gotChildren []string
			for _, item := range apps.Children {
				gotChildren = append(gotChildren, item.ID)
			}
			wantChildren := []string{linkAppAdd, linkAppManage}
			if test.visible {
				wantChildren = append([]string{ActionProductMarketplace}, wantChildren...)
			}
			if !slices.Equal(gotChildren, wantChildren) {
				t.Fatalf("Apps submenu = %v, want %v", gotChildren, wantChildren)
			}
			shell, err := NewWithProductMenu(manifest, newLocalizationFakeNative(manifest), policy)
			if err != nil {
				t.Fatal(err)
			}
			if err := shell.Start(ctx); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = shell.Teardown() })
			var events []ActionEvent
			if err := shell.BindActionSink(func(event ActionEvent) error {
				events = append(events, event)
				return nil
			}); err != nil {
				t.Fatal(err)
			}
			shell.DispatchMenuItem(ActionProductMarketplace, "tray-primary")
			shell.DispatchMenuItem(ActionProductMarketplace, "tray-menu")
			var want []ActionEvent
			if test.visible {
				want = []ActionEvent{{ID: ActionProductMarketplace, Source: "tray-menu"}}
			}
			if !slices.Equal(events, want) {
				t.Fatalf("marketplace events = %+v, want %+v", events, want)
			}
		})
	}
}
