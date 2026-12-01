package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"unicode"

	"opendesk/internal/linkapp"
	"opendesk/pkg/appshell"
)

const miniMarketplaceDemoScheme = "opendesk-mini-app-demo"

// The isolated macOS demo build sets this marker at link time.
var bundledMiniMarketplaceDemo string

var (
	errMiniReleaseUnavailable = errors.New("mini app marketplace release is unavailable")
	errMiniAppIntent          = errors.New("invalid mini app installation request")
	errMiniDemoCatalog        = errors.New("invalid mini app marketplace demo catalog")
	miniReleaseIDPattern      = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`)
)

type miniAppIntent struct{ AppID, ReleaseID string }

func (i miniAppIntent) valid() bool {
	return appshell.IsThirdPartyPackageID(i.AppID) && miniReleaseIDPattern.MatchString(i.ReleaseID)
}

func parseMiniAppIntent(raw string) (miniAppIntent, bool, error) {
	scheme, rest, ok := strings.Cut(raw, "://")
	if !ok || (!strings.EqualFold(scheme, "opendesk") &&
		!(bundledMiniMarketplaceDemo == "1" && strings.EqualFold(scheme, miniMarketplaceDemoScheme))) {
		return miniAppIntent{}, false, nil
	}
	authority := rest
	if end := strings.IndexAny(rest, "/?#\\"); end >= 0 {
		authority = rest[:end]
	}
	host := authority[strings.LastIndexByte(authority, '@')+1:]
	host, _, _ = strings.Cut(host, ":")
	if !strings.EqualFold(strings.TrimSuffix(host, "."), "install-app") {
		return miniAppIntent{}, false, nil
	}
	if authority != "install-app" || len(raw) > 1024 || strings.Contains(raw, "#") {
		return miniAppIntent{}, true, errMiniAppIntent
	}
	u, err := url.Parse(raw)
	if err != nil || u.Host != "install-app" || u.Path != "" {
		return miniAppIntent{}, true, errMiniAppIntent
	}
	query, err := url.ParseQuery(u.RawQuery)
	if err != nil || strings.Count(u.RawQuery, "&") != 1 || len(query) != 2 || len(query["appId"]) != 1 || len(query["releaseId"]) != 1 {
		return miniAppIntent{}, true, errMiniAppIntent
	}
	intent := miniAppIntent{AppID: query.Get("appId"), ReleaseID: query.Get("releaseId")}
	if !intent.valid() {
		return miniAppIntent{}, true, errMiniAppIntent
	}
	return intent, true, nil
}

type miniMarketplaceRelease struct {
	url          string
	verification linkapp.MarketplaceRelease
}

type miniMarketplaceCatalog struct {
	releases map[miniAppIntent]miniMarketplaceRelease
	client   *http.Client
}

func (c *miniMarketplaceCatalog) prepare(ctx context.Context, store *linkapp.Store, intent miniAppIntent) (*linkapp.Candidate, error) {
	if c == nil || store == nil {
		return nil, errMiniReleaseUnavailable
	}
	release, ok := c.releases[intent]
	if !ok {
		return nil, errMiniReleaseUnavailable
	}
	return store.PrepareMarketplaceInstall(ctx, release.url, c.client, release.verification)
}

// loadMiniMarketplaceDemo is called only by the trusted, marked bundled app.
func loadMiniMarketplaceDemo(bundledRoot string) (*miniMarketplaceCatalog, string, error) {
	bundledRoot = filepath.Clean(bundledRoot)
	suffix := filepath.Join("dist", "OpenDesk Mini App Demo.app", "Contents", "Resources", "AppMode")
	runRoot, ok := strings.CutSuffix(bundledRoot, string(filepath.Separator)+suffix)
	if !ok || !filepath.IsAbs(runRoot) {
		return nil, "", errMiniDemoCatalog
	}
	dist := filepath.Join(runRoot, "dist")
	catalogFile, err := readMiniDemoSidecar(filepath.Join(dist, "mini-app-demo.json"))
	if err != nil {
		return nil, "", err
	}
	releases, err := decodeMiniMarketplaceCatalog(catalogFile)
	if err != nil {
		return nil, "", err
	}
	caFile, err := readMiniDemoSidecar(filepath.Join(dist, "mini-app-demo.pem"))
	if err != nil {
		return nil, "", err
	}
	block, rest := pem.Decode(caFile)
	if block == nil || block.Type != "CERTIFICATE" || strings.TrimSpace(string(rest)) != "" {
		return nil, "", errMiniDemoCatalog
	}
	ca, err := x509.ParseCertificate(block.Bytes)
	if err != nil || !ca.IsCA {
		return nil, "", errMiniDemoCatalog
	}
	roots := x509.NewCertPool()
	roots.AddCert(ca)
	client := &http.Client{Transport: &http.Transport{
		TLSClientConfig:   &tls.Config{RootCAs: roots, MinVersion: tls.VersionTLS12},
		DisableKeepAlives: true,
	}}
	return &miniMarketplaceCatalog{releases: releases, client: client}, runRoot, nil
}

func readMiniDemoSidecar(path string) ([]byte, error) {
	const limit = 64 << 10
	before, err := os.Lstat(path)
	if err != nil || !before.Mode().IsRegular() || before.Mode().Perm()&0o022 != 0 || before.Size() > limit {
		return nil, errMiniDemoCatalog
	}
	file, err := os.Open(path)
	if err != nil {
		return nil, errMiniDemoCatalog
	}
	defer file.Close()
	opened, err := file.Stat()
	if err != nil || !os.SameFile(before, opened) {
		return nil, errMiniDemoCatalog
	}
	data, err := io.ReadAll(io.LimitReader(file, limit+1))
	if err != nil || len(data) > limit {
		return nil, errMiniDemoCatalog
	}
	return data, nil
}

func decodeMiniMarketplaceCatalog(data []byte) (map[miniAppIntent]miniMarketplaceRelease, error) {
	decoder := json.NewDecoder(bytes.NewReader(data))
	if token, err := decoder.Token(); err != nil || token != json.Delim('[') {
		return nil, errMiniDemoCatalog
	}
	releases := make(map[miniAppIntent]miniMarketplaceRelease)
	var origin string
	for decoder.More() {
		intent, release, host, err := decodeMiniMarketplaceRelease(decoder)
		if _, duplicate := releases[intent]; err != nil || duplicate || (origin != "" && host != origin) {
			return nil, errMiniDemoCatalog
		}
		releases[intent] = release
		origin = host
	}
	if token, err := decoder.Token(); err != nil || token != json.Delim(']') || len(releases) == 0 {
		return nil, errMiniDemoCatalog
	}
	if _, err := decoder.Token(); !errors.Is(err, io.EOF) {
		return nil, errMiniDemoCatalog
	}
	return releases, nil
}

func decodeMiniMarketplaceRelease(decoder *json.Decoder) (miniAppIntent, miniMarketplaceRelease, string, error) {
	var intent miniAppIntent
	var release miniMarketplaceRelease
	var digest string
	fields := map[string]any{
		"appId": &intent.AppID, "releaseId": &intent.ReleaseID,
		"version": &release.verification.Version, "url": &release.url,
		"sha256": &digest, "size": &release.verification.Size,
	}
	if token, err := decoder.Token(); err != nil || token != json.Delim('{') {
		return miniAppIntent{}, miniMarketplaceRelease{}, "", errMiniDemoCatalog
	}
	for decoder.More() {
		key, err := decoder.Token()
		name, _ := key.(string)
		field := fields[name]
		if err != nil || field == nil || decoder.Decode(field) != nil {
			return miniAppIntent{}, miniMarketplaceRelease{}, "", errMiniDemoCatalog
		}
		delete(fields, name)
	}
	if token, err := decoder.Token(); err != nil || token != json.Delim('}') || len(fields) != 0 {
		return miniAppIntent{}, miniMarketplaceRelease{}, "", errMiniDemoCatalog
	}
	if n, err := hex.Decode(release.verification.SHA256[:], []byte(digest)); len(digest) != 2*sha256.Size || err != nil || n != sha256.Size {
		return miniAppIntent{}, miniMarketplaceRelease{}, "", errMiniDemoCatalog
	}
	version := release.verification.Version
	if !intent.valid() || release.verification.Size <= 0 || release.verification.Size > 32<<20 || version == "" || len(version) > 128 ||
		strings.ContainsFunc(version, func(r rune) bool {
			return unicode.IsControl(r) || unicode.In(r, unicode.Bidi_Control, unicode.Zl, unicode.Zp)
		}) {
		return miniAppIntent{}, miniMarketplaceRelease{}, "", errMiniDemoCatalog
	}
	u, err := url.Parse(release.url)
	if err != nil || len(release.url) > 4096 || u.Scheme != "https" || u.Hostname() != "127.0.0.1" || u.User != nil || strings.ContainsAny(release.url, "?#\\") {
		return miniAppIntent{}, miniMarketplaceRelease{}, "", errMiniDemoCatalog
	}
	port, err := strconv.ParseUint(u.Port(), 10, 16)
	if err != nil || port == 0 || u.Host != "127.0.0.1:"+strconv.FormatUint(port, 10) {
		return miniAppIntent{}, miniMarketplaceRelease{}, "", errMiniDemoCatalog
	}
	release.verification.AppID = intent.AppID
	return intent, release, u.Host, nil
}
