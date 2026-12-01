//go:build !darwin

package appautomation

import (
	"context"
	"net"
	"os"
)

func unsupported() error                                    { return failure("UNAVAILABLE", "Script App automation requires macOS") }
func processStart(int) (int64, error)                       { return 0, unsupported() }
func ownedByUser(os.FileInfo) bool                          { return false }
func localPeer(*net.UnixConn, int) bool                     { return false }
func acquireLock(context.Context, string) (*os.File, error) { return nil, unsupported() }
