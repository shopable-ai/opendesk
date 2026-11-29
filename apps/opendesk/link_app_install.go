package opendeskproduct

import (
	"crypto/sha256"
	_ "embed"
	"encoding/base64"
	"strings"
)

//go:embed link-app-install/index.html
var linkAppInstallTemplate string

//go:embed link-app-install/wizard.css
var linkAppInstallStyle string

//go:embed link-app-install/wizard.js
var linkAppInstallScript string

//go:embed assets/opendesk-logo.png
var linkAppInstallLogo []byte

var linkAppInstallHTML = strings.NewReplacer(
	"__SCRIPT_HASH__", linkAppInstallCSPHash(linkAppInstallScript),
	"__STYLE_HASH__", linkAppInstallCSPHash(linkAppInstallStyle),
	"__SCRIPT__", linkAppInstallScript,
	"__STYLE__", linkAppInstallStyle,
	"__LOGO__", "data:image/png;base64,"+base64.StdEncoding.EncodeToString(linkAppInstallLogo),
).Replace(linkAppInstallTemplate)

// LinkAppInstallHTML returns the self-contained native installer document.
func LinkAppInstallHTML() string {
	return linkAppInstallHTML
}

func linkAppInstallCSPHash(content string) string {
	// HTML normalizes line endings before WebKit hashes inline content.
	content = strings.ReplaceAll(content, "\r\n", "\n")
	content = strings.ReplaceAll(content, "\r", "\n")
	digest := sha256.Sum256([]byte(content))
	return "sha256-" + base64.StdEncoding.EncodeToString(digest[:])
}
