package customui

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestTrustedFixedBytesAndContainment(t *testing.T) {
	root := t.TempDir()
	html := []byte("<script>window.React={};</script>")
	path := filepath.Join(root, "app.html")
	if err := os.WriteFile(path, html, 0600); err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(html)
	input := TrustedFile{File: "app.html", SHA256: hex.EncodeToString(sum[:])}
	fixed, err := LoadTrustedContent(input, root)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("changed"), 0600); err != nil {
		t.Fatal(err)
	}
	if fixed.HTML != string(html) {
		t.Fatal("snapshot changed")
	}
	if _, err = LoadTrustedContent(input, root); err == nil {
		t.Fatal("digest mismatch accepted")
	}
	for _, file := range []string{"../app.html", "https://example.org/app.html", ""} {
		input.File = file
		if _, err = LoadTrustedContent(input, root); err == nil {
			t.Fatalf("accepted %q", file)
		}
	}
}

func TestTrustedJSONLimitsAndNull(t *testing.T) {
	for _, data := range []string{`null`, `{"text":"</script>\\u2028","list":[true,1]}`} {
		if err := ValidateTrustedJSON([]byte(data)); err != nil {
			t.Fatal(err)
		}
	}
	for _, data := range []string{`NaN`, strings.Repeat("[", 34) + "0" + strings.Repeat("]", 34), `"` + strings.Repeat("a", 65536) + `"`, `[` + strings.Repeat("0,", 4096) + `0]`} {
		if err := ValidateTrustedJSON([]byte(data)); err == nil {
			t.Fatal("unbounded JSON accepted")
		}
	}
	data, err := json.Marshal(Event{Type: "message", Value: nil})
	if err != nil || !strings.Contains(string(data), `"value":null`) {
		t.Fatalf("null lost: %s %v", data, err)
	}
}

func TestTrustedMessageEventValidatesWireBytesAndStructure(t *testing.T) {
	exact := `"` + strings.Repeat("€", 21844) + `ab"`
	for _, tc := range []struct {
		name, wireValue string
		valid           bool
	}{
		{"null", `,"value":null`, true},
		{"exact UTF-8 byte boundary", `,"value":` + exact, true},
		{"over byte boundary", `,"value":` + strings.Replace(exact, "ab", "abc", 1), false},
		{"missing value", "", false},
		{"non-finite number", `,"value":1e500`, false},
		{"duplicate keys still count as values", `,"value":{` + strings.Repeat(`"duplicate":0,`, 4096) + `"duplicate":1}`, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var event Event
			err := json.Unmarshal([]byte(`{"type":"message"`+tc.wireValue+`}`), &event)
			if (err == nil) != tc.valid {
				t.Fatalf("validation error = %v, want accepted = %t", err, tc.valid)
			}
		})
	}
}

func TestTrustedNormalizeKeepsSeparateSurface(t *testing.T) {
	root := t.TempDir()
	spec := WindowSpec{ID: "trusted", Kind: "floating", Bounds: Bounds{Width: 380, Height: 480}, Trusted: &TrustedContent{HTML: "<script>window.React={}</script>"}}
	normalized, err := Normalize(spec, root)
	if err != nil || normalized.Kind != "floating" || normalized.Trusted.HTML != spec.Trusted.HTML || len(normalized.Controls) != 0 || normalized.Content.HTML != "" {
		t.Fatalf("trusted normalization: %+v %v", normalized, err)
	}
	spec.Content.HTML = "<div></div>"
	if _, err = Normalize(spec, root); err == nil {
		t.Fatal("mixed restricted/trusted content accepted")
	}
	spec.Trusted = nil
	spec.Content.HTML = "<script>window.React={}</script>"
	if _, err = Normalize(spec, root); err == nil {
		t.Fatal("ordinary window accepted scripts")
	}
}

func TestTrustedResizableWidth(t *testing.T) {
	for _, tc := range []struct {
		name, kind, chrome string
		trusted, enabled   bool
		valid              bool
	}{
		{name: "default", kind: "floating", chrome: "none", trusted: true, valid: true},
		{name: "borderless", kind: "floating", chrome: "none", trusted: true, enabled: true, valid: true},
		{name: "system chrome", kind: "floating", trusted: true, enabled: true},
		{name: "normal", kind: "normal", chrome: "none", trusted: true, enabled: true},
		{name: "ordinary HTML", kind: "floating", chrome: "none", enabled: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			spec := WindowSpec{ID: "test", Kind: tc.kind, Chrome: tc.chrome, ResizableWidth: tc.enabled,
				Bounds: Bounds{Width: 468, Height: 54}}
			if tc.trusted {
				spec.Trusted = &TrustedContent{HTML: "<div></div>"}
			} else {
				spec.Content.HTML = "<div></div>"
			}
			normalized, err := Normalize(spec, "")
			if !tc.valid {
				if err == nil {
					t.Fatal("invalid resize opt-in was accepted")
				}
				return
			}
			if err != nil || normalized.ResizableWidth != tc.enabled || normalized.Bounds != spec.Bounds {
				t.Fatalf("unexpected normalization: %+v, %v", normalized, err)
			}
		})
	}
}
