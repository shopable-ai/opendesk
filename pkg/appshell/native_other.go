//go:build !darwin && !windows

package appshell

import (
	"fmt"
	"runtime"
)

func newPlatformNativeHost(*Package, *ProductMenuPolicy) (NativeHost, error) {
	return nil, fmt.Errorf("App Mode tray is not supported on %s", runtime.GOOS)
}
