//go:build !windows

package linkapp

import "os"

func replaceIndex(from, to string) error { return os.Rename(from, to) }
