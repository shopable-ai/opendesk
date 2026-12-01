package main

import (
	"errors"
	"os"
	"path/filepath"
	"strings"

	"opendesk/internal/officialassets"
	"opendesk/pkg/officialconfig"
)

func loadProductMenuConfig(packageRoot string) officialconfig.Config {
	base := filepath.Join(packageRoot, "assets", officialconfig.BaseName)
	config, err := officialconfig.InspectFile(base + ".odcfg")
	if errors.Is(err, os.ErrNotExist) {
		// Match the Official Shell's development fallback when the bundle asset
		// is absent. A damaged .odcfg falls back to the built-in menu.
		var raw []byte
		raw, err = os.ReadFile(base + ".json")
		if err == nil {
			config, err = officialconfig.ParseSource(raw)
		}
	}
	if err != nil {
		return officialconfig.Config{}
	}
	website, err := officialassets.ProductWebsite()
	if err != nil || strings.TrimSpace(config.Actions["home"].URL) != website {
		return officialconfig.Config{}
	}
	return config
}
