package appshell

import "slices"

// These IDs are the only persisted layout controls. The native menu is
// still composed from the current manifest and product-owned menu items.
var productMenuGroups = []struct {
	id    string
	items []string
}{
	{"connections", []string{ActionProductInstallFlow}},
	{"tools", []string{ActionRecorder}},
	{"scheduling", []string{"open-scheduler-center", "new-schedule"}},
	{"diagnostics", []string{"open-permissions"}},
	{"developer", []string{menuProductDeveloper}},
	{"developerRuntime", []string{"open-runtime-log"}},
	{"resources", []string{menuItemAPIDocs, menuItemExamples}},
	{"browser", []string{menuProductBrowser}},
	{"support", []string{menuProductHelp}},
	{"about", []string{ActionProductAbout}},
}

var productMenuLayoutIDs = func() []string {
	var ids []string
	for _, group := range productMenuGroups {
		ids = append(ids, group.items...)
	}
	return ids
}()

// ProductMenuLayoutItem is one configurable entry of the native menu.
type ProductMenuLayoutItem struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	Shown bool   `json:"shown"`
}

// ProductMenuLayoutGroup describes one independent ordering boundary.
type ProductMenuLayoutGroup struct {
	ID    string                  `json:"id"`
	Items []ProductMenuLayoutItem `json:"items"`
}

// Keep omitted IDs in their original slots. Only slots occupied by explicitly
// ordered IDs can be filled by a different ID from the same group.
func mergeProductMenuOrder(defaults, order []string) []string {
	var explicit []string
	for _, id := range order {
		if slices.Contains(defaults, id) {
			explicit = append(explicit, id)
		}
	}
	result := slices.Clone(defaults)
	for i, id := range defaults {
		if slices.Contains(order, id) {
			result[i] = explicit[0]
			explicit = explicit[1:]
		}
	}
	return result
}

func projectProductMenu(items []nativeMenuItem, hidden, order []string) []nativeMenuItem {
	items = slices.Clone(items)
	for _, group := range productMenuGroups {
		var slots []int
		var ids []string
		byID := make(map[string]nativeMenuItem)
		for i, item := range items {
			if slices.Contains(group.items, item.ID) {
				slots = append(slots, i)
				ids = append(ids, item.ID)
				byID[item.ID] = item
			}
		}
		for i, id := range mergeProductMenuOrder(ids, order) {
			items[slots[i]] = byID[id]
		}
	}
	items = slices.DeleteFunc(items, func(item nativeMenuItem) bool {
		return slices.Contains(hidden, item.ID)
	})
	for i := range items {
		if items[i].Children != nil {
			items[i].Children = projectProductMenu(items[i].Children, hidden, order)
		}
	}
	return items
}

func productMenuEditorGroups(items []nativeMenuItem, hidden []string) []ProductMenuLayoutGroup {
	groups := make([]ProductMenuLayoutGroup, 0, len(productMenuGroups))
	for _, group := range productMenuGroups {
		var rows []ProductMenuLayoutItem
		visitNativeMenu(items, func(item nativeMenuItem) {
			if slices.Contains(group.items, item.ID) {
				rows = append(rows, ProductMenuLayoutItem{ID: item.ID, Label: item.Label, Shown: !slices.Contains(hidden, item.ID)})
			}
		})
		if len(rows) != 0 {
			groups = append(groups, ProductMenuLayoutGroup{ID: group.id, Items: rows})
		}
	}
	return groups
}

// A normal save edits only rows the editor could show. Preserve absence-era
// choices as anchors within each group, without pulling in never-edited rows.
func preserveUnavailableProductMenuOrder(available, previous, requested []string) []string {
	result := make([]string, 0, len(requested)+len(previous))
	for _, group := range productMenuGroups {
		var desired, availableDefaults, defaults []string
		for _, id := range requested {
			if slices.Contains(group.items, id) {
				desired = append(desired, id)
			}
		}
		for _, id := range group.items {
			if slices.Contains(available, id) {
				availableDefaults = append(availableDefaults, id)
			}
		}
		// The editor sends every displayed ID, even for visibility-only edits.
		// Keep the existing explicit preferences when the projected order did not
		// change so a new default is not saved as a user preference on rollback.
		if slices.Equal(desired, mergeProductMenuOrder(availableDefaults, previous)) {
			desired = nil
			for _, id := range previous {
				if slices.Contains(availableDefaults, id) {
					desired = append(desired, id)
				}
			}
		}
		for _, id := range group.items {
			if slices.Contains(desired, id) || (!slices.Contains(available, id) && slices.Contains(previous, id)) {
				defaults = append(defaults, id)
			}
		}
		result = append(result, mergeProductMenuOrder(mergeProductMenuOrder(defaults, previous), desired)...)
	}
	// Preserve stored positions across groups. Older versions placed permissions
	// and runtime logs in the same group and still use their relative order.
	merged := slices.DeleteFunc(append(make([]string, 0, len(previous)), previous...), func(id string) bool {
		return !slices.Contains(result, id)
	})
	for _, id := range result {
		if !slices.Contains(merged, id) {
			merged = append(merged, id)
		}
	}
	for _, group := range productMenuGroups {
		var desired []string
		for _, id := range result {
			if slices.Contains(group.items, id) {
				desired = append(desired, id)
			}
		}
		for i, id := range merged {
			if slices.Contains(group.items, id) {
				merged[i] = desired[0]
				desired = desired[1:]
			}
		}
	}
	return merged
}
