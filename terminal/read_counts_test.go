package main

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"infblog/terminal/internal/content"
)

func TestPlainReaderCountsOnlyOnlineArticles(t *testing.T) {
	var events atomic.Int32
	var offline atomic.Bool
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "POST" {
			if r.URL.Path != "/api/terminal/view" || r.URL.RawQuery != "" || r.Header.Get("X-InfBlog-Reader") != "" {
				t.Error("unexpected native reporting destination or credential")
			}
			events.Add(1)
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if offline.Load() {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Query().Get("slug") {
		case "文章":
			fmt.Fprint(w, `{"content":"在线正文"}`)
		case "omitted":
			fmt.Fprint(w, `{"content":"请在原页面查看此内容。"}`)
		default:
			fmt.Fprint(w, `[{"id":"文章","title":"标题","url":"/blog/1"},{"id":"omitted","title":"省略","url":"/blog/2"}]`)
		}
	}))
	defer api.Close()
	c, err := content.New(api.URL, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	open := func(loc location) {
		t.Helper()
		if err := textView(t.Context(), io.Discard, c, loc); err != nil {
			t.Fatal(err)
		}
	}
	open(location{folder: "posts"})
	open(location{folder: "posts", filter: "标题"})
	open(location{folder: "updates", slug: "文章"})
	open(location{folder: "posts", slug: "omitted"})
	if events.Load() != 0 {
		t.Fatal("counted a list, search, update or fallback")
	}
	open(location{folder: "posts", slug: "文章"})
	open(location{folder: "docs", slug: "文章"})
	if events.Load() != 2 {
		t.Fatal("missing plain-text read")
	}
	offline.Store(true)
	open(location{folder: "posts", slug: "文章"})
	if events.Load() != 2 {
		t.Fatal("counted a cached read")
	}
}
