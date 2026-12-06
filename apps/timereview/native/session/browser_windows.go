package session

import (
	"context"
	"golang.org/x/sys/windows"
)

func openBrowser(ctx context.Context, raw string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	u, err := windows.UTF16PtrFromString(raw)
	if err != nil {
		return err
	}
	return windows.ShellExecute(0, nil, u, nil, nil, windows.SW_SHOWNORMAL)
}
