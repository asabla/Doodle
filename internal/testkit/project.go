// Package testkit provides per-test inputs for Doodle adapters.
// Inject only the functions under test. Never change process-wide defaults.
package testkit

import (
	"errors"
	"fmt"
	"net/http"
	"sync"
	"testing"
	"time"
)

// Project owns a temporary directory, a UTC clock and a repeatable ID sequence.
type Project struct {
	Dir      string
	mu       sync.Mutex
	now      time.Time
	seed     uint64
	sequence uint64
}

func New(t testing.TB, start time.Time, seed uint64) *Project {
	t.Helper()
	return &Project{Dir: t.TempDir(), now: start.UTC(), seed: seed}
}

func (p *Project) Now() time.Time {
	p.mu.Lock()
	defer p.mu.Unlock()

	return p.now
}

func (p *Project) Advance(d time.Duration) {
	p.mu.Lock()
	defer p.mu.Unlock()

	p.now = p.now.Add(d)
}

func (p *Project) NextID() string {
	p.mu.Lock()
	defer p.mu.Unlock()

	p.sequence++

	return fmt.Sprintf("test-%d-%d", p.seed, p.sequence)
}

var ErrNetwork = errors.New("HTTP disabled in this test")

type offline struct{}

func (offline) RoundTrip(*http.Request) (*http.Response, error) {
	return nil, ErrNetwork
}

// OfflineClient rejects every request before DNS, including requests to loopback.
func OfflineClient() *http.Client {
	return &http.Client{Transport: offline{}}
}
