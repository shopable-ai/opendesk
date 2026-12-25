//go:build windows

package automation

import "os"

// Go's Windows Rename calls MoveFileExW with MOVEFILE_REPLACE_EXISTING
// and no COPY_ALLOWED. Both paths are siblings. Propagate sharing failures
// without deleting or truncating the old file.
func fileJSONAtomicReplace(temporaryPath, targetPath string) error {
	return os.Rename(temporaryPath, targetPath)
}
