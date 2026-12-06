package locale

// SystemLanguages returns the user's ordered UI language preferences. Platform
// failures return a controlled error, and never alter the process locale.
func SystemLanguages() ([]string, error) {
	languages, err := readSystemLanguages()
	if err != nil || len(languages) == 0 || len(languages) > 128 {
		return nil, ErrSystemLanguagesUnavailable
	}
	for _, language := range languages {
		if len(language) == 0 || len(language) > 128 {
			return nil, ErrSystemLanguagesUnavailable
		}
	}
	return languages, nil
}
