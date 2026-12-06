package timereview

import (
	"fmt"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const (
	idleLimit = 30 * time.Second
	freshness = 3 * time.Second // Three intervals at the legacy one-second observation cadence.
)

// Observation contains app identity only. PID supplies the legacy hwnd field
// on platforms that also use the process ID as their app-level identity.
type Observation struct {
	AppID   string
	Name    string
	Path    string
	PID     uint32
	Idle    time.Duration
	Trusted bool
}

type sampler struct {
	active  Observation
	last    time.Time
	blocked bool
}

func (s *sampler) clear() {
	s.active = Observation{}
	s.blocked = true
}

// The legacy monitor discards a report opportunity following an observation
// gap or invalid observation, even when a fresh candidate has since arrived.
func (s *sampler) observe(now time.Time, o Observation, ignored []string) {
	if !o.Trusted || !validIdle(o.Idle) || strings.TrimSpace(o.AppID) == "" || ignoredApp(o.Name, ignored) {
		s.clear()
		return
	}
	if !s.last.IsZero() && !fresh(now, s.last) {
		s.blocked = true
	}
	s.active, s.last = o, now
}

func (s *sampler) report(now time.Time, idle time.Duration, trusted bool) (Observation, bool) {
	if !trusted || !validIdle(idle) {
		s.clear()
		return Observation{}, false
	}
	blocked := s.blocked
	s.blocked = false
	if s.active.AppID != "" && !fresh(now, s.last) {
		// An expired snapshot cannot become eligible again after a clock change.
		s.active = Observation{}
	}
	if blocked || s.active.AppID == "" {
		return Observation{}, false
	}
	return s.active, true
}

func validIdle(idle time.Duration) bool { return idle >= 0 && idle < idleLimit }

func fresh(now, then time.Time) bool {
	wall := now.Round(0).Sub(then.Round(0))
	elapsed := now.Sub(then)
	return wall >= 0 && wall <= freshness && elapsed >= 0 && elapsed <= freshness
}

func ignoredApp(name string, ignored []string) bool {
	name = strings.ToLower(strings.TrimSpace(name))
	for _, app := range ignored {
		app = strings.ToLower(strings.TrimSpace(app))
		if app != "" && strings.Contains(name, app) {
			return true
		}
	}
	return false
}

// Preserve the old activity POST contract, including the index within the
// wall-clock key and milliseconds from the same instant. Title is always empty
// in the application-only slice.
func activityForm(active Observation, session Session, now time.Time) string {
	return url.Values{
		"from": {"1"}, "title": {""}, "hwnd": {strconv.FormatUint(uint64(active.PID), 10)},
		"name": {active.Name}, "path": {active.Path}, "userId": {strconv.FormatInt(session.Account, 10)},
		"createTime": {fmt.Sprintf("%s.%03d%03d", now.Format("2006-01-02 15:04:05"), session.Index, now.Nanosecond()/1000000)},
		"timestamp":  {strconv.FormatInt(now.UnixMilli(), 10)}, "duration": {"1"}, "app": {"0"},
	}.Encode()
}
