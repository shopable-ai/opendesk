package appshell

import (
	"runtime"
	"strings"

	"opendesk/internal/measurementshortcut"
	"opendesk/pkg/localization"
)

const OpenDeskProductPackageID = "com.opendesk.desktop"
const OpenDeskAssistantPackageID = "com.opendesk.ai-assistant"

// The editor is retained while its Settings entry is paused.
const showProductMenuConfig = false

const (
	ActionProductStatus        = "opendesk.status"
	ActionProductInspectorOpen = "opendesk.inspector.open"
	ActionProductMeasurement   = "opendesk.measurement"
	ActionProductLogsOpen      = "opendesk.logs.open"
	ActionProductHome          = "opendesk.home"
	ActionProductHelp          = "opendesk.help"
	ActionProductCustomize     = "opendesk.customize"
	ActionProductMarketplace   = "opendesk.marketplace"
	ActionProductExamples      = "opendesk.examples"
	ActionProductAPIDocs       = "opendesk.api-docs"
	ActionProductAbout         = "opendesk.about"
	ActionProductInstallFlow   = "opendesk.flow.install"
	ActionProductMenuConfig    = "opendesk.menu.config"

	ActionLocaleAuto = "opendesk.locale.auto"
	ActionLocaleZhCN = "opendesk.locale.zh-CN"
	ActionLocaleEnUS = "opendesk.locale.en-US"
)

const (
	menuProductDeveloper = "opendesk.menu.developer"
	menuProductSettings  = "opendesk.menu.settings"
	menuProductLanguage  = "opendesk.menu.language"
	menuProductHelp      = "opendesk.menu.help"
	menuProductBrowser   = "opendesk.menu.browser"
)

// nativeMenuItem contains resolved presentation and native callback IDs.
// Manifest actions stay in the Shell and are looked up after a native click.
type nativeMenuItem struct {
	Type     string           `json:"type,omitempty"`
	ID       string           `json:"id,omitempty"`
	Label    string           `json:"label,omitempty"`
	Enabled  *bool            `json:"enabled,omitempty"`
	Visible  *bool            `json:"visible,omitempty"`
	Children []nativeMenuItem `json:"children,omitempty"`
}

func IsOpenDeskProduct(manifest Manifest) bool {
	return manifest.ID == OpenDeskProductPackageID
}

// allowsOpenDeskProductManifestAction keeps the reserved action namespace
// unavailable to third-party packages while allowing the resource actions
// intentionally declared by the first-party product manifest.
func allowsOpenDeskProductManifestAction(manifest Manifest, action string) bool {
	return IsOpenDeskProduct(manifest) &&
		(action == ActionProductExamples || action == ActionProductAPIDocs)
}

// ResolveMenuLabel is the single App Shell bridge between manifest presentation
// references and Locale Core. Native backends receive only resolved text and do
// not read catalogs themselves.
func ResolveMenuLabel(item MenuItem) string {
	if item.LabelKey == "" {
		return item.Label
	}
	return localization.TranslateWithFallback(item.LabelKey, item.Label)
}

func translatedProductLabel(key, fallback string) string {
	return localization.TranslateWithFallback(key, fallback)
}

func selectedProductLabel(key, fallback string, selected bool) string {
	label := strings.TrimSpace(translatedProductLabel(key, fallback))
	label = strings.TrimSpace(strings.TrimPrefix(label, "✓"))
	if selected {
		return "✓ " + label
	}
	return label
}

func nativeMenuForManifest(manifest Manifest) []nativeMenuItem {
	return nativeMenuWithProductPolicy(manifest, nil)
}

func nativeMenuWithProductPolicy(manifest Manifest, policy *ProductMenuPolicy) []nativeMenuItem {
	if IsOpenDeskProduct(manifest) {
		return openDeskProductMenu(manifest, policy.forManifest(manifest))
	}
	if manifest.UsesCustomTrayMenu() {
		return nativeMenuItems(manifest.Tray.Menu)
	}
	items := []nativeMenuItem{
		{ID: ActionOpen, Label: translatedProductLabel("menu.open", "Open / Show")},
		{Type: "separator"},
	}
	items = append(items, nativeMenuItems(manifest.Tray.Menu)...)
	items = append(items,
		nativeMenuItem{Type: "separator"},
		nativeMenuItem{ID: ActionQuit, Label: translatedProductLabel("menu.quit", "Quit")},
	)
	return items
}

func openDeskProductMenu(manifest Manifest, policy *ProductMenuPolicy) []nativeMenuItem {
	managed := policy != nil && policy.linkApps != nil && policy.linkApps.managed
	items := composeOpenDeskProductMenu(manifest, policy != nil && !policy.linkOnly, managed)
	if policy == nil {
		return normalizeNativeMenu(items)
	}
	items = projectProductMenu(items, policy.hidden, policy.order)
	return normalizeNativeMenu(projectProductLinkApps(items, policy))
}

func defaultOpenDeskProductMenu(manifest Manifest, configurable bool) []nativeMenuItem {
	return composeOpenDeskProductMenu(manifest, configurable, false)
}

func composeOpenDeskProductMenu(manifest Manifest, configurable, managed bool) []nativeMenuItem {
	preference := localization.GetLocalePreference()
	open := nativeMenuItem{ID: ActionOpen, Label: translatedProductLabel("menu.open", "显示主窗口")}
	installFlow := nativeMenuItem{ID: ActionProductInstallFlow, Label: translatedProductLabel("menu.installFlow", "安装 Flow…")}
	separator := nativeMenuItem{Type: "separator"}
	items := []nativeMenuItem{open}
	if !managed {
		items = append(items, installFlow, separator)
	}
	moved := make(map[string]nativeMenuItem)
	var systemItems []nativeMenuItem
	for _, item := range nativeMenuItems(manifest.Tray.Menu) {
		switch item.ID {
		case "open-runtime-log", menuItemAPIDocs, menuItemExamples:
			moved[item.ID] = item
		default:
			switch {
			case !managed:
				items = append(items, item)
			case item.ID == ActionRecorder:
				items = append(items, item)
			case item.ID == "open-scheduler-center" || item.ID == "new-schedule":
				moved[item.ID] = item
			case item.Type != "separator":
				systemItems = append(systemItems, item)
			}
		}
	}
	if managed {
		items = append(items, separator)
		for _, id := range []string{"open-scheduler-center", "new-schedule"} {
			if item, ok := moved[id]; ok {
				items = append(items, item)
			}
		}
		items = append(items, separator, installFlow, managedProductLinkAppMenu(manifest.productMarketplace), separator)
		items = append(items, systemItems...)
	}
	var developer []nativeMenuItem
	if item, ok := moved["open-runtime-log"]; ok {
		developer = append(developer, item)
	}
	developer = append(developer,
		nativeMenuItem{ID: ActionProductStatus, Label: translatedProductLabel("menu.runtimeStatus", "运行状态")},
		nativeMenuItem{ID: ActionProductLogsOpen, Label: translatedProductLabel("menu.logsFolder", "日志根目录")},
		nativeMenuItem{Type: "separator"},
		nativeMenuItem{ID: ActionProductMeasurement, Label: measurementProductLabel()},
		nativeMenuItem{ID: ActionProductInspectorOpen, Label: translatedProductLabel("menu.inspector", "打开 Inspector")},
		nativeMenuItem{Type: "separator"},
	)
	for _, id := range []string{menuItemAPIDocs, menuItemExamples} {
		if item, ok := moved[id]; ok {
			developer = append(developer, item)
		}
	}
	developerMenu := nativeMenuItem{ID: menuProductDeveloper, Label: translatedProductLabel("menu.developer", "开发者"), Children: developer}
	language := nativeMenuItem{ID: menuProductLanguage, Label: translatedProductLabel("menu.language", "Language"), Children: []nativeMenuItem{
		{ID: ActionLocaleAuto, Label: automaticProductLabel(preference)},
		{ID: ActionLocaleZhCN, Label: selectedProductLabel("menu.language.zhCN", "简体中文", preference == localization.LocaleZhCN)},
		{ID: ActionLocaleEnUS, Label: selectedProductLabel("menu.language.enUS", "English", preference == localization.LocaleEnUS)},
	}}
	settings := []nativeMenuItem{language}
	if nativeBrowserStatusAvailable {
		settings = append(settings, nativeMenuItem{ID: menuProductBrowser, Label: translatedProductLabel("menu.browser", "浏览器连接")})
	}
	if configurable && showProductMenuConfig {
		settings = append(settings, nativeMenuItem{ID: ActionProductMenuConfig, Label: translatedProductLabel("menu.personalMenuConfig", "菜单配置…")})
	}
	settingsMenu := nativeMenuItem{ID: menuProductSettings, Label: translatedProductLabel("menu.settings", "Settings"), Children: settings}
	support := nativeMenuItem{ID: menuProductHelp, Label: translatedProductLabel("menu.helpAndSupport", "帮助与服务"), Children: productSupportMenuItems(manifest)}
	about := nativeMenuItem{ID: ActionProductAbout, Label: aboutProductLabel()}
	if managed {
		items = append(items, settingsMenu, developerMenu, support, about, separator)
	} else {
		items = append(items, separator, developerMenu, separator, settingsMenu, separator, support, separator, about, separator)
	}
	items = append(items, nativeMenuItem{ID: ActionQuit, Label: translatedProductLabel("menu.quit", "退出")})
	return items
}

func normalizeNativeMenu(items []nativeMenuItem) []nativeMenuItem {
	result := items[:0]
	for _, item := range items {
		if item.Children != nil {
			item.Children = normalizeNativeMenu(item.Children)
			if len(item.Children) == 0 {
				continue
			}
		}
		if item.Type == "separator" && (len(result) == 0 || result[len(result)-1].Type == "separator") {
			continue
		}
		result = append(result, item)
	}
	if len(result) > 0 && result[len(result)-1].Type == "separator" {
		result = result[:len(result)-1]
	}
	return result
}

func visibleProductMenu(items []nativeMenuItem, state map[string]MenuItemPatch) []nativeMenuItem {
	visible := make([]nativeMenuItem, 0, len(items))
	for _, item := range items {
		if value := state[item.ID].Visible; value != nil && !*value {
			continue
		}
		if item.Children != nil {
			item.Children = visibleProductMenu(item.Children, state)
		}
		visible = append(visible, item)
	}
	return normalizeNativeMenu(visible)
}

// aboutProductLabel keeps the product-owned About command concise, routes it
// through the same Locale Core as the rest of the native product menu, and
// deliberately keeps the version number out of the menu label.
func aboutProductLabel() string {
	return translatedProductLabel("menu.about", "关于")
}

// Show the existing global binding directly; discovering it must not require
// hovering a native menu item or registering a second menu accelerator.
func measurementProductLabel() string {
	label := translatedProductLabel("menu.measurement", "桌面测量")
	if shortcut := measurementshortcut.GlobalShortcutLabel(runtime.GOOS); shortcut != "" {
		return label + " · " + shortcut
	}
	return label
}

func automaticProductLabel(preference string) string {
	key, fallback := "menu.language.auto", "Auto Match"
	systemLocale := localization.GetSystemLocale()
	switch {
	case strings.TrimSpace(systemLocale) == "":
		key, fallback = "menu.language.auto.default", "Auto (Default)"
	case !localization.IsSupportedSystemLocale(systemLocale):
		key, fallback = "menu.language.auto.englishFallback", "Auto (English)"
	}
	return selectedProductLabel(key, fallback, preference == localization.PreferenceAuto)
}

func nativeMenuItems(items []MenuItem) []nativeMenuItem {
	result := make([]nativeMenuItem, 0, len(items))
	for _, item := range items {
		entry := nativeMenuItem{
			Type: item.Type, ID: item.ID, Label: ResolveMenuLabel(item),
			Enabled: item.Enabled, Visible: item.Visible,
		}
		if len(item.Children) > 0 {
			entry.Children = nativeMenuItems(item.Children)
		}
		result = append(result, entry)
	}
	return result
}

func visitNativeMenu(items []nativeMenuItem, visit func(nativeMenuItem)) {
	for _, item := range items {
		visit(item)
		visitNativeMenu(item.Children, visit)
	}
}

func isProductSystemAction(value string) bool {
	switch value {
	case ActionProductStatus,
		ActionProductMeasurement,
		ActionProductInspectorOpen,
		ActionProductLogsOpen,
		ActionProductHome,
		ActionProductHelp,
		ActionProductCustomize,
		ActionProductAbout,
		ActionProductInstallFlow,
		ActionProductMenuConfig:
		return true
	default:
		return false
	}
}
