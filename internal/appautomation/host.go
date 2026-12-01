package appautomation

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"os"
	"regexp"
	"sync"
	"sync/atomic"
	"time"
)

const (
	maxConnections = 32
	maxInvocations = 16
)

// Dispatcher transfers an operation to the JavaScript owner and waits for its
// returned value or Promise settlement. It must honor context cancellation.
type Dispatcher func(context.Context, *Invocation) (json.RawMessage, error)

type Invocation struct {
	Operation     string
	Input         json.RawMessage
	Identity      Identity
	Grant         Grant
	ctx           context.Context
	authority     authority
	credential    credential
	scopes        []Scope
	librarySource string
	entered       atomic.Bool
	fenced        atomic.Bool
}

// Fence checks the current operation grant and runs a short, synchronous callback.
func (i *Invocation) Fence(run func() error) error {
	if !i.fenced.CompareAndSwap(false, true) {
		return failure("NESTED_FENCE", "an operation cannot enter its own fence recursively")
	}
	defer i.fenced.Store(false)
	return i.authority.withFence(i.ctx, func() error {
		if err := confirmLibrary(i.librarySource, i.Identity.LibraryPath); err != nil {
			return err
		}
		if _, err := i.authority.check(i.credential, i.scopes); err != nil {
			return err
		}
		if err := i.ctx.Err(); err != nil {
			return err
		}
		return run()
	})
}

// Commit holds the same authority lock used by grant changes. The callback is
// synchronous and includes only the final CAS/replacement. Once entered it may
// finish even if the caller disconnects or the request deadline expires.
func (i *Invocation) Commit(replace func() error) error {
	if !hasScope(i.scopes, ScopeConfigWrite) {
		return failure("PERMISSION_DENIED", "operation is not registered for configuration writes")
	}
	return i.Fence(func() error {
		if !i.entered.CompareAndSwap(false, true) {
			return failure("COMMIT_ALREADY_ENTERED", "operation already entered its commit fence")
		}
		return replace()
	})
}

type Host struct {
	instance      Instance
	contracts     map[string]contract
	dispatch      Dispatcher
	paths         paths
	authority     authority
	listener      *net.UnixListener
	ctx           context.Context
	cancel        context.CancelFunc
	stopWatch     func() bool
	closeOnce     sync.Once
	slots         chan struct{}
	calls         chan struct{}
	librarySource string
	wg            sync.WaitGroup
}

// Start publishes a private endpoint for the primary app after its library has
// recovered and its full operation contract has been registered.
func Start(ctx context.Context, libraryPath string, ops []Operation, dispatch Dispatcher) (*Host, error) {
	if !Supported() {
		return nil, failure("UNAVAILABLE", "Script App automation requires macOS")
	}
	if dispatch == nil {
		return nil, failure("INVALID_ARGUMENT", "missing operation dispatcher")
	}
	contracts, err := compileOperations(ops)
	if err != nil {
		return nil, err
	}
	id, err := actualIdentity(ctx, libraryPath)
	if err != nil {
		return nil, err
	}
	p, err := homePaths()
	if err != nil {
		return nil, err
	}
	for _, dir := range []string{p.runtime, p.grants} {
		if err := privateDir(dir, true); err != nil {
			return nil, err
		}
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	instance := Instance{Ref: id.Generation, Identity: id, Operations: ops}
	if _, err := encodeFrame(response{Protocol: protocolVersion, Instance: &instance}); err != nil {
		return nil, err
	}
	socket := p.socket(instance.Ref)
	listener, err := net.ListenUnix("unix", &net.UnixAddr{Name: socket, Net: "unix"})
	if err != nil {
		return nil, err
	}
	if err := os.Chmod(socket, 0600); err != nil {
		listener.Close()
		return nil, err
	}
	hostCtx, cancel := context.WithCancel(context.WithoutCancel(ctx))
	h := &Host{
		instance: instance, contracts: contracts, dispatch: dispatch, paths: p,
		authority: newAuthority(p.grants, id), listener: listener, ctx: hostCtx, cancel: cancel,
		slots: make(chan struct{}, maxConnections), calls: make(chan struct{}, maxInvocations),
		librarySource: libraryPath,
	}
	if err := atomicPrivateJSON(p.record(instance.Ref), id); err != nil {
		h.Close()
		return nil, err
	}
	h.wg.Add(1)
	go h.accept()
	// Keep close ordering independent from the parent context's cancellation.
	stopWatch := context.AfterFunc(ctx, h.Close)
	h.stopWatch = stopWatch
	return h, nil
}

func (h *Host) Instance() Instance { return h.instance }

// Close stops acceptance, withdraws discovery, then cancels in-flight work.
// It is safe to call from the JavaScript owner without waiting on dispatch.
func (h *Host) Close() {
	if h == nil {
		return
	}
	h.closeOnce.Do(func() {
		_ = h.listener.Close()
		_ = os.Remove(h.paths.record(h.instance.Ref))
		h.cancel()
	})
}

func (h *Host) Wait() {
	if h == nil {
		return
	}
	if h.stopWatch != nil {
		h.stopWatch()
	}
	h.wg.Wait()
}

func (h *Host) accept() {
	defer h.wg.Done()
	for {
		conn, err := h.listener.AcceptUnix()
		if err != nil {
			return
		}
		select {
		case h.slots <- struct{}{}:
			h.wg.Add(1)
			go func() {
				defer h.wg.Done()
				defer func() { <-h.slots }()
				defer conn.Close()
				h.handle(conn)
			}()
		default:
			_ = conn.SetWriteDeadline(time.Now().Add(10 * time.Millisecond))
			h.replyError(conn, failure("BUSY", "automation host has reached its connection limit"))
			conn.Close()
		}
	}
}

func (h *Host) handle(conn *net.UnixConn) {
	if !localPeer(conn, 0) {
		return
	}
	ctx, cancel := context.WithTimeout(h.ctx, requestTimeout)
	defer cancel()
	deadline, _ := ctx.Deadline()
	stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
	defer stop()
	_ = conn.SetReadDeadline(time.Now().Add(time.Second))
	_ = conn.SetWriteDeadline(deadline)
	var req request
	if err := readFrame(conn, &req); err != nil {
		h.replyError(conn, failure("INVALID_REQUEST", "invalid automation frame"))
		return
	}
	if req.Protocol != protocolVersion || req.Target != h.instance.Identity {
		h.replyError(conn, failure("TARGET_MISMATCH", "request does not match the resident instance and protocol"))
		return
	}
	if err := confirmLibrary(h.librarySource, h.instance.LibraryPath); err != nil {
		h.replyError(conn, err)
		return
	}
	_ = conn.SetReadDeadline(deadline)
	// One frame per connection. Any subsequent input or peer hangup cancels
	// pending work and prevents entering a commit fence that has not started.
	disconnected := make(chan struct{})
	defer func() { _ = conn.Close(); <-disconnected }()
	go func() {
		defer close(disconnected)
		var extra [1]byte
		_, _ = conn.Read(extra[:])
		cancel()
	}()
	if req.Control != nil {
		if req.ExpectedPackagePath != "" || req.Operation != "" || req.Credential != nil || len(req.Input) != 0 || req.Version != 0 {
			h.replyError(conn, failure("INVALID_REQUEST", "control messages cannot include an operation"))
			return
		}
		h.handleControl(ctx, conn, *req.Control)
		return
	}
	if req.ExpectedPackagePath == "" && req.Operation == "" && req.Credential == nil && len(req.Input) == 0 && req.Version == 0 {
		_ = writeFrame(conn, response{Protocol: protocolVersion, Instance: &h.instance})
		return
	}
	op, exists := h.contracts[req.Operation]
	if !exists || req.Version != op.Version {
		h.replyError(conn, failure("UNKNOWN_OPERATION", "operation and version are not registered"))
		return
	}
	if req.ExpectedPackagePath != "" || hasScope(op.Scopes, ScopeConfigWrite) {
		if err := ConfirmPackagePath(h.instance, req.ExpectedPackagePath); err != nil {
			h.replyError(conn, err)
			return
		}
	}
	if req.Credential == nil {
		h.replyError(conn, failure("PERMISSION_DENIED", "a current credential is required"))
		return
	}
	select {
	case h.calls <- struct{}{}:
		defer func() { <-h.calls }()
	default:
		h.replyError(conn, failure("BUSY", "automation host has reached its operation limit"))
		return
	}
	var grant Grant
	err := h.authority.withFence(ctx, func() error {
		var err error
		grant, err = h.authority.check(*req.Credential, op.Scopes)
		return err
	})
	if err != nil {
		h.replyError(conn, err)
		return
	}
	if ValidateOperationJSON(req.Input) != nil || !validJSON(op.input, req.Input) {
		h.replyError(conn, failure("INVALID_ARGUMENT", "operation input does not match its JSON schema"))
		return
	}
	call := &Invocation{
		Operation: op.Name, Input: req.Input, Identity: h.instance.Identity, Grant: grant,
		ctx: ctx, authority: h.authority, credential: *req.Credential, scopes: op.Scopes,
		librarySource: h.librarySource,
	}
	result, err := h.dispatch(ctx, call)
	reply := response{Protocol: protocolVersion, Result: result}
	if err != nil {
		reply.Result = nil
		reply.Error = publicError(err)
	} else if ValidateOperationJSON(result) != nil || !validJSON(op.output, result) {
		reply.Result = nil
		reply.Error = failure("INVALID_OUTPUT", "operation result does not match its JSON schema")
	}
	frame, err := encodeFrame(reply)
	if err != nil {
		h.replyError(conn, failure("INVALID_OUTPUT", "could not encode operation result"))
		return
	}
	err = h.authority.withFence(ctx, func() error {
		if err := confirmLibrary(h.librarySource, h.instance.LibraryPath); err != nil {
			return err
		}
		if _, err := h.authority.check(*req.Credential, op.Scopes); err != nil {
			return err
		}
		// Hold the disclosure fence only for a bounded local write. Validation,
		// dispatch, Promise settlement and result framing all precede this point.
		writeDeadline := time.Now().Add(250 * time.Millisecond)
		if deadline.Before(writeDeadline) {
			writeDeadline = deadline
		}
		_ = conn.SetWriteDeadline(writeDeadline)
		_ = writeFully(conn, frame)
		return nil
	})
	if err != nil {
		h.replyError(conn, err)
	}
}

func (h *Host) handleControl(ctx context.Context, conn *net.UnixConn, command control) {
	if !namePattern.MatchString(command.ClientID) {
		h.replyError(conn, failure("INVALID_ARGUMENT", "invalid client ID"))
		return
	}
	if err := ConfirmPackagePath(h.instance, command.ExpectedPackagePath); err != nil {
		h.replyError(conn, err)
		return
	}
	reply := response{Protocol: protocolVersion}
	err := h.authority.withFence(ctx, func() error {
		if err := confirmLibrary(h.librarySource, h.instance.LibraryPath); err != nil {
			return err
		}
		switch command.Action {
		case "grant":
			grant, err := h.authority.issue(command.ClientID, command.CredentialFile, command.Scopes)
			reply.Grant = &grant
			return err
		case "revoke":
			if command.CredentialFile != "" || len(command.Scopes) != 0 {
				return failure("INVALID_ARGUMENT", "revoke accepts only a client ID and target")
			}
			return h.authority.revoke(command.ClientID)
		default:
			return failure("INVALID_REQUEST", "unknown grant action")
		}
	})
	if err != nil {
		h.replyError(conn, err)
		return
	}
	_ = writeFrame(conn, reply)
}

func (h *Host) replyError(conn *net.UnixConn, err error) {
	_ = writeFrame(conn, response{Protocol: protocolVersion, Error: publicError(err)})
}

var errorCodePattern = regexp.MustCompile(`^[A-Z][A-Z0-9_]{0,63}$`)

func publicError(err error) *Error {
	var wire *Error
	switch {
	case errors.As(err, &wire) && errorCodePattern.MatchString(wire.Code):
		return wire
	case errors.Is(err, context.DeadlineExceeded):
		return failure("TIMEOUT", "automation request timed out")
	case errors.Is(err, context.Canceled):
		return failure("CANCELED", "automation request was canceled")
	default:
		return failure("OPERATION_FAILED", "automation operation failed")
	}
}
