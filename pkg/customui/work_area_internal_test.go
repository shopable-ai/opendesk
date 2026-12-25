package customui

import (
	"encoding/json"
	"testing"
)

func TestNativeWorkAreaReadbackSurvivesProtocol(t *testing.T) {
	var state WindowState
	if err := json.Unmarshal([]byte(`{"bounds":{"x":1860,"y":850,"width":60,"height":228},"workArea":{"x":0,"y":25,"width":1920,"height":985}}`), &state); err != nil {
		t.Fatal(err)
	}
	if state.WorkArea == nil || state.WorkArea.Y != 25 || state.WorkArea.Height != 985 || state.Bounds.Y != 850 {
		t.Fatalf("work area was discarded or substituted for bounds: %+v", state)
	}
	var legacy WindowState
	if err := json.Unmarshal([]byte(`{"bounds":{"x":0,"y":0,"width":60,"height":228}}`), &legacy); err != nil || legacy.WorkArea != nil {
		t.Fatal("legacy hosts must omit unverified work area", err)
	}
}
