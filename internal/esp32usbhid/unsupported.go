//go:build !cgo || (!darwin && !windows)

package esp32usbhid

import "context"

const Supported = false

func platformRun(context.Context, Request) Result {
	return Result{State: "unsupported", Reason: "unsupported"}
}
