package linkapp

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"opendesk/pkg/appshell"
	"opendesk/pkg/nativeextension"
)

var nativePackageSHA256 = regexp.MustCompile("^[a-f0-9]{64}$")

type NativeReview struct {
	SHA256      string
	EntrySHA256 string
	Extensions  []nativeextension.AppDependency
}

// .runtime is reserved for host-generated execution output. A new native ZIP
// cannot ship it, and a managed native app cannot use it as its entry directory.
func reviewNativePackage(ctx context.Context, app *appshell.Package, entry []byte) (*NativeReview, error) {
	entryPath, err := filepath.Rel(app.Root, app.EntryPath)
	if err != nil || strings.EqualFold(strings.Split(entryPath, string(filepath.Separator))[0], ".runtime") {
		return nil, errors.New("invalid native app entry path")
	}
	root, err := os.OpenRoot(app.Root)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	packageHash := sha256.New()
	var count int
	var size int64
	review := &NativeReview{Extensions: app.Manifest.NativeExtensions}
	manifestSeen := false
	err = fs.WalkDir(root.FS(), ".", func(path string, d fs.DirEntry, err error) error {
		if err != nil || path == "." {
			return err
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		if strings.EqualFold(path, ".runtime") {
			return errors.New(".runtime is reserved for execution output")
		}
		count++
		// ZIPs may omit directory entries. Extraction creates those parents.
		if count > archiveMaxEntries*archiveMaxDepth || len(path) > archiveMaxPath {
			return errors.New("native app package exceeds ZIP path limits")
		}
		if d.IsDir() {
			fmt.Fprintf(packageHash, "directory %q\n", path)
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		if !info.Mode().IsRegular() || info.Size() > archiveMaxExpanded-size {
			return errors.New("invalid file in native app package")
		}
		file, err := root.Open(path)
		if err != nil {
			return err
		}
		defer file.Close()
		opened, err := file.Stat()
		if err != nil || !os.SameFile(info, opened) || opened.Mode() != info.Mode() {
			return errors.Join(ErrNativePackageChanged, err)
		}
		fileHash := sha256.New()
		n, err := io.Copy(fileHash, io.LimitReader(file, info.Size()+1))
		after, statErr := file.Stat()
		if err != nil || statErr != nil || n != info.Size() || after.ModTime() != info.ModTime() || after.Mode() != info.Mode() {
			return errors.Join(ErrNativePackageChanged, err, statErr)
		}
		size += n
		digest := fileHash.Sum(nil)
		if path == appshell.ManifestFileName {
			if [32]byte(digest) != app.ManifestSHA256 {
				return ErrNativePackageChanged
			}
			manifestSeen = true
		}
		if path == filepath.ToSlash(entryPath) {
			if entry != nil && [32]byte(digest) != sha256.Sum256(entry) {
				return ErrNativePackageChanged
			}
			review.EntrySHA256 = fmt.Sprintf("%x", digest)
		}
		fmt.Fprintf(packageHash, "file %q %o %x\n", path, info.Mode().Perm(), digest)
		return nil
	})
	if err != nil {
		return nil, err
	}
	if !manifestSeen || review.EntrySHA256 == "" {
		return nil, ErrNativePackageChanged
	}
	review.SHA256 = fmt.Sprintf("%x", packageHash.Sum(nil))
	return review, nil
}

// CheckNativeLaunch is called after checking the inherited release directory lease.
func (s *Store) CheckNativeLaunch(ctx context.Context, key string, app *appshell.Package, content []byte) (string, error) {
	entries, err := s.List(ctx)
	if err != nil {
		return "", err
	}
	i := find(entries, app.Manifest.ID)
	if i < 0 || entries[i].Current.Key != key || s.releasePath(entries[i].Current) != app.Root || entries[i].Current.Version != app.Manifest.Version {
		return "", ErrChanged
	}
	return checkNativePackage(ctx, entries[i].Current, app, content)
}

func checkNativePackage(ctx context.Context, release Release, app *appshell.Package, content []byte) (string, error) {
	if release.NativePackageSHA256 == "" {
		if app.NativeExtensions != nil {
			return "", ErrNativeReviewRequired
		}
		return "", nil
	}
	if app.NativeExtensions == nil {
		return "", ErrNativePackageChanged
	}
	review, err := reviewNativePackage(ctx, app, content)
	if err != nil || release.NativePackageSHA256 != review.SHA256 {
		return "", errors.Join(ErrNativePackageChanged, err)
	}
	return review.SHA256, nil
}
