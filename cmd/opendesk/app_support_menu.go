package main

import (
	"errors"
	"os"
	"path/filepath"
	"strings"

	"opendesk/internal/officialassets"
	"opendesk/pkg/officialconfig"
)

func loadProductSupportMenu(packageRoot string) []officialconfig.SupportMenuItem {
	base := filepath.Join(packageRoot, "assets", officialconfig.BaseName)
	config, err := officialconfig.InspectFile(base + ".odcfg")
	if errors.Is(err, os.ErrNotExist) {
		// Match the Official Shell's development fallback when the bundle asset
		// is absent. A damaged .odcfg falls back to built-in menu items.
		var raw []byte
		raw, err = os.ReadFile(base + ".json")
		if err == nil {
			config, err = officialconfig.ParseSource(raw)
		}
	}
	if err != nil || config.SupportMenu == nil {
		return nil
	}
	website, err := officialassets.ProductWebsite()
	if err != nil || strings.TrimSpace(config.Actions["home"].URL) != website {
		return nil
	}
	return config.SupportMenu
}
