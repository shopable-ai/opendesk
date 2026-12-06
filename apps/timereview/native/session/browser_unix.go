//go:build !windows

package session

import (
	"context"
	"os/exec"
	"runtime"
)

func openBrowser(ctx context.Context, raw string) error {
	command := "xdg-open"
	if runtime.GOOS == "darwin" {
		command = "/usr/bin/open"
	}
	return exec.CommandContext(ctx, command, raw).Run()
}
