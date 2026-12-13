package appshell

import (
	"context"
	"errors"
	"slices"
	"sort"
	"strconv"
	"strings"
	"unicode"

	"opendesk/pkg/localization"

	"golang.org/x/text/width"
)

// LinkAppPrompt is the internal native dialog used by the desktop product.
type LinkAppPrompt struct {
	Title, Body, Accept, Cancel, InputLabel string
	DefaultCancel                           bool
}

// ProductLinkApp is presentation only. Key identifies one saved release.
type ProductLinkApp struct {
	Key, Label  string
	HasPrevious bool
	PinPosition int // One-based in the managed menu. Zero means unpinned.
}

type ProductLinkAppEvent struct{ Action, Key string }

// WithProductLinkApps enables the link menu on a trusted product policy. On
// Windows the link menu is independent of the macOS built-in layout editor.
func (p *ProductMenuPolicy) WithProductLinkApps(apps []ProductLinkApp, onAction func(ProductLinkAppEvent)) *ProductMenuPolicy {
	return p.withProductLinkApps(apps, onAction, false)
}

// WithProductLinkAppManager enables the macOS product menu and management window.
func (p *ProductMenuPolicy) WithProductLinkAppManager(apps []ProductLinkApp, onAction func(ProductLinkAppEvent)) *ProductMenuPolicy {
	return p.withProductLinkApps(apps, onAction, true)
}

func (p *ProductMenuPolicy) withProductLinkApps(apps []ProductLinkApp, onAction func(ProductLinkAppEvent), managed bool) *ProductMenuPolicy {
	next := ProductMenuPolicy{active: true, linkOnly: true}
	if p != nil {
		next = *p
	}
	next.linkApps = &productLinkApps{items: slices.Clone(apps), onAction: onAction, managed: managed}
	return &next
}

type productLinkApps struct {
	items    []ProductLinkApp
	onAction func(ProductLinkAppEvent)
	managed  bool
}

// Use release keys as tokens so an old menu can never dispatch to a different
// version. Only items in the current projected menu can reach the sink.
const (
	linkAppPrefix = "opendesk.links."
	linkAppAdd    = linkAppPrefix + "add"
	linkAppManage = linkAppPrefix + "manage"
)

func linkAppAction(action, key string) string { return linkAppPrefix + action + "." + key }

func (p *productLinkApps) dispatch(id string) bool {
	if p == nil || p.onAction == nil {
		return false
	}
	if id == linkAppAdd {
		p.onAction(ProductLinkAppEvent{Action: "add"})
		return true
	}
	if p.managed {
		if id == linkAppManage {
			p.onAction(ProductLinkAppEvent{Action: "manage"})
			return true
		}
		for _, row := range p.items {
			if row.PinPosition > 0 && id == linkAppAction("launch", row.Key) {
				p.onAction(ProductLinkAppEvent{Action: "launch", Key: row.Key})
				return true
			}
		}
		return false
	}
	for _, row := range p.items {
		for _, action := range []string{"launch", "update", "rollback", "remove"} {
			if id == linkAppAction(action, row.Key) && (action != "rollback" || row.HasPrevious) {
				p.onAction(ProductLinkAppEvent{Action: action, Key: row.Key})
				return true
			}
		}
	}
	return false
}

func linkAppLabel(key, fallback string) string {
	return localization.TranslateWithFallback("menu.linkApps."+key, fallback)
}

func managedProductLinkAppMenu(showMarketplace bool) nativeMenuItem {
	items := make([]nativeMenuItem, 0, 3)
	if showMarketplace {
		items = append(items, nativeMenuItem{ID: ActionProductMarketplace, Label: linkAppLabel("appStore", "App Marketplace")})
	}
	items = append(items,
		nativeMenuItem{ID: linkAppAdd, Label: linkAppLabel("installApp", "Install App")},
		nativeMenuItem{ID: linkAppManage, Label: linkAppLabel("manageApps", "Manage Apps")},
	)
	return nativeMenuItem{ID: linkAppPrefix + "menu.apps", Label: linkAppLabel("apps", "Apps"), Children: items}
}

func projectManagedProductLinkApps(items []nativeMenuItem, apps []ProductLinkApp) []nativeMenuItem {
	var pinned []ProductLinkApp
	for _, app := range apps {
		if app.PinPosition > 0 {
			pinned = append(pinned, app)
		}
	}
	sort.SliceStable(pinned, func(i, j int) bool { return pinned[i].PinPosition < pinned[j].PinPosition })
	labels := ProductLinkAppTopLevelLabels(apps)
	var daily []nativeMenuItem
	for _, app := range pinned {
		daily = append(daily, nativeMenuItem{ID: linkAppAction("launch", app.Key), Label: labels[app.Key]})
	}
	anchor := slices.IndexFunc(items, func(item nativeMenuItem) bool { return item.ID == ActionRecorder })
	if anchor < 0 {
		anchor = slices.IndexFunc(items, func(item nativeMenuItem) bool { return item.ID == ActionOpen })
	}
	return slices.Insert(items, anchor+1, daily...)
}

// ProductLinkAppMenuPath describes how to open a published app from the menu bar icon.
func ProductLinkAppMenuPath(items []ProductLinkApp, key string) []string {
	for _, row := range items {
		if row.Key == key {
			label := ProductLinkAppMenuLabels(items)[key]
			if row.PinPosition > 0 && ProductLinkAppTopLevelLabels(items)[key] == label {
				return []string{label}
			}
			return []string{linkAppLabel("apps", "Apps"), linkAppLabel("manageApps", "Manage Apps"), label, linkAppLabel("wizard.manageOpen", "Open")}
		}
	}
	return nil
}

func projectProductLinkApps(items []nativeMenuItem, policy *ProductMenuPolicy) []nativeMenuItem {
	if policy == nil || policy.linkApps == nil {
		return items
	}
	if policy.linkApps.managed {
		return projectManagedProductLinkApps(items, policy.linkApps.items)
	}
	config := []nativeMenuItem{{ID: linkAppAdd, Label: linkAppLabel("addLocal", "Add Local Entry…")}}
	var launch, manage []nativeMenuItem
	labels := ProductLinkAppMenuLabels(policy.linkApps.items)
	topLevelLabels := ProductLinkAppTopLevelLabels(policy.linkApps.items)
	for _, row := range policy.linkApps.items {
		launch = append(launch, nativeMenuItem{ID: linkAppAction("launch", row.Key), Label: topLevelLabels[row.Key]})
		actions := []nativeMenuItem{{ID: linkAppAction("update", row.Key), Label: linkAppLabel("update", "Check for Update…")}}
		if row.HasPrevious {
			actions = append(actions, nativeMenuItem{ID: linkAppAction("rollback", row.Key), Label: linkAppLabel("rollback", "Restore Previous Version…")})
		}
		actions = append(actions, nativeMenuItem{ID: linkAppAction("remove", row.Key), Label: linkAppLabel("remove", "Remove from Menu…")})
		manage = append(manage, nativeMenuItem{Label: labels[row.Key], Children: actions})
	}
	if len(manage) > 0 {
		config = append(config, nativeMenuItem{ID: linkAppPrefix + "menu.manage", Label: linkAppLabel("manage", "Manage Local Apps"), Children: manage})
	}
	if len(launch) > 0 {
		anchor := slices.IndexFunc(items, func(item nativeMenuItem) bool { return item.ID == ActionRecorder })
		if anchor < 0 {
			anchor = slices.IndexFunc(items, func(item nativeMenuItem) bool { return item.ID == ActionOpen })
		}
		items = slices.Insert(items, anchor+1, launch...)
	}
	anchor := slices.IndexFunc(items, func(item nativeMenuItem) bool { return item.ID == ActionProductMenuConfig })
	if anchor < 0 {
		anchor = len(items) - 1
	}
	return slices.Insert(items, anchor, nativeMenuItem{ID: linkAppPrefix + "menu.config", Label: linkAppLabel("configuration", "Local Apps"), Children: config})
}

// ProductLinkAppMenuLabels returns full names for the installed app management views.
func ProductLinkAppMenuLabels(items []ProductLinkApp) map[string]string {
	counts, ordinals := make(map[string]int), make(map[string]int)
	for _, item := range items {
		counts[item.Label]++
	}
	labels := make(map[string]string, len(items))
	for _, item := range items {
		label := item.Label
		if counts[label] > 1 {
			ordinals[label]++
			label += " (" + strconv.Itoa(ordinals[label]) + ")"
		}
		labels[item.Key] = label
	}
	return labels
}

const (
	maxProductLinkAppLabelWidth = 12 // Six full-width characters.
	linkAppEllipsis             = '…'
)

// ProductLinkAppTopLevelLabels returns the bounded launch captions for the current release keys.
func ProductLinkAppTopLevelLabels(items []ProductLinkApp) map[string]string {
	fullLabels := ProductLinkAppMenuLabels(items)
	labels := make(map[string]string, len(items))
	used := make(map[string]bool, len(items))
	// Reserve short names so a truncated caption cannot take an existing name.
	for _, item := range items {
		label := fullLabels[item.Key]
		if !used[label] && linkAppCaption(label, "") == label {
			labels[item.Key], used[label] = label, true
		}
	}
	for _, item := range items {
		if _, assigned := labels[item.Key]; assigned {
			continue
		}
		name := fullLabels[item.Key]
		label := linkAppCaption(name, "")
		for ordinal := 2; used[label]; ordinal++ {
			suffix := " " + strconv.Itoa(ordinal)
			label = linkAppCaption(name, suffix)
		}
		labels[item.Key], used[label] = label, true
	}
	return labels
}

func linkAppCaption(name, suffix string) string {
	remaining := maxProductLinkAppLabelWidth - len(suffix) // The suffix is ASCII.
	ellipsisWidth := linkAppRuneWidth(linkAppEllipsis)
	cut := 0
	for index, r := range name {
		if remaining >= ellipsisWidth {
			cut = index
		}
		remaining -= linkAppRuneWidth(r)
		if remaining < 0 {
			return strings.TrimRightFunc(name[:cut], unicode.IsSpace) + string(linkAppEllipsis) + suffix
		}
	}
	return name + suffix
}

func linkAppRuneWidth(r rune) int {
	if unicode.In(r, unicode.M, unicode.Cf) {
		return 0
	}
	if r == linkAppEllipsis {
		return 2
	}
	switch width.LookupRune(r).Kind() {
	case width.EastAsianWide, width.EastAsianFullwidth:
		return 2
	default:
		return 1
	}
}

// RefreshProductLinkApps installs a new immutable menu projection after the
// product has saved its registry. Keep the existing layout and script patches.
func (s *Shell) RefreshProductLinkApps(ctx context.Context, apps []ProductLinkApp) error {
	s.menuMu.Lock()
	defer s.menuMu.Unlock()
	s.mu.Lock()
	policy := s.productMenu
	running := s.started && !s.teardown && s.state == StateRunning
	native, canReplace := s.native.(productMenuReplacer)
	s.mu.Unlock()
	if !running {
		return ErrNotRunning
	}
	if policy == nil || policy.linkApps == nil || !canReplace {
		return errors.New("linked app menu is unavailable")
	}
	next := policy.withProductLinkApps(apps, policy.linkApps.onAction, policy.linkApps.managed)
	if err := native.replaceProductMenu(ctx, next, s.menuOverrides); err != nil {
		return err
	}
	visible, hidden := productMenuStates(s.manifest, next, s.menuOverrides)
	s.mu.Lock()
	if !s.teardown && s.state == StateRunning {
		s.productMenu, s.menuState, s.hiddenMenuState = next, visible, hidden
	}
	s.mu.Unlock()
	return nil
}
