package main

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"charm.land/ssh"
	"github.com/charmbracelet/x/ansi"
	gossh "golang.org/x/crypto/ssh"

	"infblog/terminal/internal/content"
)

// The normal suite opens one temporary local PTY. The optional longer runs
// use either the same synthetic article or posts from the local Next preview.
// The service variant connects to the preview launcher itself.
// INFBLOG_LOOPBACK=fixture|preview go test -v -count=1 -run '^TestReaderLoopback$' .
func TestReaderLoopback(t *testing.T) {
	mode := os.Getenv("INFBLOG_LOOPBACK")
	rounds, sizes := 1, []int{1}
	switch mode {
	case "":
	case "fixture", "preview", "service":
		rounds, sizes = 3, []int{1, 5, 10}
	default:
		t.Fatal("INFBLOG_LOOPBACK must be empty, fixture, preview or service")
	}
	c, slug := loopbackPost(t, mode)
	var active atomic.Int32
	var addr *net.TCPAddr
	cfg := &gossh.ClientConfig{User: "read"}
	if mode == "service" {
		// Use the actual executable only on this machine and pin its dedicated host key.
		pin := os.Getenv("INFBLOG_SERVICE_FINGERPRINT")
		if pin == "" {
			t.Fatal("set INFBLOG_SERVICE_FINGERPRINT to the trusted local fingerprint")
		}
		addr = &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1), Port: 2333}
		cfg.HostKeyCallback = func(_ string, _ net.Addr, key gossh.PublicKey) error {
			if gossh.FingerprintSHA256(key) != pin {
				return fmt.Errorf("reader fingerprint mismatch")
			}
			return nil
		}
	} else {
		srv, err := readerServer(c, filepath.Join(t.TempDir(), "host"), true)
		if err != nil {
			t.Fatal(err)
		}
		// Count handler returns, not just client closes.
		handle := srv.Handler
		srv.Handler = func(s ssh.Session) {
			active.Add(1)
			defer active.Add(-1)
			handle(s)
		}
		ln, err := net.Listen("tcp4", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		defer ln.Close()
		defer srv.Close()
		go srv.Serve(ln)
		addr = ln.Addr().(*net.TCPAddr)
		cfg.HostKeyCallback = gossh.FixedHostKey(srv.HostSigners[0].PublicKey())
	}
	awaitCount := func(t *testing.T, want int) {
		t.Helper()
		if mode == "service" {
			return
		}
		until := time.Now().Add(3 * time.Second)
		for int(active.Load()) != want {
			if time.Now().After(until) {
				t.Fatalf("still %d handlers, want %d", active.Load(), want)
			}
			time.Sleep(10 * time.Millisecond)
		}
	}
	route := "posts/@" + base64.RawURLEncoding.EncodeToString([]byte(slug))
	open := func(busy bool) (*loopbackPTY, error) {
		return openLoopbackPTY(addr, cfg, route, busy)
	}

	var allFirst, allFlow []time.Duration
	var total int
	for round := 1; round <= rounds; round++ {
		for _, n := range sizes {
			t.Run(fmt.Sprintf("round-%d/clients-%d", round, n), func(t *testing.T) {
				total += n
				readers := make([]*loopbackPTY, n)
				var group sync.WaitGroup
				for i := range readers {
					group.Go(func() {
						r, err := open(false)
						if err != nil {
							t.Errorf("reader %d: %v", i, err)
							return
						}
						t.Cleanup(func() { r.Close() })
						readers[i] = r
					})
				}
				group.Wait()
				if t.Failed() {
					t.FailNow()
				}
				awaitCount(t, n)
				first, flow := make([]time.Duration, n), make([]time.Duration, n)
				for i, r := range readers {
					first[i], flow[i] = r.first, r.flow
				}
				if n == 10 {
					excess, err := open(true)
					if err != nil {
						t.Fatal("capacity message:", err)
					}
					excess.Close()
					awaitCount(t, n)
					if mode == "service" {
						// The next round must be able to claim all slots again. Exact slot
						// reclamation timing is measured in the in-process variants only.
						t.Log("busy=1")
					} else {
						start := time.Now()
						readers[0].Close() // transport lost without a clean exit
						awaitCount(t, n-1)
						released := time.Since(start)
						retry, err := open(false)
						if err != nil {
							t.Fatal("reconnect:", err)
						}
						defer retry.Close()
						readers[0] = retry
						awaitCount(t, n)
						t.Logf("busy=1 reconnect=1 slot released in %v recovered in %v", released.Round(time.Millisecond), time.Since(start).Round(time.Millisecond))
					}
				}
				for i, r := range readers {
					group.Go(func() {
						if _, err := io.WriteString(r.in, "\x03"); err != nil {
							t.Errorf("reader %d exit: %v", i, err)
						} else if err := r.session.Wait(); err != nil {
							t.Errorf("reader %d wait: %v", i, err)
						}
						r.Close()
					})
				}
				group.Wait()
				awaitCount(t, 0)
				if !t.Failed() {
					allFirst = append(allFirst, first...)
					allFlow = append(allFlow, flow...)
					t.Logf("ok=%d/%d first=%s through resize=%s", n, n, loopTimes(first), loopTimes(flow))
				}
			})
		}
	}
	if total > 1 && !t.Failed() {
		t.Logf("%s total=%d/%d first=%s through resize=%s", mode, len(allFirst), total, loopTimes(allFirst), loopTimes(allFlow))
	}
}

func loopTimes(d []time.Duration) string {
	slices.Sort(d)
	n := len(d)
	median := (d[(n-1)/2] + d[n/2]) / 2
	p95 := d[(n*95+99)/100-1]
	return fmt.Sprintf("p50:%v p95:%v", median.Round(time.Millisecond), p95.Round(time.Millisecond))
}

func loopbackPost(t *testing.T, mode string) (*content.Client, string) {
	t.Helper()
	origin := "http://127.0.0.1:3287"
	if mode != "preview" && mode != "service" {
		var body strings.Builder
		for i := range 80 {
			fmt.Fprintf(&body, "Paragraph %02d. Testing a long article in the reader. 终端试读。\n\n", i)
		}
		api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			switch {
			case r.URL.Path != "/api/terminal/posts":
				http.NotFound(w, r)
			case r.URL.Query().Get("slug") == "one":
				json.NewEncoder(w).Encode(map[string]string{"content": body.String()})
			default:
				json.NewEncoder(w).Encode([]content.Entry{{ID: "one", Title: "First", URL: "/blog/one"}})
			}
		}))
		t.Cleanup(api.Close)
		origin = api.URL
	}
	c, err := content.New(origin, "")
	if err != nil {
		t.Fatal(err)
	}
	posts, _, err := c.Index(t.Context(), "posts")
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range posts[:min(len(posts), 12)] {
		body, _, err := c.Body(t.Context(), "posts", p.ID)
		if err != nil {
			t.Fatal(err)
		}
		if len(body) >= 3000 && len(body) <= 32<<10 && strings.Count(body, "\n") >= 40 {
			return c, p.ID
		}
	}
	t.Fatal("no multi-page post for loopback test")
	return nil, ""
}

type loopbackPTY struct {
	io.Closer
	session     *gossh.Session
	in          io.WriteCloser
	output      chan string
	first, flow time.Duration
}

// Stdout and stderr can be written from separate goroutines. Consume only
// fresh frames after each action and bound both time and buffered output.
func (r *loopbackPTY) Write(p []byte) (int, error) {
	select {
	case r.output <- string(p):
		return len(p), nil
	default:
		return 0, fmt.Errorf("too much reader output")
	}
}

func (r *loopbackPTY) expect(re *regexp.Regexp) error {
	var data strings.Builder
	timer := time.NewTimer(6 * time.Second)
	defer timer.Stop()
	for data.Len() < 512<<10 {
		select {
		case frame := <-r.output:
			data.WriteString(frame)
			if re.MatchString(ansi.Strip(data.String())) {
				return nil
			}
		case <-timer.C:
			return fmt.Errorf("timed out waiting for %q (%d bytes)", re, data.Len())
		}
	}
	return fmt.Errorf("too much output waiting for %q", re)
}

var (
	loopBusy   = regexp.MustCompile("InfBlog is busy")
	loopReady  = regexp.MustCompile("(?s)READ.*0%")
	loopPage   = regexp.MustCompile("[1-9][0-9]?%")
	loopSplit  = regexp.MustCompile("pane 2/2")
	loopNarrow = regexp.MustCompile("u 地址")
)

func openLoopbackPTY(addr *net.TCPAddr, cfg *gossh.ClientConfig, route string, busy bool) (_ *loopbackPTY, err error) {

	if !addr.IP.Equal(net.IPv4(127, 0, 0, 1)) {
		return nil, fmt.Errorf("reader must be on IPv4 loopback")
	}
	start := time.Now()
	raw, err := net.DialTimeout("tcp4", addr.String(), 3*time.Second)
	if err != nil {
		return nil, err
	}
	defer func() {
		if err != nil {
			raw.Close()
		}
	}()
	raw.SetDeadline(start.Add(30 * time.Second))
	conn, ch, req, err := gossh.NewClientConn(raw, addr.String(), cfg)
	if err != nil {
		return nil, err
	}
	s, err := gossh.NewClient(conn, ch, req).NewSession()
	if err != nil {
		return nil, err
	}
	if err = s.RequestPty("xterm-256color", 28, 120, gossh.TerminalModes{}); err != nil {
		return nil, err
	}
	in, err := s.StdinPipe()
	if err != nil {
		return nil, err
	}
	r := &loopbackPTY{Closer: raw, session: s, in: in, output: make(chan string, 64)}
	s.Stdout, s.Stderr = r, r
	if err = s.Start(route); err != nil {
		return nil, err
	}
	if busy {
		return r, r.expect(loopBusy)
	}
	if err = r.expect(loopReady); err != nil {
		return nil, err
	}
	r.first = time.Since(start)
	for _, step := range []struct {
		key  string
		want *regexp.Regexp
	}{{" ", loopPage}, {"v", loopSplit}} {
		if _, err = io.WriteString(in, step.key); err != nil {
			return nil, err
		}
		if err = r.expect(step.want); err != nil {
			return nil, err
		}
	}
	if err = s.WindowChange(18, 42); err != nil {
		return nil, err
	}
	if err = r.expect(loopNarrow); err != nil {
		return nil, err
	}
	r.flow = time.Since(start)
	return r, nil
}
