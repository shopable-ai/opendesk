// Package timereview owns the application-level activity pipeline.
package timereview

import (
	"context"
	"crypto/rand"
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"
)

var (
	ErrQueueUnavailable = errors.New("TimeReview durable queue unavailable")
	// ErrSessionChanged means the attempt has no current session. A stale 401
	// is returned as this error so callers cannot invalidate the new session.
	ErrSessionChanged = errors.New("TimeReview session changed")
)

// Session identifies an authorized account at one backend. A new call to
// Connect starts a new instance even when all fields, including the credential, match.
type Session struct {
	Backend string
	Account int64
	Index   int
	Token   string
}

type Options struct {
	StateDir string
	Clock    func() time.Time
	Ignore   []string
	// ProductBackend is the HTTPS activity base from trusted host configuration.
	// It can include a path prefix. A configured owner connects only to this
	// base. An empty value enables isolated literal loopback connections.
	ProductBackend string
}

type Status struct {
	Connected bool   `json:"connected"`
	Paused    bool   `json:"paused"`
	Pending   int    `json:"pending"`
	Fault     string `json:"fault,omitempty"`
}

// Owner serializes sampling and durable state changes. The separate send lock
// allows a new session to commit while an old request is waiting for a reply.
type Owner struct {
	ctx      context.Context
	cancel   context.CancelFunc
	clock    func() time.Time
	ignore   []string
	queue    *queue
	client   *http.Client
	backends backendPolicy

	mu       sync.Mutex
	drainMu  sync.Mutex
	close    sync.Once
	closeErr error
	session  *Session
	stopSend context.CancelFunc
	sampler  sampler
	paused   bool
	fault    string
	icons    iconUploads
}

func Open(ctx context.Context, options Options) (*Owner, error) {
	if options.Clock == nil {
		return nil, errors.New("TimeReview sampling clock is required")
	}
	var backends backendPolicy
	if options.ProductBackend != "" {
		base, err := canonicalBackend(options.ProductBackend, true)
		if err != nil {
			return nil, errors.New("invalid TimeReview product HTTPS backend")
		}
		backends.product = base
	}
	q, err := openQueue(ctx, options.StateDir)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithCancel(ctx)
	return &Owner{
		ctx: ctx, cancel: cancel, clock: options.Clock, ignore: append([]string(nil), options.Ignore...),
		queue: q, client: newTransport(), backends: backends,
	}, nil
}

func (o *Owner) Connect(login Session) error {
	backend, err := o.backends.validate(login.Backend)
	if err != nil {
		return err
	}
	if login.Account <= 0 || login.Index < 0 || login.Index > 999 || login.Token == "" ||
		strings.ContainsFunc(login.Token, func(r rune) bool { return r <= 32 || r >= 127 }) {
		return errors.New("invalid TimeReview session")
	}
	login.Backend = backend
	o.mu.Lock()
	defer o.mu.Unlock()
	if err := o.ctx.Err(); err != nil {
		return err
	}
	if o.session != nil && (o.session.Backend != login.Backend || o.session.Account != login.Account) {
		if o.stopSend != nil {
			o.stopSend()
		}
		o.icons.stop()
	}
	o.session = &login
	o.sampler = sampler{}
	return nil
}

// Disconnect invalidates the current session before canceling its request.
// It returns after sampling and queue settlement are fenced. Rows and the
// process-local pause preference are retained. Close additionally joins work.
func (o *Owner) Disconnect() {
	o.mu.Lock()
	defer o.mu.Unlock()
	o.disconnectLocked()
}

func (o *Owner) disconnectLocked() {
	o.session = nil
	o.sampler = sampler{}
	o.icons.stop()
	if o.stopSend != nil {
		o.stopSend()
	}
}

func (o *Owner) SetPaused(paused bool) {
	o.mu.Lock()
	defer o.mu.Unlock()
	if paused != o.paused {
		o.sampler.clear()
		o.paused = paused
	}
}

func (o *Owner) Observe(observation Observation) {
	o.ObserveWithIcon(observation, nil, nil)
}

// ObserveWithIcon lets an eligible foreground observation start a best-effort
// icon upload. onUnauthorized runs outside the owner lock and must be scoped
// to the caller's generation of the observed session.
func (o *Owner) ObserveWithIcon(observation Observation, load IconLoader, onUnauthorized func()) {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.ctx.Err() == nil && o.session != nil && !o.paused && o.fault == "" {
		o.sampler.observe(o.clock(), observation, o.ignore)
		o.startIconLocked(o.sampler.active, load, onUnauthorized)
	}
}

// Report consumes one report opportunity. It returns a key only after a
// successful durable commit. Flush is the only way to send a committed row.
func (o *Owner) Report(idle time.Duration, trusted bool) (string, error) {
	o.mu.Lock()
	defer o.mu.Unlock()
	if err := o.operable(); err != nil {
		return "", err
	}
	if o.session == nil || o.paused {
		return "", nil
	}
	now := o.clock()
	active, ok := o.sampler.report(now, idle, trusted)
	if !ok {
		return "", nil
	}
	key := rand.Text()
	_, err := o.queue.db.ExecContext(o.ctx, `INSERT INTO activity_queue
(backend, account, app_id, occurred_unix_ms, event_key, form) VALUES (?, ?, ?, ?, ?, ?)`,
		o.session.Backend, o.session.Account, active.AppID, now.UnixMilli(), key, activityForm(active, *o.session, now))
	if err != nil {
		return "", o.stopQueue("enqueue_failed", err)
	}
	return key, nil
}

// Flush drains the current partition in FIFO order. A failed request or
// checkpoint leaves the head for a subsequent attempt and blocks its suffix.
func (o *Owner) Flush() error {
	o.drainMu.Lock()
	defer o.drainMu.Unlock()
	o.mu.Lock()
	session := o.session
	o.mu.Unlock()
	for {
		next, requestContext, err := o.next(session)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		result := o.backends.upload(requestContext, o.client, session.Backend, session.Token, next.key, next.form)
		if err := o.settle(session, next, result); err != nil {
			return err
		}
	}
}

func (o *Owner) next(session *Session) (event, context.Context, error) {
	o.mu.Lock()
	defer o.mu.Unlock()
	if err := o.operable(); err != nil {
		return event{}, nil, err
	}
	if session == nil || session != o.session {
		return event{}, nil, ErrSessionChanged
	}
	next, err := o.queue.head(o.ctx, *session)
	if err != nil {
		if !errors.Is(err, sql.ErrNoRows) {
			err = o.stopQueue("queue_read_failed", err)
		}
		return event{}, nil, err
	}
	requestContext, cancel := context.WithCancel(o.ctx)
	o.stopSend = cancel
	return next, requestContext, nil
}

func (o *Owner) settle(session *Session, next event, result error) error {
	o.mu.Lock()
	defer o.mu.Unlock()
	o.stopSend()
	o.stopSend = nil
	if o.session != session {
		return ErrSessionChanged
	}
	if errors.Is(result, ErrUnauthorized) {
		o.disconnectLocked()
	}
	if result != nil {
		return result
	}
	if err := o.operable(); err != nil {
		return err
	}
	// Checkpoint precisely the frozen row sent by the still-current session.
	deleted, err := o.queue.db.ExecContext(o.ctx, "DELETE FROM activity_queue WHERE sequence = ? AND event_key = ?", next.sequence, next.key)
	if err == nil {
		var rows int64
		rows, err = deleted.RowsAffected()
		if err == nil && rows != 1 {
			err = errors.New("acknowledged row missing from durable queue")
		}
	}
	if err != nil {
		return o.stopQueue("ack_checkpoint_failed", err)
	}
	return nil
}

func (o *Owner) Status() (Status, error) {
	o.mu.Lock()
	defer o.mu.Unlock()
	status := Status{Connected: o.session != nil, Paused: o.paused, Fault: o.fault}
	if err := o.ctx.Err(); err != nil {
		return status, err
	}
	if o.session != nil {
		err := o.queue.db.QueryRowContext(o.ctx, "SELECT count(*) FROM activity_queue WHERE backend = ? AND account = ?",
			o.session.Backend, o.session.Account).Scan(&status.Pending)
		if err != nil {
			err = o.stopQueue("queue_read_failed", err)
			status.Fault = o.fault
			return status, err
		}
	}
	return status, nil
}

func (o *Owner) operable() error {
	if err := o.ctx.Err(); err != nil {
		return err
	}
	if o.fault != "" {
		return ErrQueueUnavailable
	}
	return nil
}

func (o *Owner) stopQueue(fault string, err error) error {
	if o.fault == "" {
		o.fault = fault
		o.sampler.clear()
		o.icons.stop()
		if o.stopSend != nil {
			o.stopSend()
		}
	}
	return fmt.Errorf("%s: %w", o.fault, errors.Join(ErrQueueUnavailable, err))
}

// Close cancels and joins upload work before releasing SQLite and the
// process lease. Concurrent and repeated callers observe the same result.
func (o *Owner) Close() error {
	o.close.Do(func() {
		o.cancel()
		o.mu.Lock()
		icon := o.icons.inFlight
		o.mu.Unlock()
		if icon != nil {
			<-icon.done
		}
		o.drainMu.Lock()
		defer o.drainMu.Unlock()
		o.mu.Lock()
		defer o.mu.Unlock()
		o.disconnectLocked()
		o.client.CloseIdleConnections()
		o.closeErr = o.queue.close()
	})
	return o.closeErr
}
