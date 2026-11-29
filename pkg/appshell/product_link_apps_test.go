package appshell

import (
	"context"
	"fmt"
	"slices"
	"testing"

	"opendesk/pkg/localization"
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
	if err := shell.RefreshProductLinkApps(ctx, []ProductLinkApp{{Key: "v2", Label: "Example", HasPrevious: true}}); err != nil {
		t.Fatal(err)
	}
	shell.DispatchMenuItem(first, "tray-menu")
	shell.DispatchMenuItem(linkAppAction("launch", "v2"), "tray-menu")
	shell.DispatchMenuItem(linkAppAction("rollback", "v2"), "tray-menu")
	want := []ProductLinkAppEvent{{Action: "launch", Key: "v1"}, {Action: "add"}, {Action: "launch", Key: "v2"}, {Action: "rollback", Key: "v2"}}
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
	manifest := personalMenuManifest(t)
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
					wantChildren := []string{linkAppAdd, "opendesk.marketplace", linkAppManage}
					var children []string
					for _, child := range item.Children {
						children = append(children, child.ID)
						enabled := child.Enabled == nil || *child.Enabled
						if enabled != (child.ID != "opendesk.marketplace") {
							t.Fatalf("unexpected enabled state for %q: %v", child.ID, enabled)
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
	wantPath := []string{linkAppLabel("apps", "Apps"), linkAppLabel("manageApps", "Manage Apps…"), "Example 5", linkAppLabel("wizard.manageOpen", "Open")}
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
