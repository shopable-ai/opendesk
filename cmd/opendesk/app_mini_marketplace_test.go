package main

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/x509"
	"encoding/pem"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"opendesk/internal/linkapp"
	"opendesk/pkg/appshell"
)

func TestMiniMarketplaceIntent(t *testing.T) {
	const query = "?appId=com.example.mini&releaseId=v1"
	const route = "opendesk://install-app"
	demo := miniMarketplaceDemoScheme + "://install-app" + query
	want := miniAppIntent{AppID: "com.example.mini", ReleaseID: "v1"}
	previous := bundledMiniMarketplaceDemo
	t.Cleanup(func() { bundledMiniMarketplaceDemo = previous })
	bundledMiniMarketplaceDemo = ""
	for _, raw := range []string{demo, "opendesk://install-flow" + query, "https://install-app" + query, "opendesk://?"} {
		if intent, match, err := parseMiniAppIntent(raw); match || err != nil || intent != (miniAppIntent{}) {
			t.Errorf("unexpected route for %s: %#v, %t, %v", raw, intent, match, err)
		}
	}
	for _, raw := range []string{
		route + ":invalid" + query, route + "./" + query, route + "/" + query, route + query + "#fragment",
		"opendesk://user:secret@install-app" + query, route + query + "&url=https://127.0.0.1/app.zip",
		route + query + "&release%49d=v2", route + "?appId=com.opendesk.desktop&releaseId=v1",
		route + "?appId=com.example.mini&releaseId=%2Fapp.zip", route + "?appId=com.example.mini&releaseId=%QX", route + query + "&",
	} {
		if intent, match, err := parseMiniAppIntent(raw); !match || !errors.Is(err, errMiniAppIntent) || intent != (miniAppIntent{}) {
			t.Errorf("malformed route %s: %#v, %t, %v", raw, intent, match, err)
		}
	}
	bundledMiniMarketplaceDemo = "1"
	for _, raw := range []string{route + query, demo, route + "?releaseId=v1&appId=com.example.mini"} {
		if intent, match, err := parseMiniAppIntent(raw); !match || err != nil || intent != want {
			t.Errorf("expected route for %s: %#v, %t, %v", raw, intent, match, err)
		}
	}
}

func TestMiniMarketplaceCatalogStrictness(t *testing.T) {
	valid := fmt.Sprintf(`[{"appId":"com.example.mini","releaseId":"v1","version":"1.0.0","url":"https://127.0.0.1:12345/app.zip","sha256":"%064d","size":1}]`, 0)
	if _, err := decodeMiniMarketplaceCatalog([]byte(valid)); err != nil {
		t.Fatal(err)
	}
	for _, data := range []string{
		"[]", "null", valid + " null",
		strings.Replace(valid, "appId", "AppId", 1),
		strings.Replace(valid, `"size":1`, `"size":1,"size":2`, 1),
		strings.Replace(valid, `"size":1`, `"size":null`, 1),
		strings.Replace(valid, "127.0.0.1", "localhost", 1),
		strings.Replace(valid, ":12345", "", 1),
		strings.Replace(valid, "https://", "http://", 1),
		valid[:len(valid)-1] + "," + valid[1:],
		valid[:len(valid)-1] + "," + strings.NewReplacer("v1", "v2", "12345", "12346").Replace(valid[1:]),
	} {
		if _, err := decodeMiniMarketplaceCatalog([]byte(data)); !errors.Is(err, errMiniDemoCatalog) {
			t.Errorf("invalid catalog accepted (%v): %s", err, data)
		}
	}
}

func TestMiniMarketplaceStagedVerification(t *testing.T) {
	const id = "com.example.mini"
	const otherID = "com.example.other"
	ctx := context.Background()
	v1 := miniMarketplaceTestZIP(t, id, "1.0.0")
	v2 := miniMarketplaceTestZIP(t, id, "2.0.0")
	other := miniMarketplaceTestZIP(t, otherID, "1.0.0")
	var requests atomic.Int64
	var redirected atomic.Bool
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		switch r.URL.Path {
		case "/v1":
			_, _ = w.Write(v1)
		case "/v2":
			_, _ = w.Write(v2)
		case "/other":
			_, _ = w.Write(other)
		case "/bad":
			_, _ = w.Write(bytes.Repeat([]byte{'x'}, len(v1)))
		case "/redirect":
			http.Redirect(w, r, "/redirected", http.StatusFound)
		case "/redirected":
			redirected.Store(true)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(server.Close)
	row := func(app, release, version, path string, zip []byte, size int) string {
		return fmt.Sprintf(`{"appId":%q,"releaseId":%q,"version":%q,"url":%q,"sha256":"%x","size":%d}`, app, release, version, server.URL+path, sha256.Sum256(zip), size)
	}
	rows := []string{
		row(id, "v1", "1.0.0", "/v1", v1, len(v1)), row(id, "v2", "2.0.0", "/v2", v2, len(v2)),
		row(id, "digest", "1.0.0", "/bad", v1, len(v1)), row(id, "size", "1.0.0", "/v1", v1, len(v1)+1),
		row(id, "version", "9.0.0", "/v1", v1, len(v1)), row("com.example.other", "identity", "1.0.0", "/v1", v1, len(v1)),
		row(id, "redirect", "1.0.0", "/redirect", v1, len(v1)), row(id, "missing", "1.0.0", "/missing", v1, len(v1)),
		row(otherID, "v1", "1.0.0", "/other", other, len(other)),
	}
	runRoot := t.TempDir()
	dist := filepath.Join(runRoot, "dist")
	bundled := filepath.Join(dist, "OpenDesk Mini App Demo.app", "Contents", "Resources", "AppMode")
	if err := os.MkdirAll(bundled, 0o700); err != nil {
		t.Fatal(err)
	}
	ca := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: server.Certificate().Raw})
	for name, data := range map[string][]byte{"mini-app-demo.json": []byte("[" + strings.Join(rows, ",") + "]"), "mini-app-demo.pem": ca} {
		if err := os.WriteFile(filepath.Join(dist, name), data, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	catalog, gotRoot, err := loadMiniMarketplaceDemo(bundled)
	if err != nil || gotRoot != runRoot {
		t.Fatalf("load demo: %q, %v", gotRoot, err)
	}
	store, err := linkapp.Open(ctx, t.TempDir(), nil)
	if err != nil {
		t.Fatal(err)
	}
	prepare := func(release string) (*linkapp.Candidate, error) {
		return catalog.prepare(ctx, store, miniAppIntent{AppID: id, ReleaseID: release})
	}
	var absent *miniMarketplaceCatalog
	if _, err := absent.prepare(ctx, store, miniAppIntent{AppID: id, ReleaseID: "v1"}); !errors.Is(err, errMiniReleaseUnavailable) {
		t.Fatalf("nil catalog: %v", err)
	}
	if _, err := prepare("unknown"); !errors.Is(err, errMiniReleaseUnavailable) || requests.Load() != 0 {
		t.Fatalf("unknown release: %v, requests=%d", err, requests.Load())
	}
	untrusted := *catalog
	transport := catalog.client.Transport.(*http.Transport).Clone()
	transport.TLSClientConfig.RootCAs = x509.NewCertPool()
	untrusted.client = &http.Client{Transport: transport}
	if _, err := untrusted.prepare(ctx, store, miniAppIntent{AppID: id, ReleaseID: "v1"}); err == nil || requests.Load() != 0 {
		t.Fatalf("untrusted HTTPS reached the fixture: err=%v, requests=%d", err, requests.Load())
	}
	for _, release := range []string{"digest", "size", "version"} {
		if _, err := prepare(release); !errors.Is(err, linkapp.ErrMarketplaceMismatch) {
			t.Errorf("%s: %v", release, err)
		}
	}
	if _, err := catalog.prepare(ctx, store, miniAppIntent{AppID: "com.example.other", ReleaseID: "identity"}); !errors.Is(err, linkapp.ErrMarketplaceMismatch) {
		t.Errorf("wrong app: %v", err)
	}
	for _, release := range []string{"redirect", "missing"} {
		if _, err := prepare(release); err == nil || errors.Is(err, linkapp.ErrMarketplaceMismatch) || errors.Is(err, errMiniReleaseUnavailable) {
			t.Errorf("%s: %v", release, err)
		}
	}
	if redirected.Load() {
		t.Error("marketplace client followed a redirect")
	}
	t.Run("manual HTTPS stays independent of marketplace", func(t *testing.T) {
		manualStore, err := linkapp.Open(ctx, t.TempDir(), catalog.client)
		if err != nil {
			t.Fatal(err)
		}
		wizard := linkAppInstall{controller: &productLinkAppController{store: manualStore}, state: appshell.LinkAppInstallState{Stage: "source"}}
		defer wizard.discardCandidate()
		state := wizard.handle(ctx, appshell.LinkAppInstallAction{Type: "check", Source: server.URL + "/v1"})
		if state.Stage != "review" || state.Review == nil || state.Review.Version != "1.0.0" || wizard.candidate.Entry().ID != id {
			t.Fatalf("manual HTTPS did not advance to review: %+v", state)
		}
		state = wizard.handle(ctx, appshell.LinkAppInstallAction{Type: "back"})
		if state.Stage != "source" || wizard.candidate != nil {
			t.Fatalf("manual back did not discard the candidate: %+v", state)
		}
		if entries, err := manualStore.List(ctx); err != nil || len(entries) != 0 {
			t.Fatalf("manual review published a package before confirmation: %v, %v", entries, err)
		}
	})
	t.Run("verification failures offer the correct recovery", func(t *testing.T) {
		wizard := linkAppInstall{controller: &productLinkAppController{store: store, miniCatalog: catalog}}
		defer wizard.discardCandidate()
		for _, tc := range []struct {
			release string
			retry   bool
		}{
			{"missing", true}, {"digest", false}, {"version", false}, {"unknown", false},
		} {
			wizard.handle(ctx, appshell.LinkAppInstallAction{Type: "marketplace", Source: id, ReleaseID: tc.release})
			state := wizard.handle(ctx, appshell.LinkAppInstallAction{Type: "check"})
			if state.Stage != "marketplace" || state.RetryMarketplace != tc.retry || state.Message == "" || wizard.candidate != nil {
				t.Errorf("%s: incorrect failure or recovery: %+v", tc.release, state)
			}
		}
	})
	t.Run("switch rejects stale confirmation", func(t *testing.T) {
		wizard := linkAppInstall{
			controller: &productLinkAppController{store: store, miniCatalog: catalog},
			intent:     miniAppIntent{AppID: id, ReleaseID: "v1"},
		}
		defer wizard.discardCandidate()
		if state := wizard.handle(ctx, appshell.LinkAppInstallAction{Type: "ready"}); !state.CheckMarketplace {
			t.Fatalf("first intent did not trigger review: %+v", state)
		}
		first := wizard.handle(ctx, appshell.LinkAppInstallAction{Type: "check"})
		if first.Stage != "review" || first.ReviewToken == "" || wizard.candidate.Entry().ID != id {
			t.Fatalf("unexpected first review: %+v", first)
		}
		wizard.handle(ctx, appshell.LinkAppInstallAction{Type: "marketplace", Source: otherID, ReleaseID: "v1"})
		second := wizard.handle(ctx, appshell.LinkAppInstallAction{Type: "check"})
		if second.Stage != "review" || second.ReviewToken == "" || second.ReviewToken == first.ReviewToken || wizard.candidate.Entry().ID != otherID {
			t.Fatalf("unexpected second review: %+v", second)
		}
		action := "install"
		if wizard.controller.managed() {
			action = "trustInstall"
		}
		if state := wizard.handle(ctx, appshell.LinkAppInstallAction{Type: action, Source: first.ReviewToken}); state.ReviewToken != second.ReviewToken {
			t.Fatalf("stale click changed the current review: %+v", state)
		}
		if entries, err := store.List(ctx); err != nil || len(entries) != 0 {
			t.Fatalf("stale click published a candidate: %v, %v", entries, err)
		}
	})
	candidate, err := prepare("v1")
	if err != nil {
		t.Fatal(err)
	}
	defer candidate.Close()
	if entries, err := store.List(ctx); err != nil || len(entries) != 0 {
		t.Fatalf("prepare published a candidate: %v, %v", entries, err)
	}
	candidate.Close()
	if entries, err := store.List(ctx); err != nil || len(entries) != 0 {
		t.Fatalf("discard published a candidate: %v, %v", entries, err)
	}
	candidate, err = prepare("v1")
	if err != nil {
		t.Fatal(err)
	}
	defer candidate.Close()
	if candidate.ReplacesApp() || candidate.PreviousVersion() != "" || candidate.Entry().Source != server.URL+"/v1" {
		t.Fatalf("unexpected first-install candidate: %#v", candidate.Entry())
	}
	before := requests.Load()
	if err := store.Confirm(ctx, candidate); err != nil || requests.Load() != before {
		t.Fatalf("confirm: %v, requests=%d before=%d", err, requests.Load(), before)
	}
	if _, err := prepare("v1"); !errors.Is(err, linkapp.ErrAlreadyInstalled) {
		t.Fatalf("installed release: %v", err)
	}
	if _, err := prepare("version"); !errors.Is(err, linkapp.ErrMarketplaceMismatch) {
		t.Fatalf("wrong version after install: %v", err)
	}
	manualSource := filepath.Join(t.TempDir(), "manual.zip")
	if err := os.WriteFile(manualSource, v1, 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := store.PrepareMarketplaceInstall(ctx, manualSource, catalog.client, linkapp.MarketplaceRelease{}); !errors.Is(err, linkapp.ErrInvalidSource) {
		t.Fatalf("marketplace accepted local file: %v", err)
	}
	manual, err := store.PrepareInstall(ctx, manualSource)
	if err != nil {
		t.Fatalf("manual same-version replacement: %v", err)
	}
	defer manual.Close()
	replacement, err := prepare("v2")
	if err != nil {
		t.Fatal(err)
	}
	defer replacement.Close()
	if !replacement.ReplacesApp() || replacement.PreviousVersion() != "1.0.0" || replacement.Entry().Current.Version != "2.0.0" {
		t.Fatalf("replacement review: %#v, previous %q", replacement.Entry(), replacement.PreviousVersion())
	}
	if err := store.Confirm(ctx, manual); err != nil {
		t.Fatal(err)
	}
	if err := store.Confirm(ctx, replacement); !errors.Is(err, linkapp.ErrChanged) {
		t.Fatalf("accepted a replacement bound to an old registry key: %v", err)
	}
	if _, err := prepare("v1"); !errors.Is(err, linkapp.ErrAlreadyInstalled) {
		t.Fatalf("same version from a different source: %v", err)
	}
	installed, err := store.ResolveLaunch(ctx, manual.Entry())
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(installed, "app-created-data.txt"), []byte("example"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := prepare("v1"); !errors.Is(err, linkapp.ErrAlreadyInstalled) {
		t.Fatalf("ordinary package with an extra resource: %v", err)
	}
	if err := os.Remove(filepath.Join(installed, "main.js")); err != nil {
		t.Fatal(err)
	}
	repair, err := prepare("v1")
	if err != nil {
		t.Fatalf("damaged same-version package should reach review: %v", err)
	}
	defer repair.Close()
	if !repair.ReplacesApp() {
		t.Fatal("repair should require replacement review")
	}
	if err := store.Confirm(ctx, repair); err != nil {
		t.Fatalf("confirm repair: %v", err)
	}
	fresh, err := prepare("v2")
	if err != nil {
		t.Fatal(err)
	}
	defer fresh.Close()
	if err := store.Confirm(ctx, fresh); err != nil {
		t.Fatal(err)
	}
	if entries, err := store.List(ctx); err != nil || len(entries) != 1 || entries[0] != fresh.Entry() {
		t.Fatalf("replacement published the wrong entry: %v, %v", entries, err)
	}
}

func miniMarketplaceTestZIP(t *testing.T, id, version string) []byte {
	t.Helper()
	var archive bytes.Buffer
	w := zip.NewWriter(&archive)
	for name, content := range map[string]string{
		"opendesk.app.json": fmt.Sprintf(`{"schemaVersion":1,"id":%q,"name":"Marketplace fixture","version":%q,"entry":"main.js","window":{"mainId":"main","closeBehavior":"quit"}}`, id, version),
		"main.js":           "throw Error('prepare and confirm must never execute this app')",
	} {
		f, err := w.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := f.Write([]byte(content)); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return archive.Bytes()
}
