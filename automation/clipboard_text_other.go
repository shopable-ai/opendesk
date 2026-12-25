//go:build !windows

package automation

import "github.com/atotto/clipboard"

func readClipboardText() (string, error) { return clipboard.ReadAll() }
func clearClipboardText() error          { return clipboard.WriteAll("") }
