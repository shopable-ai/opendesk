// timereview-core runs a bounded synthetic activity pass for the TimeReview
// development Script App. The isolated state directory is the working directory.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/signal"
	"syscall"
	"time"

	"opendesk/internal/timereview"
)

const fixtureFile = "timereview-fixture.json"

type fixture struct {
	Backend string `json:"backend"`
	Phase   string `json:"phase"`
}

type result struct {
	timereview.Status
	Phase    string `json:"phase"`
	Delivery string `json:"delivery"`
}

func readFixture() (fixture, error) {
	var input fixture
	info, err := os.Lstat(fixtureFile)
	if err != nil || !info.Mode().IsRegular() || info.Mode().Perm()&0o077 != 0 || info.Size() > 4096 {
		return input, errors.New("invalid private TimeReview fixture")
	}
	file, err := os.Open(fixtureFile)
	if err != nil {
		return input, err
	}
	defer file.Close()
	decoder := json.NewDecoder(io.LimitReader(file, 4097))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&input); err != nil || decoder.Decode(new(any)) != io.EOF {
		return input, errors.New("invalid TimeReview fixture data")
	}
	if input.Phase != "collect" && input.Phase != "replay" {
		return input, errors.New("invalid TimeReview fixture phase")
	}
	return input, nil
}

func run(ctx context.Context) (output result, runErr error) {
	root, err := os.Getwd()
	if err != nil {
		return output, err
	}
	input, err := readFixture()
	if err != nil {
		return output, err
	}
	occurred := time.Date(2026, time.December, 3, 23, 59, 0, 125_000_000, time.FixedZone("UTC+08", 8*3600))
	now := occurred.Add(-time.Second)
	owner, err := timereview.Open(ctx, timereview.Options{StateDir: root, Clock: func() time.Time { return now }})
	if err != nil {
		return output, err
	}
	defer func() { runErr = errors.Join(runErr, owner.Close()) }()
	if err := owner.Connect(timereview.Session{Backend: input.Backend, Account: 42, Index: 42, Token: "fixture-account-42"}); err != nil {
		return output, err
	}
	before, err := owner.Status()
	if err != nil {
		return output, err
	}
	if input.Phase == "collect" {
		if before.Pending != 0 {
			return output, errors.New("TimeReview collect fixture requires an empty partition")
		}
		owner.Observe(timereview.Observation{AppID: "fixture.Editor", Name: "Editor", Path: "/fixture/Editor.app", PID: 11, Idle: time.Second, Trusted: true})
		now = occurred
		key, err := owner.Report(2*time.Second, true)
		if err != nil || key == "" {
			return output, fmt.Errorf("TimeReview fixture did not enqueue: %w", err)
		}
	} else if before.Pending != 1 {
		return output, errors.New("TimeReview replay fixture requires a single durable row")
	}
	output.Phase, output.Delivery = input.Phase, "complete"
	if err := owner.Flush(); err != nil {
		output.Delivery = "retry"
	}
	output.Status, err = owner.Status()
	return output, err
}

func main() {
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	if len(os.Args) != 2 || os.Args[1] != "fixture" {
		fmt.Fprintln(os.Stderr, "TimeReview core requires the isolated development fixture intent")
		os.Exit(2)
	}
	output, err := run(ctx)
	if err != nil {
		fmt.Fprintln(os.Stderr, "TimeReview fixture failed")
		os.Exit(1)
	}
	if err := json.NewEncoder(os.Stdout).Encode(output); err != nil {
		os.Exit(1)
	}
}
