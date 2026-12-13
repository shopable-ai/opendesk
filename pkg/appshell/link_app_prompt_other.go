//go:build !windows && (!darwin || !cgo)

package appshell

import "context"

func PromptLinkApp(context.Context, LinkAppPrompt) (string, bool) { return "", false }

func PromptAppStartup(ctx context.Context, prompt LinkAppPrompt) (string, bool) {
	return PromptLinkApp(ctx, prompt)
}
