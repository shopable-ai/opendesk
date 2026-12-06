//go:build darwin && !cgo

package locale

func readSystemLanguages() ([]string, error) {
	return nil, ErrSystemLanguagesUnavailable
}
