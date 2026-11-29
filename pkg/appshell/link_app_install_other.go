//go:build (!darwin || !cgo) && !windows

package appshell

import (
	"context"
	"errors"
)

func RunLinkAppInstaller(context.Context, map[string]string, string, func(context.Context, LinkAppInstallAction) LinkAppInstallState) error {
	return errors.New("linked app installer is unavailable on this platform")
}
