//go:build linux

package locale

import "os"

func readSystemLanguages() ([]string, error) {
	return linuxLanguages(os.Getenv)
}
