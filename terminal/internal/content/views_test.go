package content

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"testing"
)

func TestReadSessionIdentityAndRetry(t *testing.T) {
	c, err := New("https://infinitescope.site/", "")
	if err != nil {
		t.Fatal(err)
	}
	const slug = "教程 C++ 与栈"
	var mu sync.Mutex
	counts := make(map[string]int)
	byFolder := make(map[string]int)
	var postIDs []string
	pattern := regexp.MustCompile("^[0-9a-f]{32}$")
	c.views.client = &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
		mu.Lock()
		defer mu.Unlock()
		if r.Method != "POST" || r.URL.String() != "https://infinitescope.site/api/terminal/view" ||
			r.Header.Get("Content-Type") != "application/json" || len(r.Header) != 2 || r.UserAgent() != "" {
			t.Error("unexpected request metadata")
		}
		var event map[string]string
		if json.NewDecoder(r.Body).Decode(&event) != nil || len(event) != 4 || event["slug"] != slug ||
			event["source"] != "native" || !pattern.MatchString(event["eventId"]) {
			t.Error("unexpected event fields")
		}
		counts[event["eventId"]]++
		byFolder[event["folder"]]++
		if event["folder"] == "posts" {
			postIDs = append(postIDs, event["eventId"])
			if byFolder["posts"] == 1 {
				return response(503, ""), nil
			}
			return response(202, ""), nil
		}
		return response(204, ""), nil
	})}
	s := c.NewReadSession()
	var requests sync.WaitGroup
	for range 48 {
		requests.Go(func() {
			s.Record(t.Context(), "posts", slug)
			s.Record(t.Context(), "docs", slug)
		})
	}
	requests.Wait()
	s.Wait()
	s.Record(t.Context(), "posts", slug)
	s.Record(t.Context(), "posts", "rss:"+slug)
	s.Record(t.Context(), "updates", slug)
	s.Record(t.Context(), "posts", "a/b")
	s.Wait()
	other := c.NewReadSession()
	other.Record(t.Context(), "posts", slug)
	other.Wait()
	if len(counts) != 3 || byFolder["posts"] != 3 || byFolder["docs"] != 1 {
		t.Fatal("expected distinct session and directory IDs with one idempotent retry")
	}
	if postIDs[0] != postIDs[1] || postIDs[0] == postIDs[2] {
		t.Fatal("retry and separate session had incorrect identities")
	}
}

func TestReadSessionCancellation(t *testing.T) {
	c, err := New("http://127.0.0.1:3287", "")
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	started := make(chan struct{})
	c.views.client = &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
		defer r.Body.Close()
		close(started)
		<-r.Context().Done()
		return nil, r.Context().Err()
	})}
	s := c.NewReadSession()
	s.Record(ctx, "posts", "文章")
	<-started
	cancel()
	s.Wait()
	s.Record(ctx, "docs", "文档")
	s.Wait()
}

func TestReportingRestrictedToFirstPartyAndLoopback(t *testing.T) {
	for _, base := range []string{
		"http://infinitescope.site", "https://blog.example", "https://infinitescope.site:8443",
		"http://127.0.0.1:3000/other", "http://localhost:3000", "http://192.0.2.1",
	} {
		c, err := New(base, "")
		if err != nil || c.NewReadSession() != nil {
			t.Errorf("unexpected native reporting for %q", base)
		}
	}
	var empty *Client
	empty.NewReadSession().Record(t.Context(), "posts", "example")
}

func TestReadSessionSSHKeyScopeAndRedirects(t *testing.T) {
	tmp := t.TempDir()
	path := filepath.Join(tmp, "reader.key")
	key := strings.Repeat("ab", 32)
	write := func(value string) {
		t.Helper()
		if err := os.WriteFile(path, []byte(value), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write(key + "\n")
	for _, base := range []string{"https://infinitescope.site", "http://127.0.0.1:3333", "http://192.0.2.1", "http://localhost:3000"} {
		c, err := New(base, "")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := c.ForSSH(path); err == nil {
			t.Error("accepted credential for a different origin")
		}
	}
	c, err := NewWithPublicBase(readerOrigin, "", "https://infinitescope.site/")
	if err != nil {
		t.Fatal(err)
	}
	unconfigured, err := c.ForSSH("")
	if err != nil || unconfigured.NewReadSession() != nil {
		t.Fatal("unconfigured SSH service must never report as native")
	}
	if _, err := c.ForSSH("reader.key"); err == nil {
		t.Fatal("accepted a relative key path")
	}
	reader, err := c.ForSSH(path)
	if err != nil || c.views.key != "" {
		t.Fatal("failed to isolate the local service identity")
	}
	var attempts int
	testHTTP := *reader.views.client
	testHTTP.Transport = transport(func(r *http.Request) (*http.Response, error) {
		attempts++
		if attempts != 1 || r.URL.String() != readerOrigin+"api/terminal/view" || r.Header.Get("X-InfBlog-Reader") != key {
			t.Error("credential scope or redirect policy violated")
		}
		var event map[string]string
		if json.NewDecoder(r.Body).Decode(&event) != nil || event["source"] != "ssh" || len(event) != 4 {
			t.Error("invalid SSH event")
		}
		res := response(307, "")
		res.Header.Set("Location", "https://other.example/")
		return res, nil
	})
	reader.views.client = &testHTTP
	s := reader.NewReadSession()
	s.Record(t.Context(), "docs", "指南")
	s.Wait()
	if attempts != 1 {
		t.Fatal("expected one local SSH request")
	}
	for _, invalid := range []string{key[:63], key + "0", strings.Repeat("x", 64), key + "\n\n"} {
		write(invalid)
		if _, err := c.ForSSH(path); err == nil || strings.Contains(err.Error(), invalid) {
			t.Error("expected a generic credential error")
		}
	}
}
