//go:build !darwin || !cgo

package appshell

import "errors"

func newPlatformReopenNativeHost() (NativeHost, error) {
	return nil, errors.New("Finder reopen requires macOS with cgo/AppKit")
}
