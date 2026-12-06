//go:build !darwin && !windows && !linux

package locale

func readSystemLanguages() ([]string, error) {
	return nil, ErrSystemLanguagesUnavailable
}
