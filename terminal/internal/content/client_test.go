package content

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type transport func(*http.Request) (*http.Response, error)

func (f transport) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}

func mockClient(t *testing.T, cacheDir string, send transport) *Client {
	t.Helper()
	c, err := New("https://blog.example", cacheDir)
	if err != nil {
		t.Fatal(err)
	}
	c.http.Transport = send
	return c
}

func response(code int, body string) *http.Response {
	return &http.Response{StatusCode: code, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body))}
}

func TestSixDirectoriesAndUnicode(t *testing.T) {
	const id = "教程 C++ & 栈"
	const sample = `[{"id":"教程 C++ & 栈","title":"书\u001b[31m名\u001b[0m\u202e","tags":["技术\u0007"],"summary":"甲\n乙","url":"%s"},
        {"id":"2","title":"invalid","url":"file:///tmp/foo"},{"id":"3","url":"//elsewhere.example","title":"bad"}]`
	for _, dir := range []string{"posts", "updates", "docs", "friends", "feed", "tech"} {
		c := mockClient(t, "", func(r *http.Request) (*http.Response, error) {
			if r.Method != "GET" || r.URL.Host != "blog.example" || r.URL.Path != "/api/terminal/"+dir {
				t.Fatalf("unexpected request %s %s", r.Method, r.URL)
			}
			if r.URL.RawQuery != "" {
				if len(r.URL.Query()) != 1 || r.URL.Query().Get("slug") != id || !hasBody(dir) {
					t.Fatal(r.URL)
				}
				return response(200, `{"content":"示例\r\n\u001b]52;c;Zm9v\u0007正文"}`), nil
			}
			link := "https://elsewhere.example/article"
			if hasBody(dir) {
				link = "/article"
			}
			return response(200, fmt.Sprintf(sample, link)), nil
		})
		list, off, err := c.Index(t.Context(), dir)
		if err != nil || off || len(list) != 1 {
			t.Fatalf("%s %v %v", dir, err, list)
		}
		item := list[0]
		if item.ID != id || item.Title != "书名" || item.Tags[0] != "技术" || item.Summary != "甲 乙" || !strings.HasPrefix(item.URL, "https://") {
			t.Fatal(item)
		}
		body, off, err := c.Body(t.Context(), dir, item.ID)
		if hasBody(dir) {
			if off || err != nil || body != "示例\n正文" {
				t.Fatalf("%s %q %v", dir, body, err)
			}
		} else if err == nil {
			t.Fatal("unexpected external fetch")
		}
	}
}

func TestRejectInvalidRequests(t *testing.T) {
	for _, addr := range []string{"", "file:///tmp", "https://user:pass@blog.example", "https://blog.example?variant=1"} {
		if _, err := New(addr, ""); err == nil {
			t.Fatal("accepted invalid origin")
		}
	}
	c := mockClient(t, "", func(*http.Request) (*http.Response, error) { t.Fatal("sent invalid request"); return nil, nil })
	for _, s := range []string{"", "..", "../../admin", "bad\\slug", "\r\n", "\x1b[0m"} {
		if _, _, err := c.Index(t.Context(), s); err == nil {
			t.Fatal("invalid directory")
		}
		if _, _, err := c.Body(t.Context(), "posts", s); err == nil {
			t.Fatal("invalid slug")
		}
	}
}

func TestPublicBaseValidation(t *testing.T) {
	for _, raw := range []string{
		"http://example.org", "https:example.org", "https://", "https://:443", "//example.org",
		"https://user:pass@example.org", "https://@example.org", "https://example.org/a",
		"https://example.org//", "https://example.org/%2f", "https://example.org?key=x",
		"https://example.org/?", "https://example.org/#", "https://example.org#one",
		"https://example.org:", "https://example.org:0", "https://example.org:65536",
		"https://example..org", "https://[example.org]", "https://a\\b.org", "https://bad\n.example.org",
	} {
		if _, err := NewWithPublicBase("http://127.0.0.1:3000", "", raw); err == nil {
			t.Errorf("accepted %q", raw)
		}
	}
	for _, raw := range []string{"https://example.org", "https://例子.测试/", "https://example.org:8443/", "https://[2001:db8::1]"} {
		if _, err := publicOrigin(raw); err != nil {
			t.Errorf("rejected %q: %v", raw, err)
		}
	}
}

func TestPublicBaseOnlyChangesRelativeLinks(t *testing.T) {
	const internal = "http://127.0.0.1:3000"
	const public = "https://infinitescope.site"
	c, err := NewWithPublicBase(internal, "", public+"/")
	if err != nil {
		t.Fatal(err)
	}
	requests := 0
	c.http.Transport = transport(func(r *http.Request) (*http.Response, error) {
		requests++
		if r.URL.Scheme+"://"+r.URL.Host != internal {
			t.Fatalf("unexpected destination %s", r.URL)
		}
		switch r.URL.RequestURI() {
		case "/api/terminal/docs":
			return response(200, `[{"id":"doc","title":"文档","url":"/docs/%E5%9B%BE","private":"hidden"}]`), nil
		case "/api/terminal/docs?slug=doc":
			return response(200, `{"content":"![图](/images/one.png)","raw":"hidden"}`), nil
		case "/images/one.png", "/api/terminal/posts":
			return response(404, ""), nil
		case "/api/terminal/friends":
			return response(200, `[{"id":"example","title":"友链","url":"https://friend.example/blog"}]`), nil
		default:
			t.Fatalf("unexpected request %s", r.URL)
			return nil, nil
		}
	})
	rows, _, err := c.Index(t.Context(), "docs")
	if err != nil || len(rows) != 1 || rows[0].URL != public+"/docs/%E5%9B%BE" || rows[0].Summary != "" {
		t.Fatalf("document: %+v %v", rows, err)
	}
	md, _, err := c.Body(t.Context(), "docs", rows[0].ID)
	if err != nil || md != "![图](/images/one.png)" {
		t.Fatalf("body: %q %v", md, err)
	}
	if _, err := c.Image(t.Context(), FirstImage(md)); err == nil {
		t.Fatal("missing image returned")
	}
	friends, _, err := c.Index(t.Context(), "friends")
	if err != nil || len(friends) != 1 || friends[0].URL != "https://friend.example/blog" {
		t.Fatalf("friends: %+v %v", friends, err)
	}
	if _, _, err := c.Index(t.Context(), "posts"); err != statusError(404) || requests != 5 {
		t.Fatal("unexpected RSS fallback", err, requests)
	}
}

func TestOfflineRefreshAndDeletion(t *testing.T) {
	dir := t.TempDir()
	status := 200
	payload := `{"content":"旧版"}`
	send := func(r *http.Request) (*http.Response, error) {
		if r.Context().Err() != nil {
			return nil, r.Context().Err()
		}
		if status == 0 {
			return nil, errors.New("not connected")
		}
		return response(status, payload), nil
	}
	check := func(code int, want string, offline bool) {
		t.Helper()
		status = code
		c := mockClient(t, dir, send)
		got, off, err := c.Body(t.Context(), "docs", "章节")
		if (err != nil) != (want == "") || got != want || off != offline {
			t.Fatalf("status %d got %q (%t), err %v", code, got, off, err)
		}
	}
	check(200, "旧版", false)
	check(0, "旧版", true)
	check(503, "旧版", true)
	payload = `{"content":"新版"}`
	check(200, "新版", false)
	payload = `{"html":true}`
	check(200, "", false)
	check(503, "新版", true)
	c := mockClient(t, dir, send)
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, off, err := c.Body(ctx, "docs", "章节"); off || !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	check(404, "", false)
	check(0, "", false)
}

func TestConcurrentCachePublication(t *testing.T) {
	c := newCache(t.TempDir())
	old, newer := c.begin("same"), c.begin("same")
	newer.save([]byte("fresh"))
	newer.finish()
	old.save([]byte("stale"))
	old.purge()
	old.finish()
	if string(old.load()) != "fresh" || len(c.pending) > 0 {
		t.Fatal("out-of-order response changed the current cache")
	}
}

func TestReadAndCacheLimits(t *testing.T) {
	if _, err := readLimited(strings.NewReader(strings.Repeat("x", maxResponse+1))); err == nil {
		t.Fatal("oversized response")
	}
	c := newCache(t.TempDir())
	ticket := c.begin("test")
	ticket.save([]byte("a"))
	ticket.finish()
	protected := filepath.Join(c.dir, "keep.json")
	if err := os.WriteFile(protected, []byte("keep"), 0600); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < maxCacheFiles; i++ {
		if err := os.WriteFile(filepath.Join(c.dir, fmt.Sprintf("%064x.json", i)), []byte("x"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	c.trim()
	files, err := os.ReadDir(c.dir)
	if err != nil || len(files) != maxCacheFiles+1 {
		t.Fatal(err, len(files))
	}
	if _, err := os.Stat(protected); err != nil {
		t.Fatal(err)
	}
}
