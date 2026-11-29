package promptmanager

// TryFence is the nonblocking form of Fence for a synchronous replacement
// running on an event loop. ErrBusy means no work ran and the caller may
// schedule another attempt. Every attempt checks the current grant.
func (r *Request) TryFence(fn func() error) error {
	if !r.write {
		return ErrUnauthorized
	}
	return r.TryGuard(fn)
}
