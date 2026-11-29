package linkapp

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

type linkZIPItem struct {
	name, body string
	mode       fs.FileMode
	adjust     func(*zip.FileHeader)
}

func linkZIP(t *testing.T, items ...linkZIPItem) []byte {
	t.Helper()
	var b bytes.Buffer
	w := zip.NewWriter(&b)
	for _, item := range items {
		h := &zip.FileHeader{Name: item.name, Method: zip.Store}
		if item.mode != 0 {
			h.SetMode(item.mode)
		}
		if item.adjust != nil {
			item.adjust(h)
		}
		out, err := w.CreateHeader(h)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := io.WriteString(out, item.body); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func TestParseSource(t *testing.T) {
	for _, raw := range []string{"https://example.test/app.zip?sig=a%2Bb", "HTTPS://example.test/a%23b", "https://[::1]:443/pkg"} {
		if u, err := parseSource(raw); err != nil || u.Scheme != "https" {
			t.Errorf("parseSource(%q) = %v, %v", raw, u, err)
		}
	}
	for _, raw := range []string{"", "http://example.test/app.zip", "//example.test/app.zip", "https:opaque", "https:///app.zip", "https://:443/app.zip", "https://example.test:/", "https://example.test:0/", "https://example.test:65536/", "https://user:pass@example.test/", "https://example.test/#", "https://example.test/#fragment", "https://exa mple.test/", "https://example.test/%zz"} {
		if u, err := parseSource(raw); err == nil {
			t.Errorf("parseSource(%q) unexpectedly accepted %v", raw, u)
		}
	}
}

func TestDownloadArchiveExtractsPackage(t *testing.T) {
	for _, wrapper := range []string{"", "My App/"} {
		t.Run("wrapper="+wrapper, func(t *testing.T) {
			data := linkZIP(t,
				linkZIPItem{name: wrapper + archiveManifest, body: "synthetic manifest bytes"},
				linkZIPItem{name: wrapper + "assets/run.js", body: "must not execute", mode: 0755, adjust: func(h *zip.FileHeader) { h.Method = zip.Deflate }},
				linkZIPItem{name: wrapper + "assets/", mode: fs.ModeDir | 0755},
				linkZIPItem{name: wrapper + "empty/"},
				linkZIPItem{name: wrapper + ".DS_Store", body: "metadata"},
				linkZIPItem{name: "__MACOSX/" + wrapper + "._opendesk.app.json", body: "metadata"},
			)
			server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/start" {
					http.Redirect(w, r, "/bundle?sig=a%2Bb", http.StatusFound)
					return
				}
				_, _ = w.Write(data)
			}))
			defer server.Close()
			staging := t.TempDir()
			final, root, err := stageArchive(context.Background(), server.Client(), server.URL+"/start", staging)
			if err != nil || final != server.URL+"/bundle?sig=a%2Bb" {
				t.Fatalf("stageArchive = %q, %q, %v", final, root, err)
			}
			children, err := os.ReadDir(staging)
			if err != nil || len(children) != 1 || !children[0].IsDir() {
				t.Fatalf("expected only extracted tree: %v, %v", children, err)
			}
			extracted := filepath.Join(staging, children[0].Name())
			if root != filepath.Join(extracted, wrapper) {
				t.Fatalf("package root = %q", root)
			}
			for name, want := range map[string]string{archiveManifest: "synthetic manifest bytes", "assets/run.js": "must not execute"} {
				got, err := os.ReadFile(filepath.Join(root, name))
				if err != nil || string(got) != want {
					t.Fatalf("read %s = %q, %v", name, got, err)
				}
			}
			for _, name := range []string{filepath.Join(extracted, "__MACOSX"), filepath.Join(root, ".DS_Store")} {
				if _, err := os.Lstat(name); !errors.Is(err, fs.ErrNotExist) {
					t.Errorf("metadata exists at %q: %v", name, err)
				}
			}
			if info, err := os.Stat(filepath.Join(root, "assets", "run.js")); err != nil || info.Mode().Perm()&0111 != 0 {
				t.Fatalf("source executable bit retained: %v, %v", info, err)
			}
			if info, err := os.Stat(filepath.Join(root, "empty")); err != nil || !info.IsDir() {
				t.Fatalf("empty directory missing: %v, %v", info, err)
			}
		})
	}
}

func assertLinkStagingEmpty(t *testing.T, staging string) {
	t.Helper()
	if items, err := os.ReadDir(staging); err != nil || len(items) != 0 {
		t.Fatalf("staging contains %v, error %v", items, err)
	}
}

func assertLinkZIPRejected(t *testing.T, data []byte, want string) {
	t.Helper()
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write(data) }))
	defer server.Close()
	staging := t.TempDir()
	final, root, err := stageArchive(context.Background(), server.Client(), server.URL, staging)
	if err == nil || !strings.Contains(err.Error(), want) || final != "" || root != "" {
		t.Fatalf("stageArchive = %q, %q, %v; want rejection containing %q", final, root, err, want)
	}
	assertLinkStagingEmpty(t, staging)
}

func TestDownloadArchiveRejectsInvalidZIP(t *testing.T) {
	manifest := linkZIPItem{name: archiveManifest, body: "{}"}
	for _, name := range []string{"../escape", "dir/../escape", "/escape", "dir\\escape", "dir//escape", "./escape", "dir/\x00escape", "caf\u00e9", strings.Repeat("a", archiveMaxComponent+1), strings.Repeat(strings.Repeat("a", 80)+"/", 3) + "x", strings.Repeat("a/", archiveMaxDepth) + "x", "dir/app.js:stream", "dir/CoM1.txt", "NUL .js", "dir. /run", "APP~1.JS", archiveManifest, strings.ToUpper(archiveManifest), "__MACOSX/../escape"} {
		t.Run(fmt.Sprintf("%q", name), func(t *testing.T) { assertLinkZIPRejected(t, linkZIP(t, manifest, linkZIPItem{name: name}), "") })
	}
	for name, items := range map[string][]linkZIPItem{
		"duplicate dir":       {manifest, {name: "dir/"}, {name: "dir/"}},
		"implicit dir case":   {manifest, {name: "Dir/a"}, {name: "dir/b"}},
		"file and dir":        {manifest, {name: "dir/sub"}, {name: "dir"}},
		"symlink":             {manifest, {name: "link", body: "../elsewhere", mode: fs.ModeSymlink | 0777}},
		"metadata symlink":    {manifest, {name: "__MACOSX/link", body: "../elsewhere", mode: fs.ModeSymlink | 0777}},
		"named pipe":          {manifest, {name: "pipe", mode: fs.ModeNamedPipe | 0600}},
		"setuid":              {manifest, {name: "setuid", mode: fs.ModeSetuid | 0755}},
		"NTFS reparse":        {manifest, {name: "reparse", adjust: func(h *zip.FileHeader) { h.CreatorVersion = 10 << 8; h.ExternalAttrs = 0x400 }}},
		"missing manifest":    {{name: "code.js"}},
		"manifest directory":  {{name: archiveManifest + "/"}},
		"wrong manifest case": {{name: strings.ToUpper(archiveManifest)}},
		"nested too deep":     {{name: "a/b/" + archiveManifest}},
		"multiple wrappers":   {{name: "a/" + archiveManifest}, {name: "b/" + archiveManifest}},
		"root and wrapper":    {manifest, {name: "a/" + archiveManifest}},
		"wrapper plus file":   {{name: "a/" + archiveManifest}, {name: "README"}},
	} {
		t.Run(name, func(t *testing.T) { assertLinkZIPRejected(t, linkZIP(t, items...), "") })
	}
}

func TestDownloadArchiveZIPBudgetsAndIntegrity(t *testing.T) {
	t.Run("entry count", func(t *testing.T) {
		items := make([]linkZIPItem, archiveMaxEntries+1)
		items[0].name = archiveManifest
		for i := 1; i < len(items); i++ {
			items[i].name = fmt.Sprintf("file-%d", i)
		}
		assertLinkZIPRejected(t, linkZIP(t, items...), "entry limit")
	})
	t.Run("index reads", func(t *testing.T) {
		items := make([]linkZIPItem, 40)
		comment := strings.Repeat("x", 65535)
		for i := range items {
			items[i] = linkZIPItem{name: fmt.Sprintf("file-%d", i), adjust: func(h *zip.FileHeader) { h.Comment = comment }}
		}
		assertLinkZIPRejected(t, linkZIP(t, items...), "index exceeds read limit")
	})
	t.Run("cumulative expanded size includes metadata", func(t *testing.T) {
		var b bytes.Buffer
		w := zip.NewWriter(&b)
		for _, name := range []string{archiveManifest, "__MACOSX/._data"} {
			out, err := w.CreateRaw(&zip.FileHeader{Name: name, Method: zip.Deflate, CompressedSize64: 1, UncompressedSize64: archiveMaxExpanded/2 + 1})
			if err != nil {
				t.Fatal(err)
			}
			if _, err = out.Write([]byte{0}); err != nil {
				t.Fatal(err)
			}
		}
		if err := w.Close(); err != nil {
			t.Fatal(err)
		}
		assertLinkZIPRejected(t, b.Bytes(), "expanded size limit")
	})
	t.Run("corrupt metadata rolls back extraction", func(t *testing.T) {
		data := linkZIP(t, linkZIPItem{name: archiveManifest, body: "{}"}, linkZIPItem{name: ".DS_Store", body: "bad metadata"})
		at := bytes.Index(data, []byte("bad metadata"))
		if at < 0 {
			t.Fatal("missing test payload")
		}
		data[at] ^= 1
		assertLinkZIPRejected(t, data, "checksum")
	})
	t.Run("invalid ZIP", func(t *testing.T) { assertLinkZIPRejected(t, []byte("not a ZIP"), "read ZIP index") })
}

type linkZeroReader struct{}

func (linkZeroReader) Read(b []byte) (int, error) { clear(b); return len(b), nil }

func TestDownloadArchiveHTTPPolicy(t *testing.T) {
	var insecureHits atomic.Int64
	insecure := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { insecureHits.Add(1) }))
	defer insecure.Close()
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/downgrade":
			http.Redirect(w, r, insecure.URL, http.StatusFound)
		case "/cycle":
			http.Redirect(w, r, "/cycle", http.StatusFound)
		case "/large-length":
			w.Header().Set("Content-Length", fmt.Sprint(archiveMaxDownload+1))
			w.WriteHeader(http.StatusOK)
		case "/large-stream":
			w.(http.Flusher).Flush()
			_, _ = io.CopyN(w, linkZeroReader{}, archiveMaxDownload+1)
		case "/wait":
			w.(http.Flusher).Flush()
			<-r.Context().Done()
		default:
			w.WriteHeader(http.StatusPartialContent)
		}
	}))
	defer server.Close()
	for route, want := range map[string]string{"/downgrade": "HTTPS", "/cycle": "too many archive redirects", "/large-length": "download exceeds size limit", "/large-stream": "download exceeds size limit", "/partial": "HTTP 206"} {
		t.Run(route, func(t *testing.T) {
			staging := t.TempDir()
			_, _, err := stageArchive(context.Background(), server.Client(), server.URL+route, staging)
			if err == nil || !strings.Contains(err.Error(), want) {
				t.Fatalf("stageArchive error = %v, want %q", err, want)
			}
			assertLinkStagingEmpty(t, staging)
		})
	}
	if hits := insecureHits.Load(); hits != 0 {
		t.Fatalf("insecure redirect target received %d requests", hits)
	}
	t.Run("caller deadline", func(t *testing.T) {
		staging := t.TempDir()
		ctx, cancel := context.WithTimeout(context.Background(), 250*time.Millisecond)
		defer cancel()
		if _, _, err := stageArchive(ctx, server.Client(), server.URL+"/wait", staging); !errors.Is(err, context.DeadlineExceeded) {
			t.Fatalf("stageArchive error = %v, want deadline exceeded", err)
		}
		assertLinkStagingEmpty(t, staging)
	})
	t.Run("caller redirect policy", func(t *testing.T) {
		staging := t.TempDir()
		client := *server.Client()
		blocked := errors.New("blocked by caller")
		client.CheckRedirect = func(*http.Request, []*http.Request) error { return blocked }
		if _, _, err := stageArchive(context.Background(), &client, server.URL+"/cycle", staging); !errors.Is(err, blocked) {
			t.Fatalf("stageArchive error = %v, want caller policy error", err)
		}
		assertLinkStagingEmpty(t, staging)
	})
	t.Run("caller cannot rewrite redirect to HTTP", func(t *testing.T) {
		staging := t.TempDir()
		client := *server.Client()
		client.CheckRedirect = func(req *http.Request, _ []*http.Request) error {
			req.URL.Scheme = "http"
			req.URL.Host = strings.TrimPrefix(insecure.URL, "http://")
			return nil
		}
		if _, _, err := stageArchive(context.Background(), &client, server.URL+"/cycle", staging); err == nil || !strings.Contains(err.Error(), "HTTPS") {
			t.Fatalf("stageArchive error = %v, want HTTPS rejection", err)
		}
		if hits := insecureHits.Load(); hits != 0 {
			t.Fatalf("rewritten redirect target received %d requests", hits)
		}
		assertLinkStagingEmpty(t, staging)
	})
}
