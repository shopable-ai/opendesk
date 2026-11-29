package promptmanager

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"
)

// These regressions exercise the native authorization coordinator directly.
// No editor listener, app, UI host, or business library is started.
func TestLibrarySelectionAtApprovalAndRedemption(t *testing.T) {
	for _, phase := range []string{"approval", "redemption", "business"} {
		t.Run(phase, func(t *testing.T) {
			var valid atomic.Bool
			valid.Store(true)
			s := &Service{now: time.Now, checkSelection: valid.Load, grants: make(map[tokenKey]*grant)}
			id, err := s.OpenTrackedRound()
			if err != nil {
				t.Fatal(err)
			}
			apply := s.apply()
			code, challenge := apply.Body["code"].(string), apply.Body["challenge"].(string)
			if phase == "approval" {
				valid.Store(false) // The native chooser was shown for the previous generation.
			}
			err = s.ApproveRound(context.Background(), id, code, "write", "")
			if phase == "approval" {
				if !errors.Is(err, ErrUnauthorized) || s.State().RoundOpen {
					t.Fatal("native approval did not retire the invalid round")
				}
			} else if err != nil {
				t.Fatal(err)
			}
			if phase == "redemption" {
				valid.Store(false) // Approval won, but the generation changed before redemption.
			}
			reply := s.redeem(challenge, 0)
			if phase == "business" {
				token, _ := reply.Body["grant"].(string)
				if !validToken(token) {
					t.Fatal("valid selection did not redeem")
				}
				r := &Request{service: s, ctx: context.Background(), key: keyFor(token), write: true}
				valid.Store(false)
				callback := func() error { t.Error("business guard ran with an invalid selection"); return nil }
				if !errors.Is(r.TryGuard(callback), ErrUnauthorized) || !errors.Is(r.TryFence(callback), ErrUnauthorized) {
					t.Fatal("invalid selection did not deny business work")
				}
				s.dispatch = func(context.Context, *Request) Result {
					t.Error("invalid selection reached library dispatch")
					return success(nil)
				}
				w := httptest.NewRecorder()
				s.serveBusiness(w, httptest.NewRequest(http.MethodPost, "/api/snapshot", nil), "snapshot", read, r.key, []byte("{}"))
				if w.Code != http.StatusUnauthorized {
					t.Fatal("business request did not fail closed")
				}
			} else if reply.Status != http.StatusForbidden || reply.Body["code"] != "PAIRING_INVALID" || len(reply.Body) != 2 {
				t.Fatal("stale pairing returned something other than a terminal denial")
			}
			valid.Store(true)
			if state := s.State(); state.RoundOpen || len(state.Grants) != 0 {
				t.Fatal("invalidated selection left a round or grant")
			}
			if _, err := s.OpenTrackedRound(); !errors.Is(err, ErrUnauthorized) {
				t.Fatal("listener reopened a round after its original selection was invalidated")
			}
		})
	}
}

func TestLibrarySelectionRetiresOnlyExactRound(t *testing.T) {
	var selected atomic.Bool
	selected.Store(true)
	s := &Service{now: time.Now, checkSelection: selected.Load, grants: make(map[tokenKey]*grant)}
	old, err := s.OpenTrackedRound()
	if err != nil {
		t.Fatal(err)
	}
	apply := s.apply()
	code, challenge := apply.Body["code"].(string), apply.Body["challenge"].(string)
	newer, err := s.OpenTrackedRound()
	if err != nil {
		t.Fatal(err)
	}
	newChallenge := s.apply().Body["challenge"].(string)
	selected.Store(false)
	ctx := context.Background()
	if s.ApproveRound(ctx, old, code, "read", "") == nil || s.CancelRound(ctx, old) || s.redeem(challenge, 0).Status != http.StatusForbidden {
		t.Fatal("superseded round was still actionable")
	}
	if s.State().RoundID != newer {
		t.Fatal("an older operation cancelled the newer round")
	}
	if reply := s.redeem(newChallenge, 0); reply.Status != http.StatusForbidden || s.State().RoundOpen {
		t.Fatal("the current challenge did not retire its own invalid round")
	}
}

func TestLibrarySelectionControlWaitIsBounded(t *testing.T) {
	s := &Service{now: time.Now, checkSelection: func() bool { return true }, grants: make(map[tokenKey]*grant)}
	id, err := s.OpenTrackedRound()
	if err != nil {
		t.Fatal(err)
	}
	code := s.apply().Body["code"].(string)
	s.mu.Lock()
	passed := func() bool {
		defer s.mu.Unlock()
		returnValue := make(chan bool, 1)
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), 25*time.Millisecond)
			defer cancel()
			denied := errors.Is(s.ApproveRound(ctx, id, code, "write", ""), ErrUnauthorized)
			returnValue <- denied && ctx.Err() != nil && !s.CancelRound(ctx, id)
		}()
		return wait(t, returnValue)
	}()
	if !passed || s.State().RoundID != id || s.round.approved != nil {
		t.Fatal("timed-out native operation changed the round")
	}
}

func TestLibrarySelectionBindsDirectoryObject(t *testing.T) {
	base, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(base, "selected")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	check := BindDirectory(dir)
	if check == nil || !check() {
		t.Fatal("failed to bind existing directory")
	}
	if err := os.Rename(dir, filepath.Join(base, "original")); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if check() {
		t.Fatal("replacement directory passed the original binding")
	}
}
