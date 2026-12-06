package locale

import "strings"

// Kept platform-independent so Linux environment rules are testable on every
// host. GNU gettext's LANGUAGE list overrides the effective message locale only
// outside C/POSIX; it is not a format/time locale.
func linuxLanguages(getenv func(string) string) ([]string, error) {
	if getenv == nil {
		return nil, ErrSystemLanguagesUnavailable
	}
	effective := "C"
	for _, name := range []string{"LC_ALL", "LC_MESSAGES", "LANG"} {
		if value := strings.TrimSpace(getenv(name)); value != "" {
			effective = value
			break
		}
	}
	if len(effective) > 128 {
		return nil, ErrSystemLanguagesUnavailable
	}
	if isPortableLocale(effective) {
		return []string{LocaleEnglish}, nil
	}
	effective = normalizeLinuxTag(effective)
	priority := strings.TrimSpace(getenv("LANGUAGE"))
	if len(priority) > 16384 {
		return nil, ErrSystemLanguagesUnavailable
	}
	if priority != "" {
		parts := strings.Split(priority, ":")
		if len(parts) > 128 {
			return nil, ErrSystemLanguagesUnavailable
		}
		languages := make([]string, 0, len(parts))
		for _, part := range parts {
			part = strings.TrimSpace(part)
			if part == "" {
				continue
			}
			if len(part) > 128 {
				return nil, ErrSystemLanguagesUnavailable
			}
			language := normalizeLinuxTag(part)
			languages = append(languages, language)
			// C/POSIX in the priority list explicitly asks for the source
			// language rather than any later translation.
			if isPortableLocale(part) {
				break
			}
		}
		if len(languages) != 0 {
			return languages, nil
		}
	}
	return []string{effective}, nil
}

func isPortableLocale(value string) bool {
	base, _, _ := strings.Cut(strings.TrimSpace(value), "@")
	base, _, _ = strings.Cut(base, ".")
	return strings.EqualFold(base, "C") || strings.EqualFold(base, "POSIX")
}

func normalizeLinuxTag(value string) string {
	base, modifier, hasModifier := strings.Cut(strings.TrimSpace(value), "@")
	base, _, _ = strings.Cut(base, ".")
	base = strings.ReplaceAll(base, "_", "-")
	if strings.EqualFold(base, "C") || strings.EqualFold(base, "POSIX") {
		return LocaleEnglish
	}
	if hasModifier {
		script := map[string]string{
			"hans": "Hans", "simplified": "Hans",
			"hant": "Hant", "traditional": "Hant",
			"latin": "Latn", "latn": "Latn",
			"cyrillic": "Cyrl", "cyrl": "Cyrl",
		}[strings.ToLower(modifier)]
		if script == "" {
			return base + "@" + modifier
		}
		parts := strings.Split(base, "-")
		if len(parts) > 1 && len(parts[1]) == 4 && asciiLetters(strings.ToLower(parts[1])) {
			if !strings.EqualFold(parts[1], script) {
				return base + "@" + modifier
			}
		} else {
			base = parts[0] + "-" + script
			if len(parts) > 1 {
				base += "-" + strings.Join(parts[1:], "-")
			}
		}
	}
	return base
}
