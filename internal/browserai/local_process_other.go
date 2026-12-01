//go:build !darwin && !linux

package browserai

import "os"

func terminateProcessTree(root *os.Process) error { return root.Kill() }
