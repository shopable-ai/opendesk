//go:build !windows && (!darwin || !cgo)

package appshell

import "context"

func PromptLinkApp(context.Context, LinkAppPrompt) (string, bool) { return "", false }
