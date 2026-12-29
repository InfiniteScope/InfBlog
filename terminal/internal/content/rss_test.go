package content

import (
	"net/http"
	"strings"
	"testing"
)

func TestRSSCompatibilityScope(t *testing.T) {
	const site = "https://infinitescope.site"
	for _, tc := range []struct {
		base, folder string
		status       int
		feed         string
	}{
		{site, "posts", 404, "/feed.xml"},
		{site, "feed", 404, "/friends/feed.xml"},
		{site, "tech", 404, "/digest/feed.xml"},
		{site, "docs", 404, ""},
		{site, "updates", 404, ""},
		{site, "friends", 404, ""},
		{site, "posts", 500, ""},
		{site, "posts", 200, ""},
		{site + "/demo", "posts", 404, ""},
		{site + ".example", "posts", 404, ""},
		{"http://127.0.0.1:3287", "posts", 404, ""},
	} {
		c, err := New(tc.base, "")
		if err != nil {
			t.Fatal(err)
		}
		requests := 0
		c.http.Transport = transport(func(r *http.Request) (*http.Response, error) {
			requests++
			if requests == 1 {
				return response(tc.status, "[]"), nil
			}
			if tc.feed == "" || requests > 2 || r.URL.String() != site+tc.feed {
				t.Fatalf("unexpected URL: %s", r.URL)
			}
			return response(200, `<rss xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel>
			<item><title>文章</title><link>https://infinitescope.site/blog/一</link><pubDate>Tue, 29 Dec 2026 16:10:00 GMT</pubDate>
			<content:encoded><![CDATA[<p>第一段</p><script>skip()</script><pre><code>a &lt; b</code></pre><p>末尾</p>]]></content:encoded></item>
			<item><title>bad</title><link>javascript:x</link></item></channel></rss>`), nil
		})
		items, off, err := c.Index(t.Context(), tc.folder)
		if (err == ErrRSSUnavailable) != (tc.base == site && tc.status == 404 && tc.feed == "") {
			t.Fatal("wrong RSS availability", tc, err)
		}
		if tc.feed == "" {
			if requests != 1 || (tc.status == 200) != (err == nil) {
				t.Fatal(tc, err)
			}
			continue
		}
		if err != nil || off || len(items) != 1 || items[0].Date != "2026-12-30" {
			t.Fatal(tc, items, err)
		}
		if tc.folder == "posts" {
			body, offline, err := c.Body(t.Context(), "posts", items[0].ID)
			if err != nil || offline || strings.Contains(body, "skip") || !strings.Contains(body, "a < b") || !strings.Contains(body, "第一段\n\n") || !strings.HasSuffix(body, "末尾") {
				t.Fatal(body, err)
			}
		}
	}
}
