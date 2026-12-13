package automation

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"reflect"
	"strconv"
	"strings"
	"time"

	"github.com/dop251/goja"
	"opendesk/internal/appautomation"
)

const appAutomationOperation = "automation.register"

var appAutomationClockStart = time.Now()

type appAutomationBridge struct {
	app                                 *AppShellRuntime
	host                                *appautomation.Host
	handlers                            map[string]goja.Callable
	parse, stringify, then, synchronous goja.Callable
	queued                              chan struct{}
}

func disabledAutomationAutomation(runtime *goja.Runtime, disabled func(string) func(goja.FunctionCall) goja.Value) *goja.Object {
	obj := runtime.NewObject()
	_ = obj.Set("available", false)
	_ = obj.Set("monotonicMs", func() float64 { return float64(time.Since(appAutomationClockStart)) / float64(time.Millisecond) })
	_ = obj.Set("register", disabled("automation.register"))
	return obj
}

func (a *AppShellRuntime) automationAPI() *goja.Object {
	obj := a.runtime.NewObject()
	_ = obj.Set("available", appautomation.Available(a.context))
	_ = obj.Set("monotonicMs", func() float64 { return float64(time.Since(appAutomationClockStart)) / float64(time.Millisecond) })
	_ = obj.Set("register", func(call goja.FunctionCall) goja.Value {
		if !appautomation.Available(a.context) || a.closing.Load() {
			panic(appShellJSError(a.runtime, "UNAVAILABLE", appAutomationOperation, "app automation is unavailable"))
		}
		if a.automationHost != nil || a.automationRegistrationInProgress {
			panic(appShellJSError(a.runtime, "ALREADY_REGISTERED", appAutomationOperation, "app automation is already registered"))
		}
		a.automationRegistrationInProgress = true
		defer func() { a.automationRegistrationInProgress = false }()
		bridge, err := a.startAppAutomation(call.Argument(0))
		if err != nil {
			panic(appShellJSError(a.runtime, "REGISTRATION_FAILED", appAutomationOperation, err.Error()))
		}
		a.automationHost = bridge.host
		instance := bridge.host.Instance()
		return a.runtime.ToValue(map[string]any{"ref": instance.Ref, "identity": bridge.identity(instance.Identity)})
	})
	return obj
}

func (a *AppShellRuntime) startAppAutomation(value goja.Value) (*appAutomationBridge, error) {
	rt := a.runtime
	// Capture built-ins for Promise settlement and native JSON representation.
	intrinsics, err := rt.RunString(`(function () {
   const toString = Function.prototype.toString
   const getPrototypeOf = Object.getPrototypeOf
   const asyncPrototype = getPrototypeOf(async function () {})
   const generatorPrototype = getPrototypeOf(function* () {})
   return [JSON.parse, JSON.stringify, Promise.prototype.then, function (callback) {
     const prototype = getPrototypeOf(callback)
     return prototype !== asyncPrototype && prototype !== generatorPrototype &&
       !/^\s*async\b|^\s*function\s*\*/.test(toString.call(callback))
   }]
 })()`)
	if err != nil {
		return nil, err
	}
	functions := intrinsics.ToObject(rt)
	parse, canParse := goja.AssertFunction(functions.Get("0"))
	stringify, canStringify := goja.AssertFunction(functions.Get("1"))
	then, canSettle := goja.AssertFunction(functions.Get("2"))
	synchronous, canCheckCallback := goja.AssertFunction(functions.Get("3"))
	if !(canParse && canStringify && canSettle && canCheckCallback) {
		return nil, fmt.Errorf("registration requires working JSON and Promise built-ins")
	}
	registration, ok := value.(*goja.Object)
	if !ok {
		return nil, fmt.Errorf("registration must be an object")
	}
	library, err := appOwnedRequiredString(registration, "libraryPath")
	if err != nil {
		return nil, err
	}
	list, ok := registration.Get("operations").(*goja.Object)
	if !ok || list.ClassName() != "Array" {
		return nil, fmt.Errorf("registration operations must be an array")
	}
	count := list.Get("length").ToInteger()
	if count < 1 || count > 64 {
		return nil, fmt.Errorf("expected 1 to 64 operations")
	}
	ops := make([]appautomation.Operation, 0, count)
	bridge := &appAutomationBridge{app: a, handlers: make(map[string]goja.Callable, count), parse: parse, stringify: stringify, then: then, synchronous: synchronous, queued: make(chan struct{}, 16)}
	for n := int64(0); n < count; n++ {
		item, ok := list.Get(strconv.FormatInt(n, 10)).(*goja.Object)
		if !ok {
			return nil, fmt.Errorf("operation %d must be an object", n)
		}
		handler, ok := goja.AssertFunction(item.Get("handler"))
		if !ok {
			return nil, fmt.Errorf("operation %d must provide a handler", n)
		}
		meta := rt.NewObject()
		for _, field := range []string{"name", "version", "inputSchema", "outputSchema", "scopes"} {
			_ = meta.Set(field, item.Get(field))
		}
		if err := copyOptionalOperationMetadata(meta, item, n); err != nil {
			return nil, err
		}
		raw, err := stringify(goja.Undefined(), meta)
		if err != nil {
			return nil, fmt.Errorf("operation %d does not have JSON metadata", n)
		}
		var operation appautomation.Operation
		dec := json.NewDecoder(bytes.NewBufferString(raw.String()))
		dec.DisallowUnknownFields()
		if err := dec.Decode(&operation); err != nil {
			return nil, fmt.Errorf("operation %d has invalid metadata", n)
		}
		ops = append(ops, operation)
		bridge.handlers[operation.Name] = handler
	}
	bridge.host, err = appautomation.Start(a.context, library, ops, bridge.dispatch)
	return bridge, err
}

func copyOptionalOperationMetadata(meta, item *goja.Object, index int64) error {
	if descVal := item.Get("description"); descVal != nil && !goja.IsUndefined(descVal) {
		desc, ok := descVal.Export().(string)
		if !ok || strings.TrimSpace(desc) == "" {
			return fmt.Errorf("operation %d description must be a non-empty string", index)
		}
		_ = meta.Set("description", descVal)
	}
	if annVal := item.Get("annotations"); annVal != nil && !goja.IsUndefined(annVal) {
		annObj, ok := annVal.(*goja.Object)
		if !ok || annObj.ClassName() != "Object" {
			return fmt.Errorf("operation %d annotations must be an object", index)
		}
		keys := annObj.Keys()
		if len(keys) == 0 {
			return fmt.Errorf("operation %d annotations must specify at least one hint", index)
		}
		for _, key := range keys {
			switch key {
			case "readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint":
				if _, ok := annObj.Get(key).Export().(bool); !ok {
					return fmt.Errorf("operation %d annotation %s must be a boolean", index, key)
				}
			default:
				return fmt.Errorf("operation %d has unknown annotation %s", index, key)
			}
		}
		_ = meta.Set("annotations", annVal)
	}
	if exVal := item.Get("examples"); exVal != nil && !goja.IsUndefined(exVal) {
		exArr, ok := exVal.(*goja.Object)
		if !ok || exArr.ClassName() != "Array" {
			return fmt.Errorf("operation %d examples must be an array", index)
		}
		exLen := exArr.Get("length").ToInteger()
		if exLen < 1 || exLen > 8 {
			return fmt.Errorf("operation %d examples must contain 1 to 8 entries", index)
		}
		for j := int64(0); j < exLen; j++ {
			exItem, ok := exArr.Get(strconv.FormatInt(j, 10)).(*goja.Object)
			if !ok || exItem.ClassName() != "Object" {
				return fmt.Errorf("operation %d example %d must be an object", index, j)
			}
			hasInput := false
			for _, key := range exItem.Keys() {
				switch key {
				case "name", "description":
					val := exItem.Get(key)
					if val != nil && !goja.IsUndefined(val) {
						s, ok := val.Export().(string)
						if !ok || strings.TrimSpace(s) == "" {
							return fmt.Errorf("operation %d example %d %s must be a non-empty string", index, j, key)
						}
					}
				case "input":
					hasInput = true
					inObj, ok := exItem.Get(key).(*goja.Object)
					if !ok || inObj.ClassName() != "Object" {
						return fmt.Errorf("operation %d example %d input must be an object", index, j)
					}
				case "output":
					outVal := exItem.Get(key)
					if outVal != nil && !goja.IsUndefined(outVal) && goja.IsNull(outVal) {
						return fmt.Errorf("operation %d example %d output cannot be null", index, j)
					}
				default:
					return fmt.Errorf("operation %d example %d has unknown field %s", index, j, key)
				}
			}
			if !hasInput {
				return fmt.Errorf("operation %d example %d requires input", index, j)
			}
		}
		_ = meta.Set("examples", exVal)
	}
	return nil
}

type appAutomationResult struct {
	data json.RawMessage
	err  error
}

func (b *appAutomationBridge) dispatch(ctx context.Context, inv *appautomation.Invocation) (json.RawMessage, error) {
	select {
	case b.queued <- struct{}{}:
	default:
		return nil, &appautomation.Error{Code: "BUSY", Message: "the JavaScript owner queue is full"}
	}
	result := make(chan appAutomationResult, 1)
	if !b.app.loop.RunOnLoop(func(rt *goja.Runtime) {
		defer func() { <-b.queued }()
		if ctx.Err() != nil {
			return
		}
		if exception := rt.Try(func() { b.invoke(ctx, inv, result) }); exception != nil {
			result <- appAutomationResult{err: appAutomationJSError(exception.Value())}
		}
	}) {
		<-b.queued
		return nil, &appautomation.Error{Code: "UNAVAILABLE", Message: "the JavaScript owner stopped"}
	}
	select {
	case value := <-result:
		return value.data, value.err
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func (b *appAutomationBridge) invoke(ctx context.Context, inv *appautomation.Invocation, result chan<- appAutomationResult) {
	rt := b.app.runtime
	fail := func(err error) { result <- appAutomationResult{err: err} }
	finish := func(value goja.Value) {
		if ctx.Err() != nil {
			return
		}
		raw, err := b.stringify(goja.Undefined(), value)
		if err != nil || goja.IsUndefined(raw) {
			fail(&appautomation.Error{Code: "INVALID_OUTPUT", Message: "handler must return JSON"})
			return
		}
		result <- appAutomationResult{data: json.RawMessage(raw.String())}
	}
	input, err := b.parse(goja.Undefined(), rt.ToValue(string(inv.Input)))
	if err != nil {
		fail(err)
		return
	}
	scopes := make([]string, len(inv.Grant.Scopes))
	for j, scope := range inv.Grant.Scopes {
		scopes[j] = string(scope)
	}
	jsContext := rt.ToValue(map[string]any{
		"identity": b.identity(inv.Identity), "clientId": inv.Grant.ClientID, "grantId": inv.Grant.GrantID, "scopes": scopes,
		"newID":  appautomation.NewID,
		"fence":  func(call goja.FunctionCall) goja.Value { return b.fence("fence", inv.Fence, call) },
		"commit": func(call goja.FunctionCall) goja.Value { return b.fence("commit", inv.Commit, call) },
		"replace": func(call goja.FunctionCall) goja.Value {
			b.fence("replace", inv.Commit, call)
			return rt.ToValue(true)
		},
	})
	value, err := b.handlers[inv.Operation](goja.Undefined(), input, jsContext)
	if err != nil {
		if exception, ok := err.(*goja.Exception); ok {
			err = appAutomationJSError(exception.Value())
		}
		fail(err)
		return
	}
	if !isAppAutomationPromise(value) {
		finish(value)
		return
	}
	_, err = b.then(value, rt.ToValue(func(call goja.FunctionCall) goja.Value {
		if exception := rt.Try(func() { finish(call.Argument(0)) }); exception != nil {
			fail(appAutomationJSError(exception.Value()))
		}
		return goja.Undefined()
	}), rt.ToValue(func(call goja.FunctionCall) goja.Value {
		fail(appAutomationJSError(call.Argument(0)))
		return goja.Undefined()
	}))
	if err != nil {
		fail(err)
	}
}

func (b *appAutomationBridge) identity(id appautomation.Identity) goja.Value {
	data, _ := json.Marshal(id)
	value, _ := b.parse(goja.Undefined(), b.app.runtime.ToValue(string(data)))
	return value
}

func (b *appAutomationBridge) fence(operation string, enter func(func() error) error, call goja.FunctionCall) goja.Value {
	rt := b.app.runtime
	value := call.Argument(0)
	callback, ok := goja.AssertFunction(value)
	if ok {
		valid, err := b.synchronous(goja.Undefined(), value)
		ok = err == nil && valid.ToBoolean()
	}
	if !ok {
		panic(appShellJSError(rt, "INVALID_CALLBACK", operation, "a synchronous callback is required"))
	}
	var returned goja.Value
	err := enter(func() error {
		var err error
		returned, err = callback(goja.Undefined())
		return err
	})
	if err != nil {
		switch e := err.(type) {
		case *goja.Exception:
			panic(e.Value())
		case *appautomation.Error:
			panic(appShellJSError(rt, e.Code, operation, e.Message))
		default:
			panic(appShellJSError(rt, "FENCE_UNAVAILABLE", operation, "the operation fence could not be entered"))
		}
	}
	if object, ok := returned.(*goja.Object); ok {
		if _, thenable := goja.AssertFunction(object.Get("then")); isAppAutomationPromise(returned) || thenable {
			panic(appShellJSError(rt, "INVALID_CALLBACK", operation, "the callback must finish synchronously"))
		}
	}
	return returned
}

var appAutomationPromiseType = reflect.TypeFor[*goja.Promise]()

func isAppAutomationPromise(value goja.Value) bool {
	object, ok := value.(*goja.Object)
	return ok && object.ExportType() == appAutomationPromiseType
}

func appAutomationJSError(value goja.Value) (err error) {
	// Errors may be thrown with a custom code, but never expose JS exception text,
	// stack traces, input values or credential data to clients.
	err = &appautomation.Error{Code: "OPERATION_FAILED", Message: "the application handler failed"}
	if object, ok := value.(*goja.Object); ok {
		defer func() { _ = recover() }() // a user-supplied getter may itself throw
		if field := object.Get("code"); field != nil {
			if code, ok := field.Export().(string); ok {
				err = &appautomation.Error{Code: code, Message: "the application handler failed"}
			}
		}
	}
	return err
}
