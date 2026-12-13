//go:build !darwin || !cgo

package main

import (
	"errors"
	"os"
)

func hasLinkedAppProductParent() bool { return false }

func inheritedLinkedRelease(string) (*os.File, error) { return nil, errors.ErrUnsupported }
