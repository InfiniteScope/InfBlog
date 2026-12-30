package content

import (
	"context"
	"errors"
	"net/http"
	"os"
	"strings"
	"testing"
)

func TestBulletinOriginPrivacyAndFallback(t *testing.T) {
	dir := t.TempDir()
	e := Entry{ID: "x & 中文", Title: "标题", Summary: "站点摘要", URL: "https://other.example/story"}
	for _, folder := range []string{"feed", "tech"} {
		calls := 0
		c := mockClient(t, dir, func(r *http.Request) (*http.Response, error) {
			calls++
			if r.Method != "GET" || r.URL.Host != "blog.example" || r.URL.Path != "/api/terminal/"+folder ||
				len(r.URL.Query()) != 1 || r.URL.Query().Get("slug") != e.ID || r.Header.Get("X-InfBlog-Offline") != "" ||
				r.Header.Get("X-InfBlog-Reader") != "" || r.Header.Get("Cookie") != "" {
				t.Fatalf("unexpected bulletin request %v %v", r.URL, r.Header)
			}
			switch calls {
			case 1:
				return response(200, `{"kind":"article","content":"正文\n\n\u001b]52;c;Zm9v\u0007\u202e甲\u0003\u001b[31m乙"}`), nil
			case 2:
				return response(200, `{"kind":"summary","content":"动态摘要"}`), nil
			case 3:
				res := response(302, "")
				res.Header.Set("Location", e.URL)
				return res, nil
			case 4:
				return response(503, ""), nil
			case 5:
				return response(200, `{"kind":"unavailable","content":""}`), nil
			default:
				t.Fatalf("unexpected request %d", calls)
				return nil, nil
			}
		})
		for i, want := range []Bulletin{
			{"正文\n\n甲乙", "正文"}, {"动态摘要", "摘要"}, {"站点摘要", "摘要"}, {"站点摘要", "摘要"}, {"站点摘要", "摘要"},
		} {
			got, err := c.Bulletin(t.Context(), folder, e)
			if err != nil || got != want || calls != i+1 {
				t.Fatalf("case %d: %+v %v, requests %d", i, got, err, calls)
			}
		}
		rss := Entry{ID: "rss:legacy", Summary: e.Summary}
		if got, err := c.Bulletin(t.Context(), folder, rss); err != nil || got.Text != e.Summary {
			t.Fatalf("lost legacy summary %+v %v", got, err)
		}
		if files, err := os.ReadDir(dir); err != nil || len(files) != 0 {
			t.Fatal("external bulletin stored on disk")
		}
	}
}

func TestBulletinRejectsInvalidInputs(t *testing.T) {
	calls := 0
	c := mockClient(t, "", func(*http.Request) (*http.Response, error) {
		calls++
		if calls == 1 {
			return response(200, `{"kind":"other","content":"bad"}`), nil
		}
		return response(200, `{"kind":"article","content":"`+strings.Repeat("a", maxBulletinBytes)+`"}`), nil
	})
	for _, tc := range [][2]string{{"friends", "id"}, {"feed", "../id"}, {"tech", ""}, {"feed", "id"}, {"tech", "id"}} {
		if _, err := c.Bulletin(t.Context(), tc[0], Entry{ID: tc[1]}); err == nil {
			t.Fatal("accepted invalid bulletin", tc)
		}
	}
	if calls != 2 {
		t.Fatalf("sent %d requests", calls)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	c.http.Transport = transport(func(r *http.Request) (*http.Response, error) { return nil, r.Context().Err() })
	if _, err := c.Bulletin(ctx, "tech", Entry{ID: "id"}); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
}
