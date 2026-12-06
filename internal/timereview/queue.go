package timereview

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"

	"opendesk/internal/processlock"

	_ "modernc.org/sqlite"
)

const queueFile = "timereview-queue.sqlite"

type queue struct {
	db    *sql.DB
	lease *processlock.Lease
}

type event struct {
	sequence int64
	key      string
	form     string
}

func openQueue(ctx context.Context, root string) (_ *queue, openErr error) {
	canonical, err := filepath.EvalSymlinks(root)
	if err != nil || !filepath.IsAbs(root) || canonical != root {
		return nil, errors.New("TimeReview queue requires a canonical absolute state directory")
	}
	info, err := os.Stat(root)
	if err != nil || !info.IsDir() || info.Mode().Perm()&0o077 != 0 {
		return nil, errors.New("TimeReview queue requires a private state directory")
	}
	path := filepath.Join(root, queueFile)
	lockPath := path + ".lock"
	for _, name := range []string{lockPath, path, path + "-journal", path + "-wal", path + "-shm"} {
		if info, err := os.Lstat(name); !errors.Is(err, os.ErrNotExist) {
			if err != nil || !info.Mode().IsRegular() || info.Mode().Perm()&0o077 != 0 {
				return nil, errors.New("TimeReview queue files must be private regular files")
			}
		}
	}
	lease, primary, err := processlock.TryAcquire(lockPath)
	if err != nil || !primary {
		return nil, fmt.Errorf("TimeReview queue owner is unavailable: %w", errors.Join(ErrQueueUnavailable, err))
	}
	q := &queue{lease: lease}
	defer func() {
		if openErr != nil {
			openErr = errors.Join(openErr, q.close())
		}
	}()
	file, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, err
	}
	if err := file.Close(); err != nil {
		return nil, err
	}
	dsn := (&url.URL{Scheme: "file", Path: filepath.ToSlash(path), RawQuery: "_pragma=synchronous(FULL)&_pragma=journal_mode(DELETE)"}).String()
	q.db, err = sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	q.db.SetMaxOpenConns(1)
	var syncMode int
	var journalMode string
	if err := q.db.QueryRowContext(ctx, "PRAGMA synchronous").Scan(&syncMode); err != nil {
		return nil, err
	}
	if err := q.db.QueryRowContext(ctx, "PRAGMA journal_mode").Scan(&journalMode); err != nil {
		return nil, err
	}
	if syncMode != 2 || journalMode != "delete" {
		return nil, errors.New("TimeReview queue requires SQLite FULL synchronous and DELETE journal")
	}
	_, err = q.db.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS activity_queue (
  sequence INTEGER PRIMARY KEY,
  backend TEXT NOT NULL,
  account INTEGER NOT NULL,
  app_id TEXT NOT NULL,
  occurred_unix_ms INTEGER NOT NULL,
  event_key TEXT NOT NULL UNIQUE,
  form TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS activity_queue_partition ON activity_queue(backend, account, sequence);`)
	if err != nil {
		return nil, err
	}
	return q, nil
}

func (q *queue) head(ctx context.Context, session Session) (event, error) {
	var next event
	err := q.db.QueryRowContext(ctx, `SELECT sequence, event_key, form FROM activity_queue
WHERE backend = ? AND account = ? ORDER BY sequence LIMIT 1`, session.Backend, session.Account).Scan(&next.sequence, &next.key, &next.form)
	return next, err
}

func (q *queue) close() error {
	var err error
	if q.db != nil {
		err = q.db.Close()
	}
	return errors.Join(err, q.lease.Close())
}
