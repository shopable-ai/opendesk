//go:build !darwin && !linux

package localagent

import (
	"errors"
	"os"
)

func lockWorkspaceInode(*os.File, bool) (string, bool, error) {
	return "", false, errors.New("workspace execution leases are unsupported on this platform")
}
