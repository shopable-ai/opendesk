package promptmanager

import (
	"bytes"
	"crypto/sha256"
	"embed"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strconv"
)

//go:embed web/manager.html web/manager.css web/manager.js
var bundledWeb embed.FS

type assetKind uint8

const (
	page assetKind = iota
	script
	style
)

type webAsset struct {
	data        []byte
	contentType string
	kind        assetKind
}

type bundledAssets struct {
	files map[string]webAsset
	csp   string
	build string
	major int
	caps  []string
}

func loadBundledAssets() (*bundledAssets, error) {
	return loadEditorBundle(protocol, capabilities, "", "/manager.js")
}

func loadEditorBundle(major int, caps []string, label, scriptPath string) (*bundledAssets, error) {
	a := &bundledAssets{files: make(map[string]webAsset), major: major, caps: slices.Clone(caps)}
	build := sha256.New()
	_, _ = fmt.Fprintf(build, "%d\x00%q\x00%q\x00%q\x00", major, caps, label, scriptPath)
	for _, asset := range []struct {
		name, path, contentType string
		kind                    assetKind
	}{
		{"manager.css", "/manager.css", "text/css; charset=utf-8", style},
		{"manager.js", scriptPath, "text/javascript; charset=utf-8", script},
		{"manager.html", "/manager", "text/html; charset=utf-8", page},
	} {
		data, err := bundledWeb.ReadFile("web/" + asset.name)
		if err != nil || len(data) == 0 {
			return nil, errors.New("prompt manager bundled asset is missing")
		}
		if asset.kind == script && label != "" {
			base := []byte("const editorProtocol = '1', editorChannel = '';")
			if bytes.Count(data, base) != 1 {
				return nil, errors.New("prompt manager fixture script contract is invalid")
			}
			data = bytes.Replace(data, base, fmt.Appendf(nil,
				"const editorProtocol = '%d', editorChannel = '%s';", major, label), 1)
		}
		a.files[asset.path] = webAsset{data: data, contentType: asset.contentType, kind: asset.kind}
		_, _ = build.Write([]byte(asset.name + "\x00"))
		_, _ = build.Write(data)
		_, _ = build.Write([]byte{0})
	}
	// CSP external script hashes require a corresponding SRI on the element.
	// Insert it from the embedded bytes rather than relying on a hand-entered
	// digest or silently falling back to a wider script-src of 'self'.
	digest := sha256.Sum256(a.files[scriptPath].data)
	integrity := "sha256-" + base64.StdEncoding.EncodeToString(digest[:])
	a.csp = "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; " +
		"object-src 'none'; script-src '" + integrity + "'; style-src 'self'; img-src 'self'; connect-src 'self'"
	entry := a.files["/manager"]
	tag := []byte(`<script src="/manager.js"`)
	if bytes.Count(entry.data, tag) != 1 {
		return nil, errors.New("prompt manager bundled script entry is invalid")
	}
	entry.data = bytes.Replace(entry.data, tag, []byte(string(tag)+` integrity="`+integrity+`"`), 1)
	a.build = hex.EncodeToString(build.Sum(nil))
	contract := []byte("<meta id=\"editor-contract\" data-protocol=\"1\" data-build=\"\">")
	if bytes.Count(entry.data, contract) != 1 {
		return nil, errors.New("prompt manager bundled editor contract is invalid")
	}
	entry.data = bytes.Replace(entry.data, contract, fmt.Appendf(nil,
		"<meta id=\"editor-contract\" data-protocol=\"%d\" data-build=\"%s\">", major, a.build), 1)
	entry.data = bytes.Replace(entry.data, tag, []byte("<script src=\""+scriptPath+"\""), 1)
	a.files["/manager"] = entry
	return a, nil
}

type editorView struct {
	*bundledAssets
	availableBuild string
}

// Check the selected editor before parsing input or dispatching a request.
func (e editorView) check(r *http.Request, op string) Result {
	if e.major != protocol || !headerIs(r, "X-OpenDesk-Protocol", false, strconv.Itoa(protocol)) {
		return reject(http.StatusBadRequest, "PROTOCOL")
	}
	if !headerIs(r, "X-OpenDesk-Editor", false, e.build) {
		return reject(http.StatusConflict, "EDITOR_BUILD_MISMATCH")
	}
	if !slices.Contains(e.caps, op) {
		return reject(http.StatusNotImplemented, "UNSUPPORTED_OPERATION")
	}
	return Result{}
}

func (e editorView) hello(canApply bool) Result {
	return e.withOffer(map[string]any{"build": e.build, "protocol": e.major, "capabilities": e.caps, "canApply": canApply})
}

func (e editorView) withOffer(fields map[string]any) Result {
	if e.availableBuild != "" {
		fields["availableBuild"] = e.availableBuild
	}
	return success(fields)
}

func (a *bundledAssets) setHeaders(h http.Header) {
	h.Set("Cache-Control", "no-store")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("X-Frame-Options", "DENY")
	h.Set("Cross-Origin-Opener-Policy", "same-origin")
	h.Set("Cross-Origin-Resource-Policy", "same-origin")
	h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), display-capture=(), clipboard-read=(), clipboard-write=()")
	h.Set("Content-Security-Policy", a.csp)
}

func (s *Service) staticSource(r *http.Request, kind assetKind) bool {
	if !headerIs(r, "Origin", true, s.origin) {
		return false
	}
	switch kind {
	case page:
		return headerIs(r, "Sec-Fetch-Site", true, "none", "same-origin") &&
			headerIs(r, "Sec-Fetch-Mode", true, "navigate") &&
			headerIs(r, "Sec-Fetch-Dest", true, "document") &&
			headerIs(r, "Sec-Fetch-User", true, "?1")
	case script, style:
		dest := "style"
		if kind == script {
			dest = "script"
		}
		return headerIs(r, "Sec-Fetch-Site", true, "same-origin") &&
			headerIs(r, "Sec-Fetch-Mode", true, "no-cors", "cors", "same-origin") &&
			headerIs(r, "Sec-Fetch-Dest", true, dest) && len(r.Header.Values("Sec-Fetch-User")) == 0
	}
	return false
}
