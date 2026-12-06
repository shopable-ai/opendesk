package appshell

import (
	"fmt"
	"path/filepath"
	"strings"

	"opendesk/pkg/localization"
)

func NewNativeHost(appPackage *Package) (NativeHost, error) {
	return NewNativeHostWithProductMenu(appPackage, nil)
}

// NewReopenNativeHost is for the already verified external App Mode leader.
// The caller owns package and code-signing verification. No manifest field
// selects this host and it never creates a status item.
func NewReopenNativeHost(appPackage *Package) (NativeHost, error) {
	if appPackage == nil {
		return nil, fmt.Errorf("app package is required")
	}
	return newPlatformReopenNativeHost()
}

// NewNativeHostWithProductMenu uses the trusted startup policy for the initial
// system menu and for later locale refreshes.
func NewNativeHostWithProductMenu(appPackage *Package, policy *ProductMenuPolicy) (NativeHost, error) {
	if appPackage == nil {
		return nil, fmt.Errorf("app package is required")
	}
	if !appPackage.Manifest.Tray.Enabled {
		return nil, nil
	}

	var manager *localization.Manager
	if shouldConfigureLocalization(appPackage.Manifest) {
		manager = localization.ConfigureDefault(localization.Options{
			CatalogDir: filepath.Join(appPackage.Root, "locales"),
		})
	}
	policy = policy.forManifest(appPackage.Manifest)
	native, err := newPlatformNativeHost(appPackage, policy)
	if err != nil {
		return nil, err
	}
	if IsOpenDeskProduct(appPackage.Manifest) {
		return newLocalizedNativeHost(appPackage.Manifest, native, manager, policy), nil
	}
	return native, nil
}

// shouldConfigureLocalization limits the process-wide Locale Core to packages
// that actually consume localized presentation. A legacy third-party App must
// not replace the product manager merely by starting App Mode.
func shouldConfigureLocalization(manifest Manifest) bool {
	if IsOpenDeskProduct(manifest) || manifest.ID == OpenDeskAssistantPackageID {
		return true
	}
	return findMenuItem(manifest.Tray.Menu, func(item MenuItem) bool {
		return strings.TrimSpace(item.LabelKey) != ""
	}) != nil
}
