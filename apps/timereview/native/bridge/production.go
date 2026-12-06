//go:build darwin && cgo && !timereview_fixture

package main

import (
	"flag"
	"opendesk/apps/timereview/native/session"
)

const isolated = false

func sourceFlags(*flag.FlagSet, *config)              {}
func configureSession(config, *session.Options) error { return nil }
