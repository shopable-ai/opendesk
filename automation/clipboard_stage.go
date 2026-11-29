package automation

import (
	"sync"

	"github.com/dop251/goja"
)

type clipboardTextStage struct {
	current func() bool
	restore func() (bool, error)
}

type clipboardTextStager interface {
	stageText(string) (*clipboardTextStage, error)
}

// Serialize this process's stage/restore transitions. Other processes are
// detected through the pasteboard revision and transient marker.
var clipboardStageMu sync.Mutex

func registerClipboardStaging(r *goja.Runtime, object *goja.Object, c *Clipboard) {
	_ = object.Set("stageText", func(call goja.FunctionCall) goja.Value {
		const operation = "clipboard.stageText"
		text, ok := call.Argument(0).Export().(string)
		if !ok || text == "" {
			panic(clipboardJSError(r, clipboardOperationError(operation, ClipboardInvalidArgument, "text must be a nonempty string", nil)))
		}
		if len(text) > clipboardMaxTextBytes {
			panic(clipboardJSError(r, clipboardOperationError(operation, ClipboardPayloadTooLarge, "temporary text exceeds 4194304 bytes", nil)))
		}
		clipboardStageMu.Lock()
		defer clipboardStageMu.Unlock()
		backend, supported := c.backend.(clipboardTextStager)
		if !supported || c.closed {
			panic(clipboardJSError(r, clipboardOperationError(operation, ClipboardNotSupported, "temporary clipboard is unavailable", nil)))
		}
		if c.stage != nil {
			panic(clipboardJSError(r, clipboardOperationError(operation, ClipboardTemporaryBusy, "a temporary clipboard is already active", nil)))
		}
		stage, err := backend.stageText(text)
		if err != nil {
			panic(clipboardJSError(r, wrapClipboardError(operation, err)))
		}
		c.stage = stage
		lease := r.NewObject()
		_ = lease.Set("isCurrent", func() bool {
			clipboardStageMu.Lock()
			defer clipboardStageMu.Unlock()
			return c.stage == stage && stage.current()
		})
		_ = lease.Set("restore", func() bool {
			clipboardStageMu.Lock()
			defer clipboardStageMu.Unlock()
			if c.stage != stage {
				return false
			}
			c.stage = nil
			restored, err := stage.restore()
			if err != nil {
				panic(clipboardJSError(r, wrapClipboardError("clipboard.stageText.restore", err)))
			}
			return restored
		})
		return lease
	})
}

func (c *Clipboard) closeStaging() {
	clipboardStageMu.Lock()
	defer clipboardStageMu.Unlock()
	c.closed = true
	if c.stage != nil {
		_, _ = c.stage.restore()
		c.stage = nil
	}
}
