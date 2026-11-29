package linkapp

import (
	"context"
	"encoding/json"
	"errors"
	"slices"

	"opendesk/pkg/appshell"
)

const MaxPinnedApps = 4

const pinFile = "pins.json"

var ErrPinnedAppsFull = errors.New("all linked app pin slots are occupied")

type pinPreferences struct {
	Version int      `json:"schemaVersion"`
	Seen    []string `json:"seen"`
	Pinned  []string `json:"pinned"`
}

// ListWithPins returns the registry and the ordered, stable IDs pinned in it.
// The first projection initializes preferences from the current registry order.
func (s *Store) ListWithPins(ctx context.Context) ([]Entry, []string, error) {
	var entries []Entry
	var pinned []string
	err := s.withEntries(ctx, func(current []Entry) error {
		prefs, err := s.readPins()
		if err != nil {
			return err
		}
		if prefs.reconcile(current) {
			if err := s.savePins(prefs); err != nil {
				return err
			}
		}
		entries, pinned = current, prefs.Pinned
		return nil
	})
	return entries, pinned, err
}

// SetPinned changes the preference for an app whose current release matches entry.
func (s *Store) SetPinned(ctx context.Context, entry Entry, pinned bool) error {
	return s.withEntries(ctx, func(entries []Entry) error {
		i := find(entries, entry.ID)
		if i < 0 || entries[i].Current != entry.Current {
			return ErrChanged
		}
		prefs, err := s.readPins()
		if err != nil {
			return err
		}
		changed := prefs.reconcile(entries)
		idx := slices.Index(prefs.Pinned, entry.ID)
		switch {
		case pinned && idx < 0:
			if len(prefs.Pinned) >= MaxPinnedApps {
				return ErrPinnedAppsFull
			}
			prefs.Pinned = append(prefs.Pinned, entry.ID)
		case !pinned && idx >= 0:
			prefs.Pinned = slices.Delete(prefs.Pinned, idx, idx+1)
		case !changed:
			return nil
		}
		return s.savePins(prefs)
	})
}

func (s *Store) readPins() (pinPreferences, error) {
	var prefs pinPreferences
	data, err := s.readStoreFile(pinFile, "invalid linked app pin preferences file")
	if err != nil || data == nil {
		return prefs, err
	}
	invalid := errors.New("invalid linked app pin preferences")
	if len(data) > indexLimit || json.Unmarshal(data, &prefs) != nil || prefs.Version != 1 ||
		len(prefs.Seen) > MaxEntries || len(prefs.Pinned) > MaxPinnedApps {
		return pinPreferences{}, invalid
	}
	seen := make(map[string]bool, len(prefs.Seen))
	for _, id := range prefs.Seen {
		if !appshell.IsThirdPartyPackageID(id) || seen[id] {
			return pinPreferences{}, invalid
		}
		seen[id] = true
	}
	for _, id := range prefs.Pinned {
		if !seen[id] {
			return pinPreferences{}, invalid
		}
		delete(seen, id)
	}
	return prefs, nil
}

func (prefs *pinPreferences) reconcile(entries []Entry) bool {
	ids := make([]string, 0, len(entries))
	for _, entry := range entries {
		ids = append(ids, entry.ID)
	}
	if prefs.Version == 1 && slices.Equal(prefs.Seen, ids) {
		return false
	}
	prefs.Pinned = slices.DeleteFunc(prefs.Pinned, func(id string) bool { return !slices.Contains(ids, id) })
	for _, id := range ids {
		if len(prefs.Pinned) == MaxPinnedApps {
			break
		}
		if !slices.Contains(prefs.Seen, id) {
			prefs.Pinned = append(prefs.Pinned, id)
		}
	}
	prefs.Version, prefs.Seen = 1, ids
	return true
}

// Checkpoint the registry's current membership before changing it. A later
// projection can recover the one outstanding install or removal by comparing
// IDs. In particular, an install made while full is recorded before a removal
// opens a slot, even if neither operation was followed by a projection.
func (s *Store) checkpointPins(entries []Entry) error {
	prefs, err := s.readPins()
	if err != nil {
		return err
	}
	if prefs.Version == 0 || !prefs.reconcile(entries) {
		return nil
	}
	return s.savePins(prefs)
}

func (s *Store) savePins(prefs pinPreferences) error {
	data, err := json.Marshal(prefs)
	if err != nil {
		return err
	}
	return s.replaceStoreFile(pinFile, ".pins-", data)
}
