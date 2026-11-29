//go:build !darwin || !cgo

package appshell

import "context"

const nativeBrowserStatusAvailable = false

func showBrowserStatus(context.Context, BrowserStatusOptions, func(context.Context, BrowserStatusEvent) BrowserStatusView) bool {
	return false
}
