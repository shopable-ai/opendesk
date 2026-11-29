//go:build !darwin

package linkapp

import (
	"errors"
	"os"
)

func leaseRelease(string) (*os.File, error) {
	return nil, errors.ErrUnsupported
}

func pruneRelease(string) error { return errors.ErrUnsupported }
