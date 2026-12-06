//go:build (darwin || linux) && timereview_fixture

package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"flag"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"opendesk/apps/timereview/native/session"
	"opendesk/internal/timereview"
)

func runOwner(ctx context.Context, cfg config) error { return serve(ctx, cfg) }

const isolated = true
const samplePeriod = 20 * time.Millisecond

type fixtureTick struct {
	At                time.Time
	AppID, Name, Path string
	PID               uint32
	IdleMS            *int64
	Trusted           bool
	ReportIdleMS      *int64
	Icon              bool `json:"icon"`
}
type sampleSource struct {
	dir, path string
	tick      fixtureTick
}

func newSampleSource(root string) (*sampleSource, error) {
	dir := filepath.Join(root, "fixture-ticks")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	return &sampleSource{dir: dir}, nil
}
func (s *sampleSource) now() time.Time       { return s.tick.At }
func (*sampleSource) firstReport() time.Time { return time.Time{} }
func (s *sampleSource) advance() (bool, error) {
	entries, err := os.ReadDir(s.dir)
	if err != nil {
		return false, err
	}
	for _, entry := range entries {
		if filepath.Ext(entry.Name()) != ".json" {
			continue
		}
		if !entry.Type().IsRegular() {
			return false, errors.New("invalid fixture tick file")
		}
		s.path = filepath.Join(s.dir, entry.Name())
		data, err := os.ReadFile(s.path)
		if err != nil {
			return false, err
		}
		var tick fixtureTick
		if json.Unmarshal(data, &tick) != nil || tick.At.IsZero() || tick.IdleMS == nil {
			return false, errors.New("invalid fixture tick")
		}
		s.tick = tick
		return true, nil
	}
	return false, nil
}
func (s *sampleSource) complete() error {
	return os.Rename(s.path, strings.TrimSuffix(s.path, ".json")+".done")
}
func (s *sampleSource) observe() timereview.Observation {
	t := s.tick
	return timereview.Observation{AppID: t.AppID, Name: t.Name, Path: t.Path, PID: t.PID, Idle: time.Duration(*t.IdleMS) * time.Millisecond, Trusted: t.Trusted}
}
func (s *sampleSource) iconLoader() timereview.IconLoader {
	if !s.tick.Icon {
		return nil
	}
	return fixtureIcon
}

func fixtureIcon(context.Context, timereview.Observation) ([]byte, error) {
	// One red pixel in PNG format, with no dependency on the desktop or path.
	return base64.StdEncoding.DecodeString("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC")
}

func (s *sampleSource) reportIdle() (time.Duration, bool) {
	idle := s.tick.IdleMS
	if s.tick.ReportIdleMS != nil {
		idle = s.tick.ReportIdleMS
	}
	return time.Duration(*idle) * time.Millisecond, s.tick.Trusted
}
func sourceFlags(fs *flag.FlagSet, cfg *config) {
	fs.BoolVar(&cfg.captureURLs, "capture-urls", false, "capture isolated browser requests in the profile instead of opening a browser")
}
func configureSession(cfg config, opts *session.Options) error {
	data, err := os.ReadFile(filepath.Join(cfg.root, "profile.json"))
	if err != nil {
		return err
	}
	var p map[string]string
	if json.Unmarshal(data, &p) != nil {
		return errors.New("invalid fixture profile")
	}
	for _, key := range []string{"ActionBase", "ActionBase_LOGIN", "ActionBaseWWW", "ActionDashboard"} {
		u, err := url.Parse(p[key])
		if err != nil || u.User != nil || (u.Scheme != "http" && u.Scheme != "https") {
			return errors.New("fixture endpoints must be literal loopback URLs")
		}
		addr, err := netip.ParseAddr(u.Hostname())
		if err != nil || !addr.IsLoopback() || addr.Zone() != "" {
			return errors.New("fixture endpoints must be literal loopback URLs")
		}
	}
	opts.Store, err = session.NewFixtureStore(cfg.root)
	if err != nil {
		return err
	}
	// App Mode passes the production serve arguments. The fixture profile can opt in, too.
	if cfg.captureURLs || p["CaptureURLs"] == "true" {
		opts.OpenURL = func(ctx context.Context, target string) error {
			if err := ctx.Err(); err != nil {
				return err
			}
			f, err := os.OpenFile(filepath.Join(cfg.root, "fixture-urls.ndjson"), os.O_WRONLY|os.O_CREATE|os.O_APPEND, 0600)
			if err != nil {
				return err
			}
			err = json.NewEncoder(f).Encode(struct {
				URL string `json:"url"`
			}{target})
			return errors.Join(err, f.Close())
		}
	}
	return nil
}
