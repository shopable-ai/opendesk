package automation

import (
	"context"

	"github.com/dop251/goja"
	"opendesk/internal/voiceinputingress"
)

func (a *AppShellRuntime) voiceInputPanelDraft(host *voiceinputingress.PairingHost) map[string]any {
	return map[string]any{"control": func(call goja.FunctionCall) goja.Value {
		action, actionOK := call.Argument(0).Export().(string)
		argument, argumentOK := call.Argument(1).Export().(string)
		if !actionOK || !argumentOK {
			panic(appShellJSError(a.runtime, "INVALID_ARGUMENT", "voiceInputPanelDraft.control", "action and argument must be strings"))
		}
		return a.startAsync("voiceInputPanelDraft.control", func(ctx context.Context) (any, error) {
			return host.ControlDraft(ctx, action, argument)
		})
	}}
}
