package automation

import (
	"context"
	"runtime"

	"github.com/dop251/goja"
	"opendesk/internal/voiceinputingress"
	"opendesk/pkg/securestore"
)

const (
	voiceInputReceiverPackageID        = "com.opendesk.voice-input-receiver"
	voiceInputReceiverWorkflowWindowID = "voice-input-receiver-workflow"
)

func (a *AppShellRuntime) addVoiceInputPairing(object map[string]any) {
	if !a.voiceReceiver || (runtime.GOOS != "darwin" && runtime.GOOS != "windows") {
		return
	}
	legacy, err := securestore.NewPlatformStore(voiceInputReceiverPackageID)
	if err != nil {
		return
	}
	store, err := voiceinputingress.NewAppPairingStore(legacy)
	if err != nil {
		return
	}
	host := voiceinputingress.NewPairingHost(a.context, store)
	a.voiceInputPairing = host
	object["voiceInputPanelDraft"] = a.voiceInputPanelDraft(host)
	control := func(action, argument string) goja.Value {
		return a.startAsync("voiceInputPairing."+action, func(ctx context.Context) (any, error) {
			return host.Control(ctx, action, argument)
		})
	}
	callWithString := func(action string) func(goja.FunctionCall) goja.Value {
		return func(call goja.FunctionCall) goja.Value {
			value, ok := call.Argument(0).Export().(string)
			if !ok {
				panic(appShellJSError(a.runtime, "INVALID_ARGUMENT", "voiceInputPairing."+action, "string argument required"))
			}
			return control(action, value)
		}
	}
	object["voiceInputPairing"] = map[string]any{
		"interfaces": func() goja.Value {
			return a.startAsync("voiceInputPairing.interfaces", func(context.Context) (any, error) { return voiceinputingress.PrivateInterfaces() })
		},
		"status":   func() goja.Value { return control("status", "") },
		"generate": func() goja.Value { return control("generate", "") },
		"cancel":   func() goja.Value { return control("cancel", "") },
		"disable":  func() goja.Value { return control("disable", "") },
		"enable":   callWithString("enable"),
		"revoke":   callWithString("revoke"),
		"setAutoPairing": func(call goja.FunctionCall) goja.Value {
			enabled, ok := call.Argument(0).Export().(bool)
			if !ok {
				panic(appShellJSError(a.runtime, "INVALID_ARGUMENT", "voiceInputPairing.setAutoPairing", "boolean argument required"))
			}
			if enabled {
				return control("auto-on", "")
			}
			return control("auto-off", "")
		},
		"clearAutoPairing": func() goja.Value { return control("auto-clear", "") },
		"setPaused": func(call goja.FunctionCall) goja.Value {
			paused, ok := call.Argument(0).Export().(bool)
			if !ok {
				panic(appShellJSError(a.runtime, "INVALID_ARGUMENT", "voiceInputPairing.setPaused", "boolean argument required"))
			}
			if paused {
				return control("pause", "")
			}
			return control("resume", "")
		},
	}
}
