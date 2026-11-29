package promptmanager

import (
	"context"
	"net/http"
)

// The production path has no driver, clock override, or control listener.
type faultHooks struct{}

func (s *Service) editorProfile() (editorView, func()) {
	return editorView{bundledAssets: s.assets}, func() {}
}

func (faultHooks) traceID() uint64                                          { return 0 }
func (faultHooks) point(context.Context, string, string, uint64, int) error { return nil }
func (faultHooks) dispatchPoint(string, *Request) error                     { return nil }
func (faultHooks) event(string, string, uint64, int)                        {}
func (faultHooks) grants(string, int)                                       {}
func (faultHooks) grantIssued(uint64, int)                                  {}
func writeFault(http.ResponseWriter, error)                                 {}
