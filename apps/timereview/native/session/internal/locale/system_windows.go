//go:build windows

package locale

import "golang.org/x/sys/windows"

func readSystemLanguages() ([]string, error) {
	// MUI_LANGUAGE_NAME requests locale names, rather than language ID strings.
	// The existing x/sys wrapper handles sizing and the UTF-16 multi-string.
	return windows.GetUserPreferredUILanguages(windows.MUI_LANGUAGE_NAME)
}
