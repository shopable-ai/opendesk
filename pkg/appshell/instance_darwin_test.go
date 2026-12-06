//go:build darwin

package appshell

import (
	"context"
	"errors"
	"os"
	"sync/atomic"
	"testing"
)

func TestDarwinSingleInstancePreservesActivationObservation(t *testing.T) {
	manifest, err := ParseManifest([]byte(validManifestJSON()))
	if err != nil {
		t.Fatal(err)
	}
	manifest.ID = "com.opendesk.single-instance-observation-test"
	received := make(chan InstanceActivation, 1)
	lease, primary, err := AcquireSingleInstanceWithActivation(t.Context(), manifest, nil, func(event InstanceActivation) bool {
		received <- event
		return true
	})
	if err != nil || !primary || lease == nil {
		t.Fatalf("primary=%v lease=%T err=%v", primary, lease, err)
	}
	t.Cleanup(func() {
		_ = lease.Close()
		lease.Wait()
	})
	file, err := os.Open(lease.(*darwinInstanceLease).file.Name())
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	info, err := readDarwinInstanceInfo(file)
	if err != nil {
		t.Fatal(err)
	}
	const observedAtMS = 1796400000123
	request := appInstanceRequest{Command: "activate", InstanceActivation: InstanceActivation{ObservedAtMS: observedAtMS}}
	if accepted, err := requestDarwinActivation(t.Context(), info, request); err != nil || !accepted {
		t.Fatalf("accepted=%v err=%v", accepted, err)
	}
	if got := <-received; got.ObservedAtMS != observedAtMS {
		t.Fatalf("observedAtMs=%d, want %d", got.ObservedAtMS, observedAtMS)
	}
}

func TestDarwinSingleInstanceActivatesPrimaryBeforeSecondaryReturns(t *testing.T) {
	manifest, err := ParseManifest([]byte(validManifestJSON()))
	if err != nil {
		t.Fatal(err)
	}
	var activations atomic.Int64
	lease, primary, err := AcquireSingleInstance(context.Background(), manifest, func() bool {
		activations.Add(1)
		return true
	})
	if err != nil || !primary || lease == nil {
		t.Fatalf("primary=%v lease=%T err=%v", primary, lease, err)
	}
	t.Cleanup(func() {
		_ = lease.Close()
		lease.Wait()
	})

	secondaryLease, secondaryPrimary, err := AcquireSingleInstance(context.Background(), manifest, func() bool {
		t.Fatal("secondary callback must not own an execution")
		return false
	})
	if err != nil || secondaryPrimary || secondaryLease != nil {
		t.Fatalf("primary=%v lease=%T err=%v", secondaryPrimary, secondaryLease, err)
	}
	if activations.Load() != 1 {
		t.Fatalf("secondary returned before the primary acknowledged activation: %d", activations.Load())
	}

	darwinLease := lease.(*darwinInstanceLease)
	darwinLease.closing.Store(true)
	if _, _, err := AcquireSingleInstance(context.Background(), manifest, func() bool { return true }); !errors.Is(err, ErrInstanceQuitting) {
		t.Fatalf("quitting primary should reject activation, got %v", err)
	}
}

func TestDarwinSingleInstanceReleasesIdentityAfterShutdown(t *testing.T) {
	manifest, err := ParseManifest([]byte(validManifestJSON()))
	if err != nil {
		t.Fatal(err)
	}
	manifest.ID = "com.opendesk.single-instance-release"
	lease, primary, err := AcquireSingleInstance(context.Background(), manifest, func() bool { return true })
	if err != nil || !primary {
		t.Fatalf("first acquire primary=%v err=%v", primary, err)
	}
	if err := lease.Close(); err != nil {
		t.Fatal(err)
	}
	lease.Wait()

	again, primary, err := AcquireSingleInstance(context.Background(), manifest, func() bool { return true })
	if err != nil || !primary || again == nil {
		t.Fatalf("second acquire primary=%v lease=%T err=%v", primary, again, err)
	}
	if err := again.Close(); err != nil {
		t.Fatal(err)
	}
	again.Wait()
}
