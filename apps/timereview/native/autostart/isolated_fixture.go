//go:build timereview_fixture

package autostart

import (
	"encoding/json"
	"errors"
	"path/filepath"
)

type fixtureSystem struct {
	Authorization     string `json:"authorization"`
	Disabled          bool   `json:"disabled"`
	SettingsAvailable bool   `json:"settingsAvailable"`
}

func readFixtureSystem(preference string) (fixtureSystem, error) {
	var state fixtureSystem
	state.Authorization = "unavailable"
	data, err := readPrivate(filepath.Join(filepath.Dir(preference), "start-at-login-system.json"))
	if err == nil && data != nil {
		err = json.Unmarshal(data, &state)
	}
	return state, err
}

func observeIsolated(preference string) (registration, error) {
	state, err := readFixtureSystem(preference)
	return registration{authorization: state.Authorization, disabled: state.Disabled}, err
}

func openIsolatedSettings(preference string) error {
	state, err := readFixtureSystem(preference)
	if err != nil {
		return err
	}
	if !state.SettingsAvailable {
		return errors.New("login items settings unavailable in isolated profile")
	}
	return writePrivate(filepath.Join(filepath.Dir(preference), "start-at-login-settings-opened"), []byte("opened\n"))
}
