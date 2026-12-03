package automation

import (
	"context"
	"errors"
	"runtime"
	"strconv"
	"time"

	"github.com/dop251/goja"
	"opendesk/internal/esp32usbhid"
	"opendesk/pkg/nativeextension"
)

type esp32HIDRuntime struct {
	runtime     *goja.Runtime
	context     context.Context
	sink        EventSink
	enabled     bool
	legacyCalls uint64
}

const hardwareKeyboardNamespace = "HardwareKeyboard"

func registerESP32HID(rt *goja.Runtime, opts InitJSOptions) (*esp32HIDRuntime, error) {
	ctx := opts.Context
	if ctx == nil {
		ctx = context.Background()
	}
	hid := &esp32HIDRuntime{runtime: rt, context: ctx, sink: opts.EventSink, enabled: opts.EnableESP32HID}
	for _, namespace := range []string{"ESP32HID", hardwareKeyboardNamespace} {
		object := newNullPrototypeObject(rt)
		if err := defineImmutableFunction(rt, object, "getCapabilities", hid.capabilities(namespace)); err != nil {
			return nil, err
		}
		for _, method := range []string{"status", "tap"} {
			if err := defineImmutableFunction(rt, object, method, hid.method(namespace, method, nil)); err != nil {
				return nil, err
			}
		}
		if err := freezeObject(rt, object); err != nil {
			return nil, err
		}
		if err := rt.GlobalObject().DefineDataProperty(namespace, object, goja.FLAG_FALSE, goja.FLAG_FALSE, goja.FLAG_TRUE); err != nil {
			return nil, err
		}
	}
	return hid, nil
}

func esp32KeyboardBackend() map[string]any {
	return map[string]any{"family": "esp32-s3", "transport": "usb", "protocol": "c2"}
}

func (h *esp32HIDRuntime) capabilities(namespace string) func(goja.FunctionCall) goja.Value {
	return func(goja.FunctionCall) goja.Value {
		result := map[string]any{"enabled": h.enabled, "supported": esp32usbhid.Supported, "platform": runtime.GOOS}
		if !h.enabled {
			result["reason"] = "disabled"
		} else if !esp32usbhid.Supported {
			result["reason"] = "unsupported"
		}
		if namespace == hardwareKeyboardNamespace {
			backends := []map[string]any{}
			if esp32usbhid.Supported {
				backends = append(backends, esp32KeyboardBackend())
			}
			result["backends"] = backends
		}
		return h.runtime.ToValue(result)
	}
}

var esp32LegacyPlugin = nativeextension.Plugin{
	ID: esp32usbhid.PluginID, Namespace: esp32usbhid.Namespace, Version: esp32usbhid.LegacyVersion,
	RootKind: "builtin", ProtocolVersion: 1,
}

func (h *esp32HIDRuntime) method(namespace, method string, legacy *nativeExtensionsRuntime) func(goja.FunctionCall) goja.Value {
	defaultTimeout := 12 * time.Second
	if method == "tap" {
		defaultTimeout = 25 * time.Second
	}
	return func(call goja.FunctionCall) goja.Value {
		if !h.enabled {
			return h.runtime.ToValue(map[string]any{"state": "disabled", "reason": "disabled"})
		}
		params, timeout, err := boundCallOptions(call, defaultTimeout)
		if err != nil {
			h.invalid(namespace, method, legacy, false, err.message)
		}
		request, ok := esp32usbhid.Parse(method, params)
		if !ok {
			message := "invalid ESP32 HID arguments"
			if namespace == hardwareKeyboardNamespace {
				message = "invalid HardwareKeyboard arguments"
			}
			h.invalid(namespace, method, legacy, true, message)
		}
		ctx, cancel := context.WithTimeout(h.context, timeout)
		defer cancel()
		start := time.Now()
		result := esp32usbhid.Run(ctx, request)
		duration := time.Since(start).Milliseconds()
		if h.sink != nil {
			if result.CancelMonotonicTicks != 0 {
				h.sink.Emit("meta", "info", "runtime", "esp32_hid_cancel", "ESP32 HID cancellation accepted", map[string]any{
					"method": method, "monotonicTicks": strconv.FormatUint(result.CancelMonotonicTicks, 10),
				})
			}
			h.sink.Emit("meta", "info", "runtime", "esp32_hid_call", "ESP32 HID call returned", map[string]any{
				"method": method, "status": result.State, "reason": result.Reason, "durationMs": duration,
			})
		}
		if legacy != nil {
			h.legacyCalls++
			evidenceCtxErr := ctx.Err()
			var code nativeextension.ErrorCode
			status := nativeextension.StatusSucceeded
			switch {
			case errors.Is(evidenceCtxErr, context.DeadlineExceeded):
				code, status = nativeextension.CodeTimeout, nativeextension.StatusTimedOut
			case evidenceCtxErr != nil:
				code, status = nativeextension.CodeCanceled, nativeextension.StatusCanceled
			}
			evidence := legacy.callEvidence(esp32LegacyPlugin, method, nativeextension.Evidence{
				RequestID:  "builtin-esp32-" + strconv.FormatUint(h.legacyCalls, 10),
				DurationMS: duration, Status: status, ErrorCode: code,
			})
			evidence["actionState"] = result.State
			legacy.emitCallEvidence(evidence)
			if code != "" {
				legacy.throwCallError(string(code), esp32LegacyPlugin, method, "", "native extension call failed", evidence)
			}
		}
		value := result.JavaScript(request.Usage)
		if namespace == hardwareKeyboardNamespace && result.Device != 0 {
			device := esp32KeyboardBackend()
			device["id"] = value["deviceId"]
			if result.Firmware != "" {
				device["firmware"] = value["firmware"]
			}
			delete(value, "deviceId")
			delete(value, "firmware")
			value["device"] = device
		}
		return h.runtime.ToValue(value)
	}
}

func (h *esp32HIDRuntime) invalid(namespace, method string, legacy *nativeExtensionsRuntime, fromMethod bool, message string) {
	if legacy != nil {
		code, extensionCode := "invalid_params", ""
		if fromMethod {
			code, extensionCode = "extension_error", "invalid_params"
		}
		evidence := legacy.baseCallEvidence(esp32LegacyPlugin, method)
		evidence["status"], evidence["errorCode"], evidence["extensionErrorCode"] = nativeextension.StatusFailed, code, extensionCode
		legacy.emitCallEvidence(evidence)
		legacy.throwCallError(code, esp32LegacyPlugin, method, extensionCode, message, evidence)
	}
	err := h.runtime.NewGoError(errors.New(message))
	must(err.Set("name", namespace+"Error"))
	must(err.Set("code", "invalid_params"))
	panic(err)
}
