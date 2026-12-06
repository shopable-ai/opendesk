//go:build darwin && cgo

package autostart

import (
	"errors"
	"slices"
	"testing"
)

type launchctlReply struct {
	args   []string
	output string
	err    error
}

func mockLaunchctl(t *testing.T, replies ...launchctlReply) launchctlRunner {
	t.Helper()
	t.Cleanup(func() {
		if len(replies) > 0 {
			t.Errorf("missing launchctl call %q", replies[0].args)
		}
	})
	return func(args ...string) ([]byte, error) {
		t.Helper()
		if len(replies) == 0 || !slices.Equal(args, replies[0].args) {
			t.Fatalf("unexpected launchctl call %q", args)
		}
		reply := replies[0]
		replies = replies[1:]
		return []byte(reply.output), reply.err
	}
}

func TestDarwinRegistration(t *testing.T) {
	const label = "org.example.timereview"
	const path = "/mock profile/agent.plist"
	domain := guiDomain()
	printDisabled := []string{"print-disabled", domain}
	printJob := []string{"print", domain + "/" + label}
	enable := []string{"enable", domain + "/" + label}
	bootstrap := []string{"bootstrap", domain, path}
	launchErr := errors.New("launchctl failed")

	t.Run("system-disabled and not-loaded", func(t *testing.T) {
		run := mockLaunchctl(t,
			launchctlReply{printDisabled, "disabled services = {\n\"org.example.timereview\" => disabled\n}", nil},
			launchctlReply{printJob, "Could not find service", launchErr},
		)
		before, err := observeRegistration(label, "enabled", run)
		want := registration{authorization: "enabled", disabled: true}
		if err != nil || before != want {
			t.Fatalf("observe = %+v, %v; want %+v", before, err, want)
		}
		loaded := func(p, l string) (registration, error) {
			if p != path || l != label {
				t.Fatalf("observed wrong job %q %q", p, l)
			}
			return registration{authorization: "enabled", loaded: true}, nil
		}
		run = mockLaunchctl(t, launchctlReply{args: enable}, launchctlReply{args: bootstrap})
		if err := enableRegistration(path, label, before, run, loaded); err != nil {
			t.Fatal(err)
		}
	})

	approval := registration{authorization: "requires-approval"}
	t.Run("approval already required", func(t *testing.T) {
		if err := enableRegistration(path, label, approval, mockLaunchctl(t), nil); err != nil {
			t.Fatal(err)
		}
	})
	t.Run("approval after bootstrap failure", func(t *testing.T) {
		run := mockLaunchctl(t, launchctlReply{args: bootstrap, err: launchErr})
		states := []registration{{authorization: "not-found"}, approval}
		observe := func(_, _ string) (registration, error) {
			state := states[0]
			states = states[1:]
			return state, nil
		}
		err := enableRegistration(path, label, registration{authorization: "not-registered"}, run, observe)
		if err != nil || len(states) != 0 {
			t.Fatalf("enable returned %v with %d observations left", err, len(states))
		}
	})
	t.Run("dependency failure", func(t *testing.T) {
		run := mockLaunchctl(t, launchctlReply{args: printDisabled, err: launchErr})
		if _, err := observeRegistration(label, "enabled", run); !errors.Is(err, launchErr) {
			t.Fatalf("observe lost launchctl error: %v", err)
		}
		observeErr := errors.New("cannot query registration")
		observe := func(_, _ string) (registration, error) { return registration{}, observeErr }
		run = mockLaunchctl(t, launchctlReply{args: bootstrap, err: launchErr})
		err := enableRegistration(path, label, registration{authorization: "enabled"}, run, observe)
		if !errors.Is(err, launchErr) || !errors.Is(err, observeErr) {
			t.Fatalf("enable lost a dependency error: %v", err)
		}
	})
}
