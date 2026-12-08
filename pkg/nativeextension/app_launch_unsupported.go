//go:build !windows || !amd64

package nativeextension

import "context"

func runAppExtension(_ context.Context, _ appExecutable, _ []byte, _, _ *limitedBuffer) appProcessResult {
	return appProcessResult{
		code:    CodeInvalidExecutable,
		status:  StatusFailed,
		message: "App-private native extensions require Windows x64",
	}
}
