package main

import (
	"testing"

	"opendesk/pkg/appshell"
)

func TestMenuSettingsInboxRejectsCrossSessionReplayAndConcurrentSave(t *testing.T) {
	q := newMenuSettingsInbox("current")
	frame := func(kind, session string, id uint32) map[string]any {
		return map[string]any{"v": 1, "type": kind, "session": session, "id": id}
	}
	read := func(want string, id uint32) {
		t.Helper()
		select {
		case request := <-q.input:
			if request.Type != want || request.ID != id {
				t.Fatalf("received %#v, want %q id %d", request, want, id)
			}
		default:
			t.Fatalf("missing %q id %d", want, id)
		}
	}
	q.receive(frame("ready", "", 0))
	read("ready", 0)
	q.receive(frame("initialized", "old", 0))
	select {
	case <-q.invalid:
	default:
		t.Fatal("initialization from another session was accepted")
	}
	q.receive(frame("initialized", "current", 0))
	read("initialized", 0)
	q.receive(frame("save", "old", 100))
	q.receive(frame("save", "current", 1))
	q.receive(frame("save", "current", 2))
	read("save", 1)
	q.release()
	q.receive(frame("save", "current", 1))
	if len(q.input) != 0 {
		t.Fatal("a stale, parallel, or replayed save reached the owner")
	}
	q.receive(frame("close", "current", 3))
	read("close", 3)
}

func TestMenuSettingsCandidateAllowsOnlyBoundedEditorCommands(t *testing.T) {
	model := appshell.PersonalMenuEditor{CanSave: true, Finder: true, Groups: []appshell.ProductMenuLayoutGroup{{}}}
	for _, tc := range []struct {
		name string
		body map[string]any
		want string
	}{
		{"save", map[string]any{"type": "save", "hidden": []string{}, "order": []string{"open-examples"}}, "save"},
		{"restore defaults", map[string]any{"type": "save", "reset": true}, "save"},
		{"no implicit reset", map[string]any{"type": "save"}, ""},
		{"no mixed reset", map[string]any{"type": "save", "reset": true, "hidden": []string{}}, ""},
		{"finder", map[string]any{"type": "finder"}, "finder"},
		{"disabled editor", map[string]any{"type": "editor"}, ""},
		{"arbitrary action", map[string]any{"type": "execute"}, ""},
		{"arbitrary target path", map[string]any{"type": "finder", "path": "/tmp/target"}, ""},
		{"target a different group", map[string]any{"type": "save", "targetGroup": "tools"}, ""},
		{"wrong protocol", map[string]any{"v": 2, "type": "finder"}, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if _, exists := tc.body["v"]; !exists {
				tc.body["v"] = 1
			}
			r, err := decodeMenuSettingsRequest(tc.body)
			got := ""
			if err == nil {
				if event, ok := r.editorEvent(model); ok {
					got = event.Action
				}
			}
			if got != tc.want {
				t.Fatalf("accepted action %q, want %q", got, tc.want)
			}
		})
	}
	if _, ok := (menuSettingsRequest{Type: "save", Reset: true}).editorEvent(appshell.PersonalMenuEditor{CanSave: true}); ok {
		t.Fatal("an empty catalogue accepted a save")
	}
}
