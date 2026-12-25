package opendeskproduct

import (
	"strings"
	"testing"
)

func TestLinkAppInstallOnlyOffersStandardSources(t *testing.T) {
	html := LinkAppInstallHTML()
	for _, removed := range []string{"bundled-probe", "bundledNativeProbe", "checkProbe"} {
		if strings.Contains(html, removed) {
			t.Errorf("installer contains the removed built-in sample control or action %q", removed)
		}
	}
	for _, required := range []string{
		`id="source-input"`, `id="pick-file"`, `class="drop-zone"`, `id="continue"`, `id="cancel-source"`,
	} {
		if !strings.Contains(html, required) {
			t.Errorf("installer is missing the standard source control %s", required)
		}
	}
}
