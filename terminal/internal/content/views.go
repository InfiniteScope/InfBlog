package content

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const readerOrigin = "http://127.0.0.1:3000/"

// This transport is independent of the GET client. It has no cookie jar,
// proxy, redirect following, offline cache or credentials from the visitor.
var viewHTTP = &http.Client{
	Transport: &http.Transport{
		MaxConnsPerHost: 8, IdleConnTimeout: 30 * time.Second,
		MaxResponseHeaderBytes: 16 << 10, DisableCompression: true,
	},
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

type viewTarget struct {
	endpoint string
	key      string
	client   *http.Client
}

func nativeViews(base *url.URL) *viewTarget {
	ip, err := netip.ParseAddr(base.Hostname())
	local := err == nil && ip.IsLoopback() && ip.Zone() == "" && base.EscapedPath() == "/"
	if !local && base.String() != "https://infinitescope.site/" {
		return nil
	}
	return &viewTarget{endpoint: base.JoinPath("api/terminal/view").String(), client: viewHTTP}
}

// ForSSH deliberately drops native reporting. Only the fixed local blog may
// receive the service credential, and only on the dedicated POST endpoint.
func (c *Client) ForSSH(keyPath string) (*Client, error) {
	reader := &Client{base: c.base, linkBase: c.linkBase, http: c.http, cache: c.cache}
	if keyPath == "" {
		return reader, nil
	}
	if c.base.String() != readerOrigin || !filepath.IsAbs(keyPath) {
		return nil, errors.New("阅读计数需要本机 http://127.0.0.1:3000 和凭据文件的绝对路径")
	}
	invalid := errors.New("无法读取有效的阅读计数凭据")
	info, err := os.Lstat(keyPath)
	if err != nil || !info.Mode().IsRegular() || info.Size() < 64 || info.Size() > 66 {
		return nil, invalid
	}
	f, err := os.Open(keyPath)
	if err != nil {
		return nil, invalid
	}
	defer f.Close()
	raw, err := io.ReadAll(io.LimitReader(f, 67))
	if err != nil {
		return nil, invalid
	}
	key := strings.TrimSuffix(strings.TrimSuffix(string(raw), "\n"), "\r")
	if _, err = hex.DecodeString(key); err != nil || len(key) != 64 {
		return nil, invalid
	}
	reader.views = &viewTarget{endpoint: readerOrigin + "api/terminal/view", key: key, client: viewHTTP}
	return reader, nil
}

// ReadSession belongs to one UI, across all of its tabs and panes.
// No identifiers or article selections persist beyond a session.
type ReadSession struct {
	target *viewTarget
	mu     sync.Mutex
	seen   map[string]struct{}
	active int
	wg     sync.WaitGroup
}

func (c *Client) NewReadSession() *ReadSession {
	if c == nil || c.views == nil {
		return nil
	}
	return &ReadSession{target: c.views, seen: make(map[string]struct{})}
}

// Record is called only after a successful online read. Never block navigation
// on reporting or allocate unbounded work during bursts of article switches.
func (s *ReadSession) Record(ctx context.Context, folder, slug string) {
	if s == nil || ctx.Err() != nil || (folder != "posts" && folder != "docs") ||
		!validID(slug) || strings.HasPrefix(slug, "rss:") {
		return
	}
	id := folder + "/" + slug
	s.mu.Lock()
	if _, ok := s.seen[id]; ok || len(s.seen) >= 2048 || s.active >= 4 {
		s.mu.Unlock()
		return
	}
	s.seen[id] = struct{}{}
	s.active++
	s.mu.Unlock()
	s.wg.Go(func() {
		defer func() {
			s.mu.Lock()
			s.active--
			s.mu.Unlock()
		}()
		s.target.report(ctx, folder, slug)
	})
}

// Wait is only needed when exiting a plain-text command, after the last Record.
func (s *ReadSession) Wait() {
	if s != nil {
		s.wg.Wait()
	}
}

func (v *viewTarget) report(parent context.Context, folder, slug string) {
	ctx, cancel := context.WithTimeout(parent, 1200*time.Millisecond)
	defer cancel()
	source := "native"
	if v.key != "" {
		source = "ssh"
	}
	var random [16]byte
	rand.Read(random[:])
	body, err := json.Marshal(map[string]string{
		"folder": folder, "slug": slug, "source": source, "eventId": hex.EncodeToString(random[:]),
	})
	if err != nil {
		return
	}
	// A transient error may occur after the server has already counted the
	// article. Retry once with exactly the same event ID and no fresh budget.
	for attempt := range 2 {
		if attempt != 0 {
			select {
			case <-ctx.Done():
				return
			case <-time.After(80 * time.Millisecond):
			}
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, v.endpoint, bytes.NewReader(body))
		if err != nil {
			return
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("User-Agent", "")
		if v.key != "" {
			req.Header.Set("X-InfBlog-Reader", v.key)
		}
		res, err := v.client.Do(req)
		if err == nil {
			res.Body.Close()
			if res.StatusCode < 500 { // Includes 204, 202 and permanent failures.
				return
			}
		}
	}
}
