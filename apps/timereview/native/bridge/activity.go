//go:build (darwin && cgo) || ((darwin || linux) && timereview_fixture)

package main

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"opendesk/apps/timereview/native/session"
	"opendesk/internal/timereview"
)

// All observations and session replacements pass this lock. The network worker
// captures one login generation and never holds mu during HTTP.
type activity struct {
	ctx        context.Context
	owner      *timereview.Owner
	source     *sampleSource
	ignore     []string
	mu         sync.Mutex
	current    *connection
	paused     bool
	nextReport time.Time
	faulted    atomic.Bool
	workers    sync.WaitGroup
	invalidate func(uint64) error
}

type connection struct {
	done       chan struct{}
	generation uint64
	wake       chan struct{}
	stop       context.CancelFunc
}

func newActivity(ctx context.Context, root string, source *sampleSource) (*activity, error) {
	var ignore struct{ Apps []string }
	data, err := os.ReadFile(filepath.Join(root, "ignore.json"))
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	if strings.TrimSpace(string(data)) != "" && json.Unmarshal(data, &ignore) != nil {
		return nil, errors.New("invalid ignore.json")
	}
	return &activity{ctx: ctx, source: source, ignore: ignore.Apps}, nil
}

func (a *activity) replace(cred *session.Credential) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	if prior := a.current; prior != nil {
		a.current = nil
		prior.stop()
		a.owner.Disconnect()
		<-prior.done // No old worker can enter Flush with the replacement session.
	}
	if cred == nil {
		return nil
	}
	ctx, stop := context.WithCancel(a.ctx)
	if err := a.owner.Connect(timereview.Session{Backend: cred.Backend, Account: cred.Account, Index: cred.Index, Token: cred.Token}); err != nil {
		stop()
		return err
	}
	c := &connection{done: make(chan struct{}), generation: cred.Generation, wake: make(chan struct{}, 1), stop: stop}
	a.current = c
	a.nextReport = a.source.firstReport()
	a.workers.Add(1)
	go a.send(ctx, c)
	c.notify()
	return nil
}

func (c *connection) notify() {
	select {
	case c.wake <- struct{}{}:
	default:
	}
}

func (a *activity) send(ctx context.Context, c *connection) {
	defer a.workers.Done()
	rejected := a.drain(ctx, c)
	close(c.done)
	// Invalidate may synchronously reenter replace. No request or core lock
	// is live here. The generation check belongs to the session owner.
	if rejected {
		_ = a.invalidate(c.generation)
	}
}

func (a *activity) drain(ctx context.Context, c *connection) bool {
	retry := time.NewTicker(30 * time.Second)
	defer retry.Stop()
	for {
		select {
		case <-ctx.Done():
			return false
		case <-retry.C:
		case <-c.wake:
		}
		if ctx.Err() != nil {
			return false
		}
		err := a.owner.Flush()
		if errors.Is(err, timereview.ErrQueueUnavailable) {
			a.faulted.Store(true)
			return false
		}
		if errors.Is(err, timereview.ErrUnauthorized) && ctx.Err() == nil {
			return true
		}
	}
}

func (a *activity) pause(value bool) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.current == nil {
		return errors.New("sign in before changing tracking")
	}
	a.paused = value
	a.owner.SetPaused(value)
	return nil
}

func (a *activity) status() (timereview.Status, uint64, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	var gen uint64
	if a.current != nil {
		gen = a.current.generation
	}
	status, err := a.owner.Status()
	if status.Fault != "" {
		a.faulted.Store(true)
	}
	return status, gen, err
}

func (a *activity) tick() error {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.current == nil {
		return nil
	}
	ready, err := a.source.advance()
	if err != nil || !ready {
		return err
	}
	now := a.source.now()
	if a.nextReport.IsZero() {
		a.nextReport = now.Add(time.Minute)
	}
	due := !now.Before(a.nextReport)
	if due {
		// Preserve the reporting cadence across delayed ticks. Only one report
		// opportunity is consumed after waking from sleep.
		a.nextReport = a.nextReport.Add((now.Sub(a.nextReport)/time.Minute + 1) * time.Minute)
	}
	if !a.paused && !a.faulted.Load() {
		generation := a.current.generation
		a.owner.ObserveWithIcon(a.source.observe(), a.source.iconLoader(), func() {
			_ = a.invalidate(generation)
		})
		if due {
			idle, trusted := a.source.reportIdle()
			key, err := a.owner.Report(idle, trusted)
			if errors.Is(err, timereview.ErrQueueUnavailable) {
				a.faulted.Store(true)
			} else if err != nil && a.ctx.Err() == nil {
				return err
			}
			if key != "" {
				a.current.notify()
			}
		}
	}
	return a.source.complete()
}
