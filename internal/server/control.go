package server

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/subtle"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/netip"
	"os"
	"sync"
	"time"
)

// The owner file pins a fresh server certificate. A process that later binds
// the same port must never receive the credential from a stale file.
type credential struct {
	Address     string
	Certificate []byte
	Token       string
}

type control struct {
	mu    sync.Mutex
	file  string
	key   credential
	until time.Time
}

func (c *control) listen() (net.Listener, error) {
	public, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return nil, err
	}

	now := time.Now()
	c.until = now.Add(24 * time.Hour)
	cert := &x509.Certificate{
		NotBefore: now.Add(-time.Minute), NotAfter: c.until,
		IPAddresses: []net.IP{net.IPv4(127, 0, 0, 1)},
		KeyUsage:    x509.KeyUsageDigitalSignature,
		ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
	}

	der, err := x509.CreateCertificate(rand.Reader, cert, cert, public, private)
	if err != nil {
		return nil, err
	}

	listener, err := tls.Listen("tcp4", "127.0.0.1:0", &tls.Config{
		MinVersion:   tls.VersionTLS13,
		Certificates: []tls.Certificate{{Certificate: [][]byte{der}, PrivateKey: private}},
	})
	if err != nil {
		return nil, err
	}

	c.key = credential{Address: listener.Addr().String(), Certificate: der}
	if err := c.rotate(); err != nil {
		return nil, errors.Join(err, listener.Close())
	}

	return listener, nil
}

// Caller holds mu once the listener starts serving.
func (c *control) rotate() error {
	next := c.key
	next.Token = rand.Text()

	data, err := json.Marshal(next)
	if err != nil {
		return err
	}

	if err := os.WriteFile(c.file+".new", data, 0o600); err != nil {
		return err
	}

	if err := os.Rename(c.file+".new", c.file); err != nil {
		return err
	}

	c.key = next

	return nil
}

func (c *control) handler(a *access) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /status", a.status)
	mux.HandleFunc("POST /approve/{code}", a.approval(metadataOnly))

	if a.project.Records != nil {
		mux.HandleFunc("POST /approve-records/{code}", a.approval(readRecords))

		if !a.project.Headless {
			mux.HandleFunc("POST /approve-questions/{code}", a.approval(manageQuestions))
		}

		if a.project.Search != nil && !a.project.Headless {
			mux.HandleFunc("POST /approve-library/{code}", a.approval(readLibrary))
		}
	}

	if a.project.canvasBrowser() {
		mux.HandleFunc("POST /approve-canvas/{code}", a.approval(editCanvas))
		mux.HandleFunc("POST /approve-links/{code}", a.approval(promoteLinks))
		mux.HandleFunc("POST /approve-manage-links/{code}", a.approval(manageLinks))
	}

	mux.HandleFunc("POST /revoke", func(w http.ResponseWriter, _ *http.Request) {
		a.revoke()

		if err := c.rotate(); err != nil {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}

		w.WriteHeader(http.StatusNoContent)
	})

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Connection", "close")
		w.Header().Set("Cache-Control", "no-store")

		if r.Method == http.MethodPost && c.operation(a, w, r) {
			return
		}

		c.mu.Lock()
		defer c.mu.Unlock()

		if !c.permits(a, r) {
			w.WriteHeader(http.StatusForbidden)
			return
		}

		mux.ServeHTTP(w, r)
	})
}

func authorized(headers []string, token string) bool {
	return token != "" && len(headers) == 1 && subtle.ConstantTimeCompare([]byte(headers[0]), []byte("Bearer "+token)) == 1
}

func (c *control) permits(a *access, r *http.Request) bool {
	return r.Host == c.key.Address && len(r.Header.Values("Origin")) == 0 && a.now().Before(c.until) && authorized(r.Header.Values("Authorization"), c.key.Token)
}

// OwnerRequest connects directly to the pinned loopback listener without
// using proxy settings, following redirects or accepting system roots.
func OwnerRequest(ctx context.Context, file, method, path string) (*http.Response, error) {
	return ownerRequest(ctx, file, method, path, nil)
}

func ownerRequest(ctx context.Context, file, method, path string, body io.Reader) (*http.Response, error) {
	info, err := os.Lstat(file)
	if err != nil || !info.Mode().IsRegular() || info.Mode().Perm()&0o077 != 0 || info.Size() > 8192 {
		return nil, errors.New("expected private owner file")
	}

	data, err := os.ReadFile(file)
	if err != nil {
		return nil, err
	}

	var key credential
	if err := json.Unmarshal(data, &key); err != nil {
		return nil, err
	}

	addr, err := netip.ParseAddrPort(key.Address)
	if err != nil || addr.Addr() != netip.MustParseAddr("127.0.0.1") {
		return nil, errors.New("invalid owner address")
	}

	cert, err := x509.ParseCertificate(key.Certificate)
	if err != nil {
		return nil, err
	}

	roots := x509.NewCertPool()
	roots.AddCert(cert)
	transport := &http.Transport{DisableKeepAlives: true, TLSClientConfig: &tls.Config{RootCAs: roots, MinVersion: tls.VersionTLS13}}

	req, err := http.NewRequestWithContext(ctx, method, "https://"+addr.String()+path, body)
	if err != nil {
		return nil, err
	}

	if path == importPath {
		req.Header.Set("Content-Type", "application/octet-stream")
	} else if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}

	req.Header.Set("Authorization", "Bearer "+key.Token)

	return transport.RoundTrip(req)
}

// These operations manage their own credential checks. Reading a request body
// under the owner lock would let a slow client block revocation.
func (c *control) operation(a *access, w http.ResponseWriter, r *http.Request) bool {
	switch {
	case r.URL.Path == questionPath && a.project.Records != nil:
		c.ownerQuestions(a, w, r)
	case r.URL.Path == canvasPath && a.project.Canvases != nil:
		c.ownerCanvas(a, w, r)
	case r.URL.Path == importPath && a.project.Imports != nil:
		c.receive(a, w, r)
	case r.URL.Path == "/api/v1" && a.project.Records != nil:
		c.ownerRecords(a, w, r)
	default:
		return c.ownerLibrary(a, w, r)
	}

	return true
}

func (c *control) ownerLibrary(a *access, w http.ResponseWriter, r *http.Request) bool {
	allowed := func() bool { return c.granted(a, r) }

	switch {
	case r.URL.Path == imagePath && a.project.Images != nil:
		a.image(w, r, allowed)
	case r.URL.Path == passagePath && a.project.Search != nil:
		a.passage(w, r, allowed)
	case r.URL.Path == sourcesPath && a.project.Search != nil:
		a.sources(w, r, allowed)
	case r.URL.Path == searchPath && a.project.Search != nil:
		a.search(w, r, allowed, true)
	default:
		return false
	}

	return true
}
