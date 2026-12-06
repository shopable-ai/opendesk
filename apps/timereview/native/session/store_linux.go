//go:build linux
// +build linux

package session

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
	"time"
)

const linuxService = "OpenDesk-TimeReview"

type linuxStore struct {
	tool    string
	ready   bool
	detail  string
	timeout time.Duration
}

func newPlatformStore(_ string) (Store, error) {
	tool, err := exec.LookPath("secret-tool")
	if err != nil {
		return &linuxStore{detail: "secret-tool is not installed; Secret Service storage is unavailable."}, nil
	}
	if strings.TrimSpace(os.Getenv("DBUS_SESSION_BUS_ADDRESS")) == "" {
		return &linuxStore{tool: tool, detail: "No DBus session is available; Secret Service storage is unavailable."}, nil
	}
	return &linuxStore{
		tool:   tool,
		ready:  true,
		detail: "Secret Service is available through secret-tool and the current DBus session.",
	}, nil
}

func (s *linuxStore) Save(key string, value []byte) error {
	if !s.ready {
		return fmt.Errorf("%w: %s", ErrUnavailable, s.detail)
	}
	if len(value) == 0 {
		return errors.New("refusing to persist an empty credential")
	}

	ctx, cancel := s.commandContext()
	defer cancel()
	cmd := exec.CommandContext(ctx, s.tool, "store", "--label=TimeReview", "service", linuxService, "key", key)
	cmd.WaitDelay = time.Second
	cmd.Stdin = bytes.NewReader(value)
	cmd.Stderr = io.Discard
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("%w: secret-tool store failed: %v", ErrUnavailable, err)
	}
	return nil
}

func (s *linuxStore) Load(key string) ([]byte, error) {
	if !s.ready {
		return nil, fmt.Errorf("%w: %s", ErrUnavailable, s.detail)
	}

	ctx, cancel := s.commandContext()
	defer cancel()
	cmd := exec.CommandContext(ctx, s.tool, "lookup", "service", linuxService, "key", key)
	cmd.WaitDelay = time.Second
	var stderr diagnosticPresence
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		if exitErr, ok := err.(*exec.ExitError); ok && exitErr.ExitCode() == 1 && !stderr.present {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("%w: secret-tool lookup failed: %v", ErrUnavailable, err)
	}

	out = bytes.TrimSuffix(out, []byte("\n"))
	out = bytes.TrimSuffix(out, []byte("\r"))
	if len(out) == 0 {
		return nil, ErrNotFound
	}
	return out, nil
}

func (s *linuxStore) Delete(key string) error {
	if !s.ready {
		return fmt.Errorf("%w: %s", ErrUnavailable, s.detail)
	}

	ctx, cancel := s.commandContext()
	defer cancel()
	cmd := exec.CommandContext(ctx, s.tool, "clear", "service", linuxService, "key", key)
	cmd.WaitDelay = time.Second
	var stderr diagnosticPresence
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		if exitErr, ok := err.(*exec.ExitError); ok && exitErr.ExitCode() == 1 && !stderr.present {
			return nil
		}
		return fmt.Errorf("%w: secret-tool clear failed: %v", ErrUnavailable, err)
	}
	return nil
}

// Provider diagnostics may echo credentials. Retain only their presence to
// distinguish a missing item from an unavailable provider.
type diagnosticPresence struct{ present bool }

func (d *diagnosticPresence) Write(data []byte) (int, error) {
	if len(bytes.TrimSpace(data)) != 0 {
		d.present = true
	}
	return len(data), nil
}

func (s *linuxStore) commandContext() (context.Context, context.CancelFunc) {
	timeout := s.timeout
	if timeout <= 0 {
		timeout = 10 * time.Second
	}
	return context.WithTimeout(context.Background(), timeout)
}
