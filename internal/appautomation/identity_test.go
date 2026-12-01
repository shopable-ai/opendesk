package appautomation

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeFingerprintFixture(t *testing.T, root, name, content string) string {
	t.Helper()
	path := filepath.Join(root, name)
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestWithPackageReportsFingerprintFailureAtRegistration(t *testing.T) {
	if !Supported() {
		t.Skip("Script App automation requires macOS")
	}
	root := t.TempDir()
	manifest := writeFingerprintFixture(t, filepath.Dir(root), "outside-manifest.json", "{}")
	ctx := WithPackage(context.Background(), root, "test.identity", "1.0.0", manifest, nil)
	if !Available(ctx) {
		t.Fatal("package fingerprint error removed the App Mode context")
	}
	if _, err := actualIdentity(ctx, ""); err == nil || !strings.Contains(err.Error(), "outside the package root") {
		t.Fatalf("registration identity error = %v, want package boundary error", err)
	}
}

func TestPackageFingerprintResources(t *testing.T) {
	files := []struct{ name, content string }{
		{"opendesk.app.json", `{"entry":"app-mode.js"}`},
		{"app-mode.js", "entry on disk"},
		{"tool.js", "load coordinator"},
		{"browser-library.js", "coordinator v1"},
		{"assets/manager.html", "<main>manager</main>"},
	}
	first, second := t.TempDir(), t.TempDir()
	for i, file := range files {
		writeFingerprintFixture(t, first, file.name, file.content)
		other := files[len(files)-1-i]
		writeFingerprintFixture(t, second, other.name, other.content)
	}
	fingerprint := func(root, loadedEntry string) string {
		t.Helper()
		fingerprint, err := packageFingerprint(root, filepath.Join(root, files[0].name), filepath.Join(root, files[1].name), []byte(loadedEntry))
		if err != nil {
			t.Fatal(err)
		}
		return fingerprint
	}
	const loaded = "actual loaded entry"
	before := fingerprint(first, loaded)
	if got := fingerprint(second, loaded); got != before {
		t.Fatal("creation order or package location changed the fingerprint")
	}
	writeFingerprintFixture(t, first, "app-mode.js", "edited after entry load")
	writeFingerprintFixture(t, first, ".runtime/private.json", "private state")
	writeFingerprintFixture(t, filepath.Dir(first), "private-sibling.json", "private state")
	if got := fingerprint(first, loaded); got != before {
		t.Fatal("disk entry, hidden state or a sibling file changed the loaded package fingerprint")
	}
	if got := fingerprint(first, "new loaded entry"); got == before {
		t.Fatal("different loaded entry bytes had the same fingerprint")
	}
	for _, file := range files[2:] {
		t.Run(file.name, func(t *testing.T) {
			writeFingerprintFixture(t, first, file.name, file.content+" changed")
			if got := fingerprint(first, loaded); got == before {
				t.Fatal("changed local package resource had the same fingerprint")
			}
			writeFingerprintFixture(t, first, file.name, file.content)
		})
	}
}

func TestPackageFingerprintRejectsUnsafeOrOversizedResources(t *testing.T) {
	for _, name := range []string{"symlink", "bytes", "entries"} {
		t.Run(name, func(t *testing.T) {
			root := t.TempDir()
			manifest := writeFingerprintFixture(t, root, "opendesk.app.json", "{}")
			wantError := ""
			switch name {
			case "symlink":
				private := t.TempDir()
				writeFingerprintFixture(t, private, "private.json", "outside package")
				if err := os.Symlink(private, filepath.Join(root, "assets")); err != nil {
					t.Skipf("symlink unavailable: %v", err)
				}
				wantError = "unsupported package resource"
			case "bytes":
				path := writeFingerprintFixture(t, root, "asset.bin", "")
				// The asset fits by itself, but the loaded entry consumes part of the budget.
				if err := os.Truncate(path, maxPackageFingerprintBytes); err != nil {
					t.Fatal(err)
				}
				wantError = "fingerprint bytes"
			case "entries":
				for i := 0; i < maxPackageFingerprintEntries; i++ {
					writeFingerprintFixture(t, root, fmt.Sprintf("asset-%04d", i), "")
				}
				wantError = "fingerprint entries"
			}
			if got, err := packageFingerprint(root, manifest, "", []byte("loaded")); got != "" || err == nil || !strings.Contains(err.Error(), wantError) {
				t.Fatalf("fingerprint = %q, err = %v, want error containing %q", got, err, wantError)
			}
		})
	}
}
