//go:build !timereview_fixture

package autostart

import "errors"

func observeIsolated(string) (registration, error) {
	return registration{authorization: "unavailable"}, nil
}

func openIsolatedSettings(string) error {
	return errors.New("login items settings unavailable in isolated profile")
}
