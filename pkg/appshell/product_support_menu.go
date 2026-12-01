package appshell

import (
	"slices"

	"opendesk/pkg/localization"
	"opendesk/pkg/officialconfig"
)

const productSupportActionPrefix = "opendesk.support."

// WithOfficialProductMenu attaches validated product configuration to the
// runtime manifest so startup and locale refresh compose the same native menu.
func (m Manifest) WithOfficialProductMenu(config officialconfig.Config) Manifest {
	if IsOpenDeskProduct(m) {
		m.productSupportMenu = slices.Clone(config.SupportMenu)
		marketplace := config.Actions["marketplace"]
		m.productMarketplace = marketplace.Visible && marketplace.URL != ""
	}
	return m
}

func productSupportMenuItems(manifest Manifest) []nativeMenuItem {
	configured := manifest.productSupportMenu
	if configured == nil {
		configured = []officialconfig.SupportMenuItem{{ID: "home"}, {ID: "help"}, {ID: "customize"}}
	}
	items := make([]nativeMenuItem, 0, len(configured))
	for _, item := range configured {
		switch item.ID {
		case "home":
			items = append(items, nativeMenuItem{ID: ActionProductHome, Label: translatedProductLabel("menu.officialWebsite", "官网")})
		case "help":
			items = append(items, nativeMenuItem{ID: ActionProductHelp, Label: translatedProductLabel("menu.help", "帮助")})
		case "customize":
			items = append(items, nativeMenuItem{ID: ActionProductCustomize, Label: translatedProductLabel("menu.customize", "定制")})
		default:
			items = append(items, nativeMenuItem{ID: productSupportActionPrefix + item.ID, Label: localization.Translate(item.LabelKey)})
		}
	}
	return items
}

func (m Manifest) hasProductSupportLink(actionID string) bool {
	return slices.ContainsFunc(m.productSupportMenu, func(item officialconfig.SupportMenuItem) bool {
		return item.URL != "" && actionID == productSupportActionPrefix+item.ID
	})
}
