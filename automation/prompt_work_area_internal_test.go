package automation

import (
	"strings"
	"testing"

	"github.com/dop251/goja"
)

func TestPromptWorkAreaPolicyCannotBeDeclaredByPublicJS(t *testing.T) {
	u := &CustomUIRuntime{runtime: goja.New()}
	value := u.runtime.ToValue(map[string]any{"constrainToWorkArea": true})
	if _, err := u.parseFloatingWindowOptions(value); err == nil || !strings.Contains(err.Error(), "unknown field") {
		t.Fatalf("public FloatingWindow accepted private host policy: %v", err)
	}
	var declaration customUIWindowDeclaration
	if err := exportCustomUIValue(value, &declaration); err == nil || !strings.Contains(err.Error(), "unknown field") {
		t.Fatalf("public Custom UI accepted private host policy: %v", err)
	}
}
