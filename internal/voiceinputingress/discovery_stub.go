//go:build !darwin || !cgo

package voiceinputingress

import "context"

func advertiseReceiver(context.Context, int, string, string, string) {}
