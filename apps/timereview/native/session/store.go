package session

import "errors"

var ErrNotFound = errors.New("TimeReview credential not found")
var ErrUnavailable = errors.New("TimeReview credential store unavailable")

// Store holds an opaque, authenticated account record, including its token.
// Missing items return ErrNotFound. Delete is idempotent.
type Store interface {
	Load(key string) ([]byte, error)
	Save(key string, value []byte) error
	Delete(key string) error
}
