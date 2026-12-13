package linkapp

import (
	"archive/zip"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"hash/crc32"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
)

const (
	archiveTimeout       = 45 * time.Second
	archiveMaxRedirects  = 5
	archiveMaxDownload   = 32 << 20
	archiveMaxExpanded   = 128 << 20
	archiveMaxIndexReads = 2 << 20
	archiveMaxEntries    = 4096
	archiveMaxPath       = 240
	archiveMaxComponent  = 100
	archiveMaxDepth      = 16
	archiveManifest      = "opendesk.app.json"
)

func parseSource(raw string) (*url.URL, error) {
	if len(raw) > 4096 {
		return nil, errors.New("source URL exceeds length limit")
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.Opaque != "" ||
		u.User != nil || strings.Contains(raw, "#") || strings.HasSuffix(u.Host, ":") {
		return nil, errors.New("source must be an absolute HTTPS URL without credentials or a fragment")
	}
	if port := u.Port(); port != "" {
		if n, err := strconv.ParseUint(port, 10, 16); err != nil || n == 0 {
			return nil, errors.New("source has an invalid port")
		}
	}
	return u, nil
}

// parseAppSource accepts an absolute ZIP path for local files. Windows UNC and
// device paths are excluded so a file entry cannot invoke a network or device share.
func parseAppSource(raw string) (string, *url.URL, error) {
	if strings.HasPrefix(raw, "//") || strings.HasPrefix(raw, "\\\\") {
		return "", nil, errors.New("network share and device paths are not supported")
	}
	if filepath.IsAbs(raw) {
		if !displayable(raw, 4096) || !strings.EqualFold(filepath.Ext(raw), ".zip") ||
			(runtime.GOOS == "windows" && (len(filepath.VolumeName(raw)) != 2 || strings.Contains(raw[2:], ":"))) {
			return "", nil, errors.New("source must be an absolute local ZIP path")
		}
		return filepath.Clean(raw), nil, nil
	}
	u, err := parseSource(raw)
	if err != nil {
		return "", nil, err
	}
	return u.String(), u, nil
}

func downloadSource(ctx context.Context, client *http.Client, u *url.URL, dst io.Writer) (string, int64, error) {
	if client == nil {
		client = http.DefaultClient
	}
	fetch := *client
	final := u.String()
	fetch.CheckRedirect = func(req *http.Request, via []*http.Request) error {
		if len(via) > archiveMaxRedirects {
			return errors.New("too many archive redirects")
		}
		if _, err := parseSource(req.URL.String()); err != nil {
			return err
		}
		if client.CheckRedirect != nil {
			if err := client.CheckRedirect(req, via); err != nil {
				return err
			}
		}
		if _, err := parseSource(req.URL.String()); err != nil {
			return err
		}
		req.Header.Del("Referer") // A ZIP URL may contain a signed query.
		final = req.URL.String()
		return nil
	}
	size, err := fetchArchive(ctx, &fetch, u, dst)
	return final, size, err
}

// stageArchive snapshots either kind of source before extracting it. Confirming
// never reads from the source again, and no package files are executed here.
func stageArchive(ctx context.Context, client *http.Client, source, staging string) (finalSource, packageRoot string, err error) {
	return stageArchiveWithRelease(ctx, client, source, staging, nil, nil)
}

func stageArchiveWithRelease(ctx context.Context, client *http.Client, source, staging string, release *MarketplaceRelease, bundledDigest *[sha256.Size]byte) (finalSource, packageRoot string, err error) {
	final, u, err := parseAppSource(source)
	if err != nil {
		return "", "", err
	}
	ctx, cancel := context.WithTimeout(ctx, archiveTimeout)
	defer cancel()
	spool, err := os.CreateTemp(staging, "source-*.zip")
	if err != nil {
		return "", "", err
	}
	defer os.Remove(spool.Name())
	defer spool.Close()

	var size int64
	if bundledDigest != nil {
		if u != nil {
			return "", "", ErrInvalidSource
		}
		digest := sha256.New()
		size, err = copyLocalArchive(ctx, final, io.MultiWriter(spool, digest))
		if err == nil && [sha256.Size]byte(digest.Sum(nil)) != *bundledDigest {
			return "", "", ErrNativePackageChanged
		}
	} else if release != nil {
		if u == nil {
			return "", "", ErrInvalidSource
		}
		fetch := *client
		fetch.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
		digest := sha256.New()
		size, err = fetchArchive(ctx, &fetch, u, io.MultiWriter(spool, digest))
		if err == nil && (size != release.Size || [sha256.Size]byte(digest.Sum(nil)) != release.SHA256) {
			return "", "", ErrMarketplaceMismatch
		}
	} else if u == nil {
		size, err = copyLocalArchive(ctx, final, spool)
	} else {
		final, size, err = downloadSource(ctx, client, u, spool)
	}
	if err != nil {
		return "", "", err
	}
	reader := &archiveReaderAt{ctx: ctx, file: spool, indexBudget: archiveMaxIndexReads}
	zr, err := zip.NewReader(reader, size)
	if err != nil {
		return "", "", fmt.Errorf("read ZIP index: %w", err)
	}
	reader.indexBudget = -1 // The index cap applies only to central directory parsing.
	entries, manifestRoot, err := inspectArchive(zr.File, size)
	if err != nil {
		return "", "", err
	}

	dest, err := os.MkdirTemp(staging, "extracted-*")
	if err != nil {
		return "", "", err
	}
	defer func() {
		if err != nil {
			_ = os.RemoveAll(dest)
		}
	}()
	root, err := os.OpenRoot(dest)
	if err != nil {
		return "", "", err
	}
	defer root.Close()
	for _, entry := range entries {
		if err := ctx.Err(); err != nil {
			return "", "", err
		}
		if err := extractArchiveEntry(root, entry, manifestRoot); err != nil {
			return "", "", fmt.Errorf("extract ZIP entry %q: %w", entry.name, err)
		}
	}
	if err := ctx.Err(); err != nil {
		return "", "", err
	}
	return final, filepath.Join(dest, manifestRoot), nil
}

func copyLocalArchive(ctx context.Context, source string, dst io.Writer) (int64, error) {
	if err := ctx.Err(); err != nil {
		return 0, err
	}
	before, err := os.Lstat(source)
	if err != nil {
		return 0, err
	}
	if !before.Mode().IsRegular() || before.Size() > archiveMaxDownload {
		return 0, errors.New("source must be a regular ZIP within the size limit")
	}
	file, err := os.Open(source)
	if err != nil {
		return 0, err
	}
	defer file.Close()
	opened, err := file.Stat()
	if err != nil || !opened.Mode().IsRegular() || !os.SameFile(before, opened) {
		return 0, errors.New("source ZIP changed while opening")
	}
	size, err := io.Copy(dst, io.NewSectionReader(&archiveReaderAt{ctx: ctx, file: file, indexBudget: -1}, 0, archiveMaxDownload+1))
	if err == nil && size > archiveMaxDownload {
		err = errors.New("source ZIP exceeds size limit")
	}
	return size, err
}

func fetchArchive(ctx context.Context, client *http.Client, u *url.URL, dst io.Writer) (int64, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return 0, err
	}
	req.Header.Set("Accept-Encoding", "identity")
	resp, err := client.Do(req)
	if err != nil {
		var urlErr *url.Error
		if errors.As(err, &urlErr) {
			err = urlErr.Err // Avoid including signed source queries in errors.
		}
		return 0, fmt.Errorf("fetch ZIP: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return 0, fmt.Errorf("fetch ZIP: HTTP %d", resp.StatusCode)
	}
	if resp.ContentLength > archiveMaxDownload {
		return 0, errors.New("ZIP download exceeds size limit")
	}
	size, err := io.Copy(dst, io.LimitReader(resp.Body, archiveMaxDownload+1))
	if err != nil {
		return 0, fmt.Errorf("read ZIP download: %w", err)
	}
	if size > archiveMaxDownload {
		return 0, errors.New("ZIP download exceeds size limit")
	}
	return size, nil
}

// archiveReaderAt bounds central directory parsing before archive/zip has
// materialized the file list, and observes cancellation during decompression.
type archiveReaderAt struct {
	ctx         context.Context
	file        *os.File
	indexBudget int64
}

func (r *archiveReaderAt) ReadAt(p []byte, off int64) (int, error) {
	if err := r.ctx.Err(); err != nil {
		return 0, err
	}
	if r.indexBudget >= 0 {
		if int64(len(p)) > r.indexBudget {
			return 0, errors.New("ZIP index exceeds read limit")
		}
		r.indexBudget -= int64(len(p))
	}
	return r.file.ReadAt(p, off)
}

type archiveEntry struct {
	file *zip.File
	name string
	dir  bool
	skip bool
}

type archiveNode struct {
	name     string
	dir      bool
	explicit bool
}

func inspectArchive(files []*zip.File, size int64) ([]archiveEntry, string, error) {
	if len(files) > archiveMaxEntries {
		return nil, "", errors.New("ZIP exceeds entry limit")
	}
	var expanded uint64
	nodes := make(map[string]archiveNode, len(files))
	entries := make([]archiveEntry, 0, len(files))
	for _, file := range files {
		entry, err := inspectArchiveEntry(file, size)
		if err != nil {
			return nil, "", fmt.Errorf("invalid ZIP entry %q: %w", file.Name, err)
		}
		if file.UncompressedSize64 > archiveMaxExpanded-expanded {
			return nil, "", errors.New("ZIP exceeds expanded size limit")
		}
		expanded += file.UncompressedSize64
		for name := entry.name; name != ""; {
			key := strings.ToLower(name)
			leaf := name == entry.name
			node := archiveNode{name: name, dir: !leaf || entry.dir, explicit: leaf}
			if prior, ok := nodes[key]; ok {
				if prior.name != name || prior.dir != node.dir || (prior.explicit && leaf) {
					return nil, "", fmt.Errorf("colliding ZIP path %q", name)
				}
				node.explicit = prior.explicit || leaf
			}
			nodes[key] = node
			i := strings.LastIndexByte(name, '/')
			if i < 0 {
				break
			}
			name = name[:i]
		}
		entries = append(entries, entry)
	}
	root, err := findArchiveRoot(entries)
	return entries, root, err
}

func inspectArchiveEntry(file *zip.File, size int64) (archiveEntry, error) {
	dir := strings.HasSuffix(file.Name, "/")
	name := strings.TrimSuffix(file.Name, "/")
	parts := strings.Split(name, "/")
	if len(name) > archiveMaxPath || len(parts) > archiveMaxDepth {
		return archiveEntry{}, errors.New("path exceeds ZIP name limits")
	}
	for _, part := range parts {
		if !validArchiveComponent(part) {
			return archiveEntry{}, errors.New("unsafe ZIP path")
		}
	}
	mode := file.Mode() &^ fs.ModePerm
	if (!dir && mode != 0) || (dir && mode != fs.ModeDir) {
		return archiveEntry{}, errors.New("links and special file modes are not allowed")
	}
	// archive/zip folds Unix type bits into FileMode and ignores DOS volume
	// labels and reparse points. Check those attributes before materializing.
	switch file.CreatorVersion >> 8 {
	case 3, 19: // Unix, macOS
		kind := file.ExternalAttrs >> 16 & 0xf000
		if kind != 0 && ((!dir && kind != 0x8000) || (dir && kind != 0x4000)) {
			return archiveEntry{}, errors.New("invalid Unix ZIP file type")
		}
	}
	if file.ExternalAttrs&0x408 != 0 {
		return archiveEntry{}, errors.New("DOS volume labels and reparse points are not allowed")
	}
	if file.Flags&(1|1<<6|1<<13) != 0 || (file.Method != zip.Store && file.Method != zip.Deflate) {
		return archiveEntry{}, errors.New("ZIP entry must be unencrypted and stored or deflated")
	}
	if dir && (file.UncompressedSize64 != 0 || file.CRC32 != 0) {
		return archiveEntry{}, errors.New("ZIP directory contains file data")
	}
	offset, err := file.DataOffset()
	if err != nil {
		return archiveEntry{}, err
	}
	if offset < 0 || offset > size || file.CompressedSize64 > uint64(size-offset) {
		return archiveEntry{}, errors.New("ZIP entry data lies outside the archive")
	}
	skip := (parts[0] == "__MACOSX" && (dir || len(parts) > 1)) ||
		(!dir && parts[len(parts)-1] == ".DS_Store")
	return archiveEntry{file: file, name: name, dir: dir, skip: skip}, nil
}

// Restrict names to printable ASCII so case and Unicode normalization rules
// cannot introduce filesystem aliases. Exclude Windows short-name aliases too.
func validArchiveComponent(name string) bool {
	if name == "" || len(name) > archiveMaxComponent || name[0] == ' ' ||
		strings.HasSuffix(name, ".") || strings.HasSuffix(name, " ") {
		return false
	}
	for i := 0; i < len(name); i++ {
		if c := name[i]; c < 0x20 || c > 0x7e || strings.ContainsRune(`"<>:\|?*~`, rune(c)) {
			return false
		}
	}
	base, _, _ := strings.Cut(name, ".")
	base = strings.ToUpper(strings.TrimRight(base, " "))
	switch base {
	case "CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$", "CLOCK$":
		return false
	}
	return !(len(base) == 4 && (strings.HasPrefix(base, "COM") || strings.HasPrefix(base, "LPT")) && base[3] >= '0' && base[3] <= '9')
}

func findArchiveRoot(entries []archiveEntry) (string, error) {
	var found bool
	var root string
	for _, entry := range entries {
		if entry.dir || entry.skip {
			continue
		}
		prefix, base, nested := strings.Cut(entry.name, "/")
		if !nested {
			base, prefix = prefix, ""
		}
		if !strings.EqualFold(base, archiveManifest) {
			continue
		}
		if base != archiveManifest || found {
			return "", errors.New("ZIP has ambiguous or incorrectly cased app manifests")
		}
		found, root = true, prefix
	}
	if !found {
		return "", errors.New("ZIP is missing opendesk.app.json at the root or in a single wrapper directory")
	}
	if root != "" {
		for _, entry := range entries {
			if !entry.skip && entry.name != root && !strings.HasPrefix(entry.name, root+"/") {
				return "", errors.New("ZIP wrapper directory is not the sole top-level package item")
			}
		}
	}
	return root, nil
}

func extractArchiveEntry(root *os.Root, entry archiveEntry, manifestRoot string) error {
	name := filepath.FromSlash(entry.name)
	if entry.dir {
		if entry.skip {
			return nil
		}
		return root.MkdirAll(name, 0700)
	}
	in, err := entry.file.Open()
	if err != nil {
		return err
	}
	defer in.Close()
	if entry.skip {
		return copyArchiveEntry(io.Discard, in, entry.file)
	}
	if err := root.MkdirAll(filepath.Dir(name), 0700); err != nil {
		return err
	}
	mode := fs.FileMode(0600)
	// Preserve owner execute only for macOS private extension payloads. The
	// staged package must still match its declared artifact and digest to install.
	if runtime.GOOS == "darwin" && entry.file.Mode().Perm()&0100 != 0 {
		prefix := "native-extensions/"
		if manifestRoot != "" {
			prefix = manifestRoot + "/" + prefix
		}
		if strings.HasPrefix(entry.name, prefix) {
			mode = 0700
		}
	}
	out, err := root.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, mode)
	if err != nil {
		return err
	}
	err = copyArchiveEntry(out, in, entry.file)
	return errors.Join(err, out.Close())
}

func copyArchiveEntry(dst io.Writer, src io.Reader, file *zip.File) error {
	crc := crc32.NewIEEE()
	n, err := io.Copy(io.MultiWriter(dst, crc), io.LimitReader(src, int64(file.UncompressedSize64)+1))
	if err != nil {
		return err
	}
	if uint64(n) != file.UncompressedSize64 || crc.Sum32() != file.CRC32 {
		return errors.New("ZIP entry size or checksum mismatch")
	}
	return nil
}
