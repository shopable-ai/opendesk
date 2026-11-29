package promptmanager

import (
	"os"
	"path/filepath"
)

// BindDirectory captures the installed product's fixed canonical library
// directory. The predicate inspects directory metadata only. Fixture builds
// instead use their private, pinned directory and generation check.
func BindDirectory(path string) func() bool {
	if !filepath.IsAbs(path) || filepath.Clean(path) != path {
		return nil
	}
	stat := func() os.FileInfo {
		if resolved, err := filepath.EvalSymlinks(path); err != nil || resolved != path {
			return nil
		}
		if info, err := os.Lstat(path); err == nil && info.IsDir() {
			return info
		}
		return nil
	}
	original := stat()
	if original == nil {
		return nil
	}
	return func() bool {
		current := stat()
		return current != nil && os.SameFile(original, current)
	}
}
