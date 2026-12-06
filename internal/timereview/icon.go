package timereview

import (
	"context"
	"encoding/base64"
	"errors"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const (
	iconUploadPath = "/app/todo/exe/add"
	iconRetryDelay = 30 * time.Second
	maxIconBytes   = 1 << 20
)

// IconLoader extracts PNG bytes for the foreground app captured in the observation.
type IconLoader func(context.Context, Observation) ([]byte, error)

type iconKey struct {
	backend string
	account int64
	path    string
}

type iconFlight struct {
	cancel context.CancelFunc
	done   chan struct{}
}

// All state is protected by Owner.mu. A present zero deadline is a successful
// ACK. Each backend/account keeps its own process-local cache.
type iconUploads struct {
	inFlight   *iconFlight
	retryAfter map[iconKey]time.Time
}

func (u *iconUploads) stop() {
	if u.inFlight != nil {
		u.inFlight.cancel()
	}
}

func (o *Owner) startIconLocked(app Observation, load IconLoader, onUnauthorized func()) {
	if load == nil || app.Path == "" || o.icons.inFlight != nil {
		return
	}
	session := o.session
	key := iconKey{session.Backend, session.Account, app.Path}
	if retry, ok := o.icons.retryAfter[key]; ok && (retry.IsZero() || time.Now().Before(retry)) {
		return
	}
	ctx, cancel := context.WithTimeout(o.ctx, activityUploadTimeout)
	flight := &iconFlight{cancel: cancel, done: make(chan struct{})}
	o.icons.inFlight = flight
	go func() {
		defer func() {
			cancel()
			o.mu.Lock()
			o.icons.inFlight = nil
			close(flight.done)
			o.mu.Unlock()
		}()
		result := o.uploadIcon(ctx, session, app, load)
		if o.settleIcon(session, key, result) && onUnauthorized != nil {
			onUnauthorized()
		}
	}()
}

func (o *Owner) uploadIcon(ctx context.Context, session *Session, app Observation, load IconLoader) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	png, err := load(ctx, app)
	if err != nil || len(png) == 0 || len(png) > maxIconBytes {
		return errors.New("application icon unavailable")
	}
	title := app.Name
	if strings.HasSuffix(strings.ToLower(title), ".exe") {
		title = title[:len(title)-4]
	}
	if title == "___go_build_timereview" {
		title = "timereview"
	}
	form := url.Values{
		"base64": {base64.StdEncoding.EncodeToString(png)},
		"title":  {title},
		"userId": {strconv.FormatInt(session.Account, 10)},
		"url":    {app.Path},
	}
	return o.backends.postUpload(ctx, o.client, session.Backend, session.Token, "", iconUploadPath, form.Encode())
}

func (o *Owner) settleIcon(session *Session, key iconKey, result error) bool {
	o.mu.Lock()
	defer o.mu.Unlock()
	// Connect creates a distinct session even when backend, account and token
	// repeat. An expired generation cannot cache an ACK, retry, or invalidate.
	if o.session != session || o.ctx.Err() != nil || o.fault != "" {
		return false
	}
	if errors.Is(result, ErrUnauthorized) {
		o.disconnectLocked()
		return true
	}
	var retry time.Time
	if result != nil {
		retry = time.Now().Add(iconRetryDelay)
	}
	if o.icons.retryAfter == nil {
		o.icons.retryAfter = make(map[iconKey]time.Time)
	}
	o.icons.retryAfter[key] = retry
	return false
}
