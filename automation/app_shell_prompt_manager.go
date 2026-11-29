package automation

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"os/exec"
	"sync/atomic"
	"time"

	"github.com/dop251/goja"
	"opendesk/internal/promptmanager"
	"opendesk/pkg/localization"
)

// The service is tied to the signed Prompt Shortcuts execution and its current
// shortcut session. An HTTP goroutine may schedule work, but never uses Goja.
// Only the event loop can create a service or invoke its native controls.
type productPromptManager struct {
	service      atomic.Pointer[promptManagerInstance]
	epoch        atomic.Uint64
	libraryPath  string
	checkLibrary func() bool
	hostReady    func() bool
}

func (p *productPromptManager) nativeReady() bool { return p.hostReady != nil && p.hostReady() }

// The display label identifies this dispatch instance for the user. It is
// generated independently of the library path, pairing data and credentials.
type promptManagerInstance struct {
	*promptmanager.Service
	libraryLabel string
	libraryPath  string // native only; the address and label never expose it
}

type promptManagerNativeState struct {
	promptmanager.State
	Address      string `json:"address,omitempty"`
	LibraryLabel string `json:"libraryLabel,omitempty"`
	Busy         bool   `json:"busy,omitempty"`
}

func (p *productPromptManager) close() {
	p.epoch.Add(1)
	if old := p.service.Swap(nil); old != nil {
		old.Close()
	}
}

func managerFailure(code string) promptmanager.Result {
	return promptmanager.Result{Status: 503, Body: map[string]any{"ok": false, "code": code}}
}

func (a *AppShellRuntime) dispatchPromptManager(ctx context.Context, request *promptmanager.Request, handler goja.Callable, service *promptManagerInstance) promptmanager.Result {
	if a.closing.Load() || ctx.Err() != nil || a.context.Err() != nil {
		return managerFailure("CLOSED")
	}
	result := make(chan promptmanager.Result, 1)
	if !a.loop.RunOnLoop(func(rt *goja.Runtime) {
		if a.closing.Load() || a.promptManager.service.Load() != service || ctx.Err() != nil {
			result <- managerFailure("CLOSED")
			return
		}
		done := false // Only the JS owner reads or writes this flag.
		finish := func(reply promptmanager.Result) {
			if !done {
				done = true
				result <- reply
			}
		}
		respond := rt.ToValue(func(call goja.FunctionCall) goja.Value {
			var reply map[string]any
			raw, ok := call.Argument(0).Export().(string)
			if !ok || len(raw) > 4*1024*1024 || json.Unmarshal([]byte(raw), &reply) != nil || reply == nil {
				finish(managerFailure("UNAVAILABLE"))
			} else if _, ok := reply["ok"].(bool); !ok {
				finish(managerFailure("UNAVAILABLE"))
			} else {
				finish(promptmanager.Result{Body: reply})
			}
			return goja.Undefined()
		})
		valid := func() bool {
			return !done && ctx.Err() == nil && !a.closing.Load() && a.promptManager.service.Load() == service
		}
		guard := rt.ToValue(func(call goja.FunctionCall) goja.Value {
			commit, callable := goja.AssertFunction(call.Argument(0))
			if !callable {
				panic(appShellJSError(rt, "INVALID_ARGUMENT", "promptManager", "Expected a synchronous replacement"))
			}
			if !valid() {
				return rt.ToValue(false)
			}
			var commitErr error
			var deferred bool
			denied := request.TryGuard(func() error {
				value, err := commit(goja.Undefined())
				commitErr = err
				if err == nil {
					_, deferred = value.Export().(*goja.Promise)
				}
				return nil
			})
			if commitErr != nil {
				panic(commitErr)
			}
			if deferred {
				panic(appShellJSError(rt, "INVALID_ARGUMENT", "promptManager", "Replacement must be synchronous"))
			}
			if errors.Is(denied, promptmanager.ErrBusy) {
				panic(appShellJSError(rt, "BUSY", "promptManager", "Prompt manager is busy"))
			}
			return rt.ToValue(denied == nil)
		})
		replace := rt.ToValue(func(call goja.FunctionCall) goja.Value {
			commit, ok := goja.AssertFunction(call.Argument(0))
			if !ok || !valid() {
				return rt.ToValue(false)
			}
			return a.startAsync("promptManagerReplace", func(workerCtx context.Context) (any, error) {
				// Neither the fixture pause nor the event loop queue holds the
				// coordinator. Revoke can complete before replacement starts.
				if err := request.Checkpoint("fence-before-replace"); err != nil {
					return false, nil
				}
				attempt := func() error {
					if workerCtx.Err() != nil || ctx.Err() != nil {
						return promptmanager.ErrUnauthorized
					}
					var claimed atomic.Bool
					completed := make(chan error, 1)
					if !a.loop.RunOnLoop(func(rt *goja.Runtime) {
						if !claimed.CompareAndSwap(false, true) {
							return
						}
						if !valid() || workerCtx.Err() != nil {
							completed <- promptmanager.ErrUnauthorized
							return
						}
						replaceNow := func() error {
							if !valid() || workerCtx.Err() != nil {
								return promptmanager.ErrUnauthorized
							}
							value, err := commit(goja.Undefined())
							if err != nil {
								return errors.New("replacement callback failed")
							}
							if _, deferred := value.Export().(*goja.Promise); deferred {
								return errors.New("replacement must be synchronous")
							}
							return nil
						}
						completed <- request.TryFence(replaceNow)
					}) {
						return promptmanager.ErrUnauthorized
					}
					select {
					case err := <-completed:
						return err
					case <-workerCtx.Done():
					case <-ctx.Done():
					}
					if claimed.CompareAndSwap(false, true) {
						return promptmanager.ErrUnauthorized
					}
					return <-completed // Report the outcome of a claimed attempt.
				}
				for {
					if workerCtx.Err() != nil || ctx.Err() != nil {
						return false, nil
					}
					err := attempt()
					if !errors.Is(err, promptmanager.ErrBusy) {
						return err == nil, nil
					}
					// Only a failed lock acquisition is retried. Yield the JS owner
					// and never replay a callback that might already have written.
					timer := time.NewTimer(5 * time.Millisecond)
					select {
					case <-timer.C:
					case <-workerCtx.Done():
					case <-ctx.Done():
					}
					timer.Stop()
				}
			})
		})
		point := rt.ToValue(func(name string) goja.Value {
			return a.startAsync("promptManagerCheckpoint", func(context.Context) (any, error) {
				return request.Checkpoint(name) == nil, nil
			})
		})
		if _, err := handler(goja.Undefined(), rt.ToValue(request.Op), rt.ToValue(request.Slot), rt.ToValue(string(request.Body)), guard, replace, point, respond); err != nil {
			finish(managerFailure("UNAVAILABLE"))
		}
	}) {
		return managerFailure("CLOSED")
	}
	select {
	case reply := <-result:
		return reply
	case <-ctx.Done():
		return managerFailure("CLOSED")
	case <-a.context.Done():
		return managerFailure("CLOSED")
	}
}

// PromptManagerBinding is supplied by the verified standalone App Mode owner.
// It carries the fixed library and the currently owning native UI capability.
type PromptManagerBinding struct {
	LibraryPath  string
	CheckLibrary func() bool
	Sources      map[string]string
	HostReady    func() bool
	HostDone     func() <-chan struct{}
}

func (a *AppShellRuntime) attachPromptManager(binding *PromptManagerBinding) error {
	rt := a.runtime
	p := &a.promptManager
	p.libraryPath, p.checkLibrary, p.hostReady = binding.LibraryPath, binding.CheckLibrary, binding.HostReady
	allowed := func(path string) bool { return path == p.libraryPath && p.checkLibrary != nil && p.checkLibrary() }
	ready := func() bool { return !a.closing.Load() && a.context.Err() == nil && p.nativeReady() }
	bridge := map[string]any{
		"language":     localization.GetResolvedLocale,
		"ready":        ready,
		"allowLibrary": allowed,
		"libraryPath":  func() string { return p.libraryPath },
		"source": func(name string) goja.Value {
			if source, ok := binding.Sources[name]; ok {
				return rt.ToValue(source)
			}
			return goja.Undefined()
		},
		"presentationResponse": func() any { return map[string]any{"status": 503, "bytes": []int{}} },
		"active":               func() bool { s := a.promptManager.service.Load(); return s != nil && s.Active() },
		"close":                a.promptManager.close,
		"end": func() goja.Value {
			p := &a.promptManager
			p.epoch.Add(1) // invalidate starts that have not yet published a listener
			s := p.service.Load()
			if s != nil {
				// Keep the instance attached so an already claimed replacement
				// on the JS owner can run before the worker completes revocation.
				s.BeginEnd()
			}
			return a.startAsync("promptManagerEnd", func(context.Context) (any, error) {
				if s != nil {
					s.Revoke("")
				}
				return true, nil
			})
		},
		"finishEnd": func() goja.Value {
			p := &a.promptManager
			s := p.service.Load()
			return a.startAsync("promptManagerFinishEnd", func(context.Context) (any, error) {
				if s != nil {
					s.CloseAndWait()
					p.service.CompareAndSwap(s, nil)
				}
				return true, nil
			})
		},
		"start": func(call goja.FunctionCall) goja.Value {
			location, named := call.Argument(1).Export().(string)
			if !ready() || !named || !allowed(location) {
				return rt.ToValue(false)
			}
			old := a.promptManager.service.Load()
			if old != nil && old.Active() {
				return rt.ToValue(old.libraryPath == location)
			}
			dispatch, ok := goja.AssertFunction(call.Argument(0))
			if !ok {
				return rt.ToValue(false)
			}
			epoch := a.promptManager.epoch.Load()
			return a.startAsync("promptManagerStart", func(ctx context.Context) (any, error) {
				var owner atomic.Pointer[promptManagerInstance]
				handle := func(ctx context.Context, req *promptmanager.Request) promptmanager.Result {
					s := owner.Load()
					if s == nil {
						return managerFailure("CLOSED")
					}
					return a.dispatchPromptManager(ctx, req, dispatch, s)
				}
				listener, err := promptmanager.Start(handle, func() bool { return ready() && allowed(location) })
				if err != nil {
					return false, nil
				}
				var label [6]byte
				_, _ = rand.Read(label[:])
				service := &promptManagerInstance{Service: listener, libraryLabel: fmt.Sprintf("Library %X", label), libraryPath: location}
				owner.Store(service)
				if epoch != a.promptManager.epoch.Load() || !a.promptManager.service.CompareAndSwap(old, service) {
					service.CloseAndWait()
					return false, nil
				}
				if !ready() || ctx.Err() != nil || epoch != a.promptManager.epoch.Load() {
					a.promptManager.service.CompareAndSwap(service, nil)
					service.CloseAndWait()
					return false, nil
				}
				if binding.HostDone != nil {
					go func(done <-chan struct{}) {
						select {
						case <-done:
							service.CloseAndWait()
						case <-a.context.Done():
							service.CloseAndWait()
						case <-service.Done():
						}
						a.promptManager.service.CompareAndSwap(service, nil)
					}(binding.HostDone())
				}
				return service.Active(), nil
			})
		},
		"requestBrowserLaunch": func(id, label string) goja.Value {
			service := a.promptManager.service.Load()
			return a.startAsync("promptManagerOpen", func(ctx context.Context) (any, error) {
				if service == nil || !service.Active() || a.promptManager.service.Load() != service || service.libraryLabel != label {
					return false, nil
				}
				if state, ok := service.TryState(); !ok || id == "" || state.RoundID != id {
					return false, nil
				}
				openCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
				defer cancel()
				// The only URI accepted here is the current listener's own fixed URL.
				return exec.CommandContext(openCtx, "/usr/bin/open", service.URL()).Run() == nil, nil
			})
		},
	}
	a.addPromptManagerControls(bridge)
	return rt.GlobalObject().DefineDataProperty("__opendeskPromptManager", rt.ToValue(bridge), goja.FLAG_FALSE, goja.FLAG_FALSE, goja.FLAG_FALSE)
}

func (a *AppShellRuntime) addPromptManagerControls(object map[string]any) {
	p := &a.promptManager
	object["state"] = func() string {
		state := promptManagerNativeState{State: promptmanager.State{Grants: []promptmanager.GrantState{}}}
		if s := p.service.Load(); s != nil && s.Active() {
			state.Address, state.LibraryLabel = s.URL(), s.libraryLabel
			if current, available := s.TryState(); available {
				state.State = current
			} else {
				state.Active, state.Busy = true, true
			}
		}
		raw, _ := json.Marshal(state)
		return string(raw)
	}
	object["openRound"] = func() goja.Value {
		s := p.service.Load()
		return a.startAsync("promptManagerOpenRound", func(context.Context) (any, error) {
			if s == nil || p.service.Load() != s {
				return "", nil
			}
			id, err := s.OpenTrackedRound()
			if err != nil {
				return "", nil
			}
			return id, nil
		})
	}
	object["waitForPage"] = func(id, label string) goja.Value {
		s := p.service.Load()
		return a.startAsync("promptManagerWaitForPage", func(ctx context.Context) (any, error) {
			deadline := time.NewTimer(5 * time.Second)
			defer deadline.Stop()
			tick := time.NewTicker(100 * time.Millisecond)
			defer tick.Stop()
			for {
				if s == nil || !s.Active() || p.service.Load() != s || s.libraryLabel != label {
					return "inactive", nil
				}
				if state, available := s.TryState(); available {
					if id == "" || state.RoundID != id {
						return "superseded", nil
					}
					if state.PageReached {
						return "reached", nil
					}
				}
				select {
				case <-ctx.Done():
					return "inactive", nil
				case <-deadline.C:
					return "timeout", nil
				case <-tick.C:
				}
			}
		})
	}
	object["cancel"] = func(id, label string) goja.Value {
		s := p.service.Load()
		return a.startAsync("promptManagerCancel", func(ctx context.Context) (any, error) {
			ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
			defer cancel()
			return id != "" && s != nil && p.service.Load() == s && s.libraryLabel == label && s.CancelRound(ctx, id), nil
		})
	}
	object["approve"] = func(id, label, location, code, permission, slot string) goja.Value {
		s := p.service.Load()
		return a.startAsync("promptManagerApprove", func(ctx context.Context) (any, error) {
			if id == "" || s == nil || p.service.Load() != s || s.libraryLabel != label {
				return false, nil
			}
			ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
			defer cancel()
			if s.libraryPath != location {
				s.CancelRound(ctx, id)
				return false, nil
			}
			return s.ApproveRound(ctx, id, code, permission, slot) == nil, nil
		})
	}
	object["revoke"] = func(id string) goja.Value {
		s := p.service.Load()
		return a.startAsync("promptManagerRevoke", func(context.Context) (any, error) {
			if s != nil {
				s.Revoke(id)
			}
			return nil, nil
		})
	}
}
