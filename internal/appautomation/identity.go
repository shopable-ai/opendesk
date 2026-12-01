package appautomation

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"hash"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"syscall"

	"opendesk/pkg/runtimeversion"
)

type packageKey struct{}
type packageIdentity struct {
	path, id, version, fingerprint string
	err                            error
}

const (
	maxPackageFingerprintBytes   = 64 << 20
	maxPackageFingerprintEntries = 4096
	maxPackageFingerprintDepth   = 32
)

// WithPackage captures the primary app's package before the engine runs. The
// launcher provides the resolved entry path so the fingerprint uses the exact
// bytes passed to the engine for that file.
func WithPackage(ctx context.Context, root, id, version, manifestPath string, entry []byte, entryPath ...string) context.Context {
	if !Supported() {
		return ctx
	}
	pkg := packageIdentity{path: root, id: id, version: version}
	var resolvedEntry string
	if len(entryPath) != 0 {
		resolvedEntry = entryPath[0]
	}
	pkg.fingerprint, pkg.err = packageFingerprint(root, manifestPath, resolvedEntry, entry)
	return context.WithValue(ctx, packageKey{}, pkg)
}

func packageFingerprint(rootPath, manifestPath, entryPath string, entry []byte) (string, error) {
	if len(entry) > maxPackageFingerprintBytes {
		return "", fmt.Errorf("package exceeds %d fingerprint bytes", maxPackageFingerprintBytes)
	}
	rootInfo, err := os.Lstat(rootPath)
	if err != nil {
		return "", err
	}
	if !rootInfo.IsDir() {
		return "", fmt.Errorf("fingerprint root must be a directory")
	}
	root, err := os.OpenRoot(rootPath)
	if err != nil {
		return "", err
	}
	defer root.Close()
	manifest, err := fingerprintFileInfo(root, rootPath, manifestPath)
	if err != nil {
		return "", err
	}
	scan := packageFingerprintScan{
		root: root, sum: sha256.New(), remainingBytes: maxPackageFingerprintBytes - int64(len(entry)),
		remainingEntries: maxPackageFingerprintEntries, entryDigest: digest(entry), manifest: manifest,
	}
	if entryPath != "" {
		scan.entry, err = fingerprintFileInfo(root, rootPath, entryPath)
		if err != nil {
			return "", err
		}
	}
	fmt.Fprintf(scan.sum, "opendesk-package-v1 %s\n", scan.entryDigest)
	if err := scan.walk(".", rootInfo, 0); err != nil {
		return "", err
	}
	if !scan.sawManifest || (scan.entry != nil && !scan.sawEntry) {
		return "", fmt.Errorf("package manifest or entry is unavailable in the resource tree")
	}
	return hex.EncodeToString(scan.sum.Sum(nil)), nil
}

func fingerprintFileInfo(root *os.Root, rootPath, filePath string) (os.FileInfo, error) {
	name, err := filepath.Rel(rootPath, filePath)
	if err != nil || !filepath.IsLocal(name) {
		return nil, fmt.Errorf("fingerprint file is outside the package root")
	}
	info, err := root.Lstat(name)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, fmt.Errorf("unsupported package resource %q", name)
	}
	return info, nil
}

type packageFingerprintScan struct {
	root             *os.Root
	sum              hash.Hash
	remainingBytes   int64
	remainingEntries int
	entryDigest      string
	manifest, entry  os.FileInfo
	sawManifest      bool
	sawEntry         bool
}

func (s *packageFingerprintScan) walk(name string, expected os.FileInfo, depth int) error {
	if depth > maxPackageFingerprintDepth {
		return fmt.Errorf("package resource depth exceeds %d", maxPackageFingerprintDepth)
	}
	dir, err := s.root.OpenFile(name, os.O_RDONLY|syscall.O_NONBLOCK, 0)
	if err != nil {
		return err
	}
	defer dir.Close()
	info, err := dir.Stat()
	if err != nil || !info.IsDir() || !os.SameFile(expected, info) {
		return fmt.Errorf("package directory changed while fingerprinting %q", name)
	}
	// A limited ReadDir bounds memory even for an oversized directory.
	entries, err := dir.ReadDir(s.remainingEntries + 1)
	if err != nil && err != io.EOF {
		return err
	}
	if len(entries) > s.remainingEntries {
		return fmt.Errorf("package exceeds %d fingerprint entries", maxPackageFingerprintEntries)
	}
	s.remainingEntries -= len(entries)
	sort.Slice(entries, func(i, j int) bool { return entries[i].Name() < entries[j].Name() })
	for _, entry := range entries {
		// Exclude hidden checkout metadata and private runtime state.
		if strings.HasPrefix(entry.Name(), ".") {
			continue
		}
		child := filepath.Join(name, entry.Name())
		info, err := s.root.Lstat(child)
		if err != nil {
			return err
		}
		if info.IsDir() {
			err = s.walk(child, info, depth+1)
		} else {
			err = s.addFile(child, info)
		}
		if err != nil {
			return err
		}
	}
	return nil
}

func (s *packageFingerprintScan) addFile(name string, info os.FileInfo) error {
	if !info.Mode().IsRegular() {
		return fmt.Errorf("unsupported package resource %q", name)
	}
	if s.entry != nil && os.SameFile(info, s.entry) {
		s.sawEntry = true
		fmt.Fprintf(s.sum, "%q %s\n", filepath.ToSlash(name), s.entryDigest)
		return nil
	}
	if info.Size() > s.remainingBytes {
		return fmt.Errorf("package exceeds %d fingerprint bytes", maxPackageFingerprintBytes)
	}
	file, err := s.root.OpenFile(name, os.O_RDONLY|syscall.O_NONBLOCK, 0)
	if err != nil {
		return err
	}
	defer file.Close()
	opened, err := file.Stat()
	if err != nil || !opened.Mode().IsRegular() || !os.SameFile(info, opened) {
		return fmt.Errorf("package file changed while fingerprinting %q", name)
	}
	sum := sha256.New()
	size, err := io.Copy(sum, io.LimitReader(file, s.remainingBytes+1))
	if err != nil {
		return err
	}
	if size > s.remainingBytes {
		return fmt.Errorf("package exceeds %d fingerprint bytes", maxPackageFingerprintBytes)
	}
	after, err := file.Stat()
	if err != nil || size != opened.Size() || after.Size() != size || !after.ModTime().Equal(opened.ModTime()) {
		return fmt.Errorf("package file changed while fingerprinting %q", name)
	}
	s.remainingBytes -= size
	s.sawManifest = s.sawManifest || os.SameFile(info, s.manifest)
	fmt.Fprintf(s.sum, "%q %x\n", filepath.ToSlash(name), sum.Sum(nil))
	return nil
}

func Supported() bool { return runtime.GOOS == "darwin" }

func Available(ctx context.Context) bool {
	if ctx == nil {
		return false
	}
	_, ok := ctx.Value(packageKey{}).(packageIdentity)
	return ok
}

func actualIdentity(ctx context.Context, library string) (Identity, error) {
	pkg, ok := ctx.Value(packageKey{}).(packageIdentity)
	if !ok {
		return Identity{}, failure("UNAVAILABLE", "App Mode automation is unavailable")
	}
	if pkg.err != nil {
		return Identity{}, fmt.Errorf("fingerprint app package: %w", pkg.err)
	}
	library, err := canonicalLibrary(library)
	if err != nil {
		return Identity{}, failure("INVALID_ARGUMENT", "libraryPath must identify a canonical local file or directory")
	}
	executable, err := os.Executable()
	if err != nil {
		return Identity{}, err
	}
	executable, err = filepath.EvalSymlinks(executable)
	if err != nil {
		return Identity{}, err
	}
	f, err := os.Open(executable)
	if err != nil {
		return Identity{}, err
	}
	defer f.Close()
	hash := sha256.New()
	if _, err := io.Copy(hash, f); err != nil {
		return Identity{}, err
	}
	pid := os.Getpid()
	start, err := processStart(pid)
	if err != nil {
		return Identity{}, err
	}
	return Identity{
		PackageID: pkg.id, PackagePath: pkg.path, PackageVersion: pkg.version, PackageFingerprint: pkg.fingerprint,
		RuntimePath: executable, RuntimeVersion: runtimeversion.Current, RuntimeFingerprint: hex.EncodeToString(hash.Sum(nil)),
		PID: pid, ProcessStart: start, Generation: NewID(), LibraryPath: library,
	}, nil
}

func canonicalLibrary(path string) (string, error) {
	if !filepath.IsAbs(path) || len(path) > 4096 {
		return "", fmt.Errorf("invalid library path")
	}
	canonical, err := filepath.EvalSymlinks(path)
	if err == nil {
		info, err := os.Stat(canonical)
		if err != nil || !(info.IsDir() || info.Mode().IsRegular()) {
			return "", fmt.Errorf("invalid library type")
		}
		return canonical, nil
	}
	if !os.IsNotExist(err) {
		return canonical, err
	}
	// A first-run library can have no data file yet. Its parent must exist,
	// and a dangling symlink must never turn into a new authorization target.
	if _, err := os.Lstat(path); !os.IsNotExist(err) {
		return "", fmt.Errorf("unresolved library path")
	}
	parent, err := filepath.EvalSymlinks(filepath.Dir(path))
	if err != nil {
		return "", err
	}
	info, err := os.Stat(parent)
	if err != nil || !info.IsDir() {
		return "", fmt.Errorf("invalid library parent")
	}
	return filepath.Join(parent, filepath.Base(path)), nil
}

func confirmLibrary(source, expected string) error {
	if actual, err := canonicalLibrary(source); err != nil || actual != expected {
		return failure("TARGET_MISMATCH", "the app's registered library now resolves to a different target")
	}
	return nil
}

func digest(data []byte) string {
	hash := sha256.Sum256(data)
	return hex.EncodeToString(hash[:])
}
