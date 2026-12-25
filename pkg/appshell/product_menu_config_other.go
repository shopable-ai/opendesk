//go:build !windows

package appshell

import "os"

func createPrivateMenuFile(dir, pattern string) (*os.File, error) {
	return os.CreateTemp(dir, pattern)
}

func checkPrivateMenuFile(file *os.File) error {
	info, err := file.Stat()
	if err != nil {
		return err
	}
	if info.Mode().Perm() != 0o600 {
		return os.ErrPermission
	}
	return nil
}
