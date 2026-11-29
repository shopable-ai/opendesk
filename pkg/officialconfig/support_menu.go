package officialconfig

import (
	"fmt"
	"regexp"
	"slices"
	"strings"
	"unicode"
)

var (
	supportMenuIDPattern       = regexp.MustCompile(`^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$`)
	supportMenuLabelKeyPattern = regexp.MustCompile(`^menu\.[A-Za-z0-9][A-Za-z0-9._-]*$`)
)

// SupportMenuItem references an existing action by ID or declares a new link.
type SupportMenuItem struct {
	ID       string `json:"id"`
	LabelKey string `json:"labelKey,omitempty"`
	URL      string `json:"url,omitempty"`
}

func validateSupportMenu(items []SupportMenuItem) error {
	seen := make(map[string]bool, len(items))
	for _, item := range items {
		if !supportMenuIDPattern.MatchString(item.ID) {
			return fmt.Errorf("official config supportMenu contains invalid ID %q", item.ID)
		}
		if seen[item.ID] {
			return fmt.Errorf("official config supportMenu contains duplicate ID %q", item.ID)
		}
		seen[item.ID] = true
		switch item.ID {
		case "home", "help", "customize":
			if item.LabelKey != "" || item.URL != "" {
				return fmt.Errorf("official config supportMenu item %q references an existing action", item.ID)
			}
		default:
			if !supportMenuLabelKeyPattern.MatchString(item.LabelKey) {
				return fmt.Errorf("official config supportMenu item %q requires a menu labelKey", item.ID)
			}
			target := strings.TrimFunc(item.URL, supportURLWhitespace)
			if !httpsURLPattern.MatchString(target) || strings.ContainsFunc(target, supportURLWhitespace) {
				return fmt.Errorf("official config supportMenu item %q requires an https URL", item.ID)
			}
		}
	}
	return nil
}

func normalizeSupportMenu(items []SupportMenuItem) []SupportMenuItem {
	items = slices.Clone(items)
	for i := range items {
		items[i].URL = strings.TrimFunc(items[i].URL, supportURLWhitespace)
	}
	return items
}

// Match the Official Shell's support URL normalization on both parsers.
func supportURLWhitespace(r rune) bool {
	return unicode.IsSpace(r) || r == '\ufeff'
}
