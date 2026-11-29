package promptmanager

import (
	"context"
	"errors"
	"sync/atomic"
	"testing"
	"time"
)

func TestTryFenceAtReplacement(t *testing.T) {
	for _, order := range []string{"revoke-first", "expiry-first", "replace-first", "read-only"} {
		t.Run(order, func(t *testing.T) {
			now := time.Now()
			key := keyFor("synthetic-grant")
			permission := "write"
			if order == "read-only" {
				permission = "read"
			}
			s := &Service{now: func() time.Time { return now }, checkSelection: func() bool { return true }, grants: map[tokenKey]*grant{
				key: {id: "synthetic-id", permission: permission, issued: now, lastBusiness: now},
			}}
			r := &Request{service: s, ctx: context.Background(), key: key, write: order != "read-only"}
			if _, deny := s.authorize(key, r.write); deny.Status != 0 {
				t.Fatal("invalid initial fixture grant")
			}
			var replacements atomic.Int32
			commit := func() error { replacements.Add(1); return nil }
			if order == "replace-first" {
				inside, release := make(chan struct{}), make(chan struct{})
				defer close(release)
				finished := make(chan error, 1)
				go func() {
					finished <- r.TryFence(func() error {
						close(inside)
						<-release
						return commit()
					})
				}()
				wait(t, inside)
				second := make(chan error, 1)
				go func() { second <- r.TryFence(commit) }()
				if err := wait(t, second); !errors.Is(err, ErrBusy) {
					t.Fatalf("concurrent attempt did not yield: %v", err)
				}
				started := make(chan struct{})
				revoked := make(chan int32, 1)
				go func() {
					close(started)
					s.Revoke("synthetic-id")
					revoked <- replacements.Load()
				}()
				wait(t, started)
				select {
				case <-revoked:
					t.Fatal("revoke completed during replacement")
				case <-time.After(25 * time.Millisecond):
				}
				// Hand off the blocked replacement, then verify its outcome and
				// the count observed when revocation completed.
				release <- struct{}{}
				if err := wait(t, finished); err != nil {
					t.Fatalf("claimed replacement failed: %v", err)
				}
				if n := wait(t, revoked); n != 1 {
					t.Fatalf("revoke completed after %d replacements, want 1", n)
				}
			} else if order == "revoke-first" {
				s.Revoke("synthetic-id")
			} else if order == "expiry-first" {
				now = now.Add(idleLifetime)
			}
			before := replacements.Load()
			if err := r.TryFence(commit); !errors.Is(err, ErrUnauthorized) || replacements.Load() != before {
				t.Fatalf("denied attempt reached replacement: err=%v, count=%d", err, replacements.Load())
			}
		})
	}
}
