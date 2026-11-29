//go:build !darwin || !cgo

package main

import "opendesk/pkg/appshell"

func trustedStandalonePromptManager(*Config, *appshell.Package) *promptManagerOwner { return nil }
