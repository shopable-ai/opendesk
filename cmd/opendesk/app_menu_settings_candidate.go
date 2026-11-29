package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"path/filepath"
	"sync"
	"sync/atomic"
	"time"

	"opendesk/pkg/appshell"
	"opendesk/pkg/customui"
	"opendesk/pkg/localization"
)

// Only the official macOS bundle builder sets these. Normal builds continue
// through the AppKit editor, even if a panel is present on disk.
var bundledMenuSettingsCandidate, bundledMenuSettingsDigest string

const menuSettingsResource = "menu-settings/panel.html"
const menuSettingsWindowID = "personal-menu-settings"
const menuSettingsVersion = 1

var menuSettingsSessionSequence atomic.Uint64

type menuSettingsOpen struct {
	focus    chan struct{}
	isAppKit bool
}

func personalMenuConfigAction(ctx context.Context, policy *appshell.ProductMenuPolicy, shell *appshell.Shell, root string, driver *customui.ProcessDriver) appshell.ActionSink {
	var mu sync.Mutex
	var current *menuSettingsOpen
	return func(appshell.ActionEvent) error {
		mu.Lock()
		defer mu.Unlock()
		if ctx.Err() != nil {
			return nil
		}
		if current != nil {
			if current.isAppKit {
				appshell.FocusPersonalMenuEditor()
			} else {
				select {
				case current.focus <- struct{}{}:
				default:
				}
			}
			return nil
		}
		open := &menuSettingsOpen{focus: make(chan struct{}, 1)}
		current = open
		done := func() {
			mu.Lock()
			defer mu.Unlock()
			if current == open {
				current = nil
			}
		}
		go func() {
			if bundledMenuSettingsCandidate == "1" {
				model, apply := personalMenuEditor(ctx, policy, shell)
				if err := runMenuSettingsCandidate(ctx, root, driver, open.focus, model, apply); err != nil {
					log.Printf("[PERSONAL_MENU] candidate: %v; using AppKit editor", err)
				} else {
					done()
					return
				}
			}
			if ctx.Err() != nil {
				done()
				return
			}
			model, apply := personalMenuEditor(ctx, policy, shell)
			mu.Lock()
			open.isAppKit = true
			mu.Unlock()
			appshell.ShowPersonalMenuEditor(model, apply, done)
		}()
		return nil
	}
}

type menuSettingsRequest struct {
	Version int      `json:"v"`
	Type    string   `json:"type"`
	Session string   `json:"session"`
	ID      uint32   `json:"id"`
	Hidden  []string `json:"hidden"`
	Order   []string `json:"order"`
	Reset   bool     `json:"reset"`
}

func decodeMenuSettingsRequest(value any) (menuSettingsRequest, error) {
	var request menuSettingsRequest
	data, err := json.Marshal(value)
	if err != nil {
		return request, err
	}
	if err = customui.ValidateTrustedJSON(data); err != nil {
		return request, err
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err = decoder.Decode(&request); err != nil {
		return request, err
	}
	if request.Version != menuSettingsVersion {
		return request, errors.New("menu settings protocol mismatch")
	}
	return request, nil
}

func (r menuSettingsRequest) layoutFree() bool {
	return r.Hidden == nil && r.Order == nil && !r.Reset
}

func (r menuSettingsRequest) editorEvent(model appshell.PersonalMenuEditor) (appshell.PersonalMenuEditorEvent, bool) {
	switch r.Type {
	case "finder", "editor":
		return appshell.PersonalMenuEditorEvent{Action: r.Type}, r.layoutFree() && (r.Type == "finder" && model.Finder || r.Type == "editor" && model.Editor)
	case "save":
		if !model.CanSave || len(model.Groups) == 0 {
			return appshell.PersonalMenuEditorEvent{}, false
		}
		if r.Reset {
			return appshell.PersonalMenuEditorEvent{Action: "save"}, r.Hidden == nil && r.Order == nil
		}
		if r.Hidden != nil && r.Order != nil {
			return appshell.PersonalMenuEditorEvent{Action: "save", Hidden: r.Hidden, Order: r.Order}, true
		}
	}
	return appshell.PersonalMenuEditorEvent{}, false
}

// Only one valid request may be admitted while its result is unknown, even
// if the page sends another ID. The reader never waits for native work.
type menuSettingsInbox struct {
	mu      sync.Mutex
	id      string
	phase   int
	lastID  uint32
	busy    bool
	input   chan menuSettingsRequest
	invalid chan error
}

func newMenuSettingsInbox(id string) *menuSettingsInbox {
	return &menuSettingsInbox{id: id, input: make(chan menuSettingsRequest, 2), invalid: make(chan error, 1)}
}

func (q *menuSettingsInbox) receive(value any) {
	r, err := decodeMenuSettingsRequest(value)
	q.mu.Lock()
	defer q.mu.Unlock()
	if q.phase < 2 {
		wantType, wantSession := "ready", ""
		if q.phase == 1 {
			wantType, wantSession = "initialized", q.id
		}
		if err == nil && r.Type == wantType && r.Session == wantSession && r.ID == 0 && r.layoutFree() {
			q.phase++
			q.input <- r
		} else {
			if err == nil {
				err = fmt.Errorf("invalid panel %s response", wantType)
			}
			select {
			case q.invalid <- err:
			default:
			}
		}
		return
	}
	if err != nil || r.Session != q.id || r.ID <= q.lastID || q.busy {
		return
	}
	q.busy = true
	q.lastID = r.ID
	q.input <- r
}

func (q *menuSettingsInbox) release() {
	q.mu.Lock()
	q.busy = false
	q.mu.Unlock()
}

func runMenuSettingsCandidate(ctx context.Context, root string, driver *customui.ProcessDriver, focus <-chan struct{}, model appshell.PersonalMenuEditor, apply func(appshell.PersonalMenuEditorEvent) appshell.PersonalMenuEditorResult) (runErr error) {
	if err := verifyFixedBundledEntry(filepath.Join(root, menuSettingsResource)); err != nil {
		return err
	}
	content, err := customui.LoadTrustedContent(customui.TrustedFile{File: menuSettingsResource, SHA256: bundledMenuSettingsDigest}, root)
	if err != nil {
		return err
	}
	id := fmt.Sprintf("product-menu-settings-%d", menuSettingsSessionSequence.Add(1))
	inbox := newMenuSettingsInbox(id)
	session, err := customui.NewSession(id, root, driver, func(event customui.Event) {
		if event.Type != "message" || event.SessionID != id || event.WindowID != menuSettingsWindowID {
			return
		}
		inbox.receive(event.Value)
	})
	if err != nil {
		return err
	}
	defer func() {
		closeCtx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
		defer cancel()
		if err := session.Close(closeCtx); err != nil {
			log.Printf("[PERSONAL_MENU] candidate %s cleanup: %v", id, err)
		}
	}()
	startup, cancelStartup := context.WithTimeout(ctx, 12*time.Second)
	defer cancelStartup()
	window, err := session.Create(startup, customui.WindowSpec{
		ID: menuSettingsWindowID, Title: model.Labels["title"], Trusted: content,
		Bounds:    customui.Bounds{Width: 630, Height: 700},
		Placement: &customui.WindowPlacement{Horizontal: "center", Vertical: "center"},
	})
	if err != nil {
		return err
	}
	if err := window.EnableManagedClose(startup); err != nil {
		return err
	}
	if err := waitMenuSettingsHandshake(startup, window, inbox, "ready", nil); err != nil {
		return err
	}
	if _, err := window.Show(startup); err != nil {
		return err
	}
	model.Labels["empty"] = menuConfigText("empty", "There are no configurable items.")
	model.Labels["loading"] = menuConfigText("loading", "Loading menu configuration…")
	model.Labels["requestFailed"] = menuConfigText("requestFailed", "The request could not be completed. Try again.")
	if err := sendMenuSettingsMessage(startup, window, struct {
		appshell.PersonalMenuEditor
		Version int    `json:"v"`
		Type    string `json:"type"`
		Session string `json:"session"`
		Locale  string `json:"locale"`
	}{model, menuSettingsVersion, "init", id, localization.GetResolvedLocale()}); err != nil {
		return err
	}
	if err := waitMenuSettingsHandshake(startup, window, inbox, "initialized", focus); err != nil {
		return err
	}
	cancelStartup()
	log.Printf("[PERSONAL_MENU] candidate ready session=%s resource=%s sha256=%s", id, filepath.Join(root, menuSettingsResource), bundledMenuSettingsDigest)
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-window.WaitClosed():
			return nil
		case <-driver.HostExit():
			return errors.New("custom UI host exited")
		case <-focus:
			requestCtx, cancel := context.WithTimeout(ctx, 4*time.Second)
			_, err := window.Show(requestCtx)
			cancel()
			if err != nil {
				if window.Status() == customui.StatusClosed {
					return nil
				}
				return err
			}
		case r := <-inbox.input:
			if r.Type == "close" && r.layoutFree() {
				requestCtx, cancel := context.WithTimeout(ctx, 4*time.Second)
				_, err := window.Close(requestCtx)
				cancel()
				return err
			}
			result := appshell.PersonalMenuEditorResult{Message: model.Labels["requestFailed"]}
			if event, ok := r.editorEvent(model); ok {
				result = apply(event)
			}
			inbox.release()
			requestCtx, cancel := context.WithTimeout(ctx, 4*time.Second)
			err = sendMenuSettingsMessage(requestCtx, window, struct {
				appshell.PersonalMenuEditorResult
				Version int    `json:"v"`
				Type    string `json:"type"`
				Session string `json:"session"`
				ID      uint32 `json:"id"`
			}{result, menuSettingsVersion, "result", id, r.ID})
			cancel()
			if err != nil {
				return err
			}
		}
	}
}

func sendMenuSettingsMessage(ctx context.Context, window *customui.Window, value any) error {
	data, err := json.Marshal(value)
	if err != nil {
		return err
	}
	return window.PostMessage(ctx, data)
}

func waitMenuSettingsHandshake(ctx context.Context, window *customui.Window, inbox *menuSettingsInbox, step string, focus <-chan struct{}) error {
	for {
		select {
		case <-ctx.Done():
			return fmt.Errorf("panel %s: %w", step, ctx.Err())
		case <-window.WaitClosed():
			return fmt.Errorf("panel closed before %s", step)
		case err := <-inbox.invalid:
			return err
		case <-inbox.input:
			return nil
		case <-focus:
			// The loading window is already visible. Reordering it does not
			// recreate the page or depend on the initialized reply.
			if _, err := window.Show(ctx); err != nil {
				return fmt.Errorf("focus panel before %s: %w", step, err)
			}
		}
	}
}
