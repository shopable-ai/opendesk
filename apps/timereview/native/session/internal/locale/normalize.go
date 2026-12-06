package locale

import (
	"errors"
	"strings"
)

const (
	LocaleChinese = "zh-CN"
	LocaleEnglish = "en"
)

var ErrSystemLanguagesUnavailable = errors.New("system UI languages unavailable")

// NormalizeLocale maps supported BCP 47 tags and legacy underscore aliases to
// product IDs. An explicit script takes priority over a region: zh-Hans-TW is
// simplified, while zh-Hant-CN is unsupported. Unknown Chinese regions are not
// treated as simplified. Locale encoding/modifier suffixes belong to the Linux
// detector, and are deliberately not accepted as manual preferences here.
func NormalizeLocale(value string) (string, bool) {
	value = strings.TrimSpace(value)
	if len(value) == 0 || len(value) > 128 {
		return "", false
	}
	parts := strings.Split(strings.ToLower(strings.ReplaceAll(value, "_", "-")), "-")
	if !asciiLetters(parts[0]) || len(parts[0]) < 2 || len(parts[0]) > 8 {
		return "", false
	}
	i := 1
	script, region := "", ""
	if i < len(parts) && len(parts[i]) == 4 && asciiLetters(parts[i]) {
		script = parts[i]
		i++
	}
	if i < len(parts) && ((len(parts[i]) == 2 && asciiLetters(parts[i])) || (len(parts[i]) == 3 && asciiDigits(parts[i]))) {
		region = parts[i]
		i++
	}
	seen := make(map[string]bool)
	for i < len(parts) && len(parts[i]) > 1 {
		p := parts[i]
		if !asciiAlphanumeric(p) || !((len(p) >= 5 && len(p) <= 8) || (len(p) == 4 && p[0] >= '0' && p[0] <= '9')) || seen[p] {
			return "", false
		}
		seen[p] = true
		i++
	}
	for i < len(parts) {
		singleton := parts[i]
		if len(singleton) != 1 || !asciiAlphanumeric(singleton) || seen[singleton] {
			return "", false
		}
		seen[singleton] = true
		i++
		start := i
		minimum := 2
		if singleton == "x" {
			minimum = 1
		}
		for i < len(parts) && len(parts[i]) >= minimum {
			if len(parts[i]) > 8 || !asciiAlphanumeric(parts[i]) {
				return "", false
			}
			i++
		}
		if start == i || (singleton == "x" && i != len(parts)) {
			return "", false
		}
	}
	switch parts[0] {
	case "en":
		return LocaleEnglish, true
	case "zh":
		if script != "" {
			if script == "hans" {
				return LocaleChinese, true
			}
			return "", false
		}
		if region == "" || region == "cn" || region == "sg" {
			return LocaleChinese, true
		}
	}
	return "", false
}

func asciiLetters(s string) bool {
	if s == "" {
		return false
	}
	for _, c := range s {
		if c < 'a' || c > 'z' {
			return false
		}
	}
	return true
}

func asciiDigits(s string) bool {
	if s == "" {
		return false
	}
	for _, c := range s {
		if c < '0' || c > '9' {
			return false
		}
	}
	return true
}

func asciiAlphanumeric(s string) bool {
	if s == "" {
		return false
	}
	for _, c := range s {
		if !(c >= 'a' && c <= 'z') && !(c >= '0' && c <= '9') {
			return false
		}
	}
	return true
}
