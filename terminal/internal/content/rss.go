package content

import (
	"context"
	"crypto/sha256"
	"encoding/xml"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"golang.org/x/net/html"
)

// ErrRSSUnavailable denotes a folder absent from the legacy public feeds.
var ErrRSSUnavailable = errors.New("线上暂未开放该目录，请选择博客、科技快报或友链动态")

// Compatibility for the public site before the JSON routes are deployed.
// Publish complete snapshots so readers never need to fetch an item link.
type rssPosts struct {
	body    map[string]string
	offline bool
}

type rssFeed struct {
	XMLName xml.Name `xml:"rss"`
	Items   []struct {
		Title   string   `xml:"title"`
		Link    string   `xml:"link"`
		Date    string   `xml:"pubDate"`
		Summary string   `xml:"description"`
		Source  string   `xml:"source"`
		Tags    []string `xml:"category"`
		HTML    string   `xml:"http://purl.org/rss/1.0/modules/content/ encoded"`
	} `xml:"channel>item"`
}

func (c *Client) rssIndex(ctx context.Context, folder string) ([]Entry, bool, error) {
	path := map[string]string{"posts": "feed.xml", "feed": "friends/feed.xml", "tech": "digest/feed.xml"}[folder]
	if path == "" {
		return nil, false, ErrRSSUnavailable
	}
	feed, offline, err := read(ctx, c, c.base.JoinPath(path).String(), func(data []byte) (rssFeed, error) {
		var f rssFeed
		if xml.Unmarshal(data, &f) != nil {
			return f, errors.New("订阅源格式有误")
		}
		return f, nil
	})
	if err != nil {
		return nil, false, err
	}
	posts := rssPosts{body: make(map[string]string), offline: offline}
	entries := make([]Entry, 0, len(feed.Items))
	zone := time.FixedZone("Asia/Shanghai", 8*3600)
	for _, item := range feed.Items {
		u, err := url.Parse(item.Link)
		title := singleLine(item.Title)
		if err != nil || !webURL(u) || strings.Contains(item.Link, "\\") || cleanText(item.Link) != item.Link || title == "" {
			continue
		}
		e := Entry{Title: title, URL: u.String(), Summary: singleLine(item.Summary), Detail: singleLine(item.Source), Tags: item.Tags}
		if dt, err := http.ParseTime(item.Date); err == nil {
			e.Date = dt.In(zone).Format("2006-01-02")
		}
		for i, v := range e.Tags {
			e.Tags[i] = singleLine(v)
		}
		if e.Detail == "" {
			e.Detail = "RSS"
		}
		if folder == "posts" {
			slug, ok := strings.CutPrefix(u.Path, "/blog/")
			if !ok || u.Scheme != "https" || u.Host != c.base.Host || !validID(slug) || len(slug) > 508 || item.HTML == "" {
				continue
			}
			e.ID = "rss:" + slug
			posts.body[e.ID] = item.HTML
		} else {
			sum := sha256.Sum256([]byte(e.URL))
			e.ID = fmt.Sprintf("rss:%x", sum[:10])
		}
		entries = append(entries, e)
	}
	if folder == "posts" {
		c.posts.Store(&posts)
	}
	return entries, offline, nil
}

// Keep paragraphs and fenced code, ignoring scripts and active markup. No
// linked document or image is fetched while converting an article.
func rssText(source string) string {
	z := html.NewTokenizer(strings.NewReader(source))
	var b strings.Builder
	var pre, skip bool
	for {
		switch kind := z.Next(); kind {
		case html.ErrorToken:
			return strings.TrimSpace(cleanText(b.String()))
		case html.TextToken:
			if !skip {
				text := string(z.Text())
				if pre || strings.TrimSpace(text) != "" {
					b.WriteString(text)
				}
			}
		case html.StartTagToken, html.EndTagToken, html.SelfClosingTagToken:
			tok := z.Token()
			end := kind == html.EndTagToken
			switch tok.Data {
			case "script", "style", "iframe", "noscript":
				skip = !end
			case "pre":
				pre = !end
				b.WriteString("\n~~~~\n")
			case "code":
				if !pre {
					b.WriteByte(96)
				}
			case "p", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote":
				if end {
					b.WriteString("\n\n")
				} else if tok.Data[0] == 'h' {
					b.WriteString("## ")
				}
			case "br", "tr":
				b.WriteByte('\n')
			case "li":
				if end {
					b.WriteByte('\n')
				} else {
					b.WriteString("- ")
				}
			case "td", "th":
				if end {
					b.WriteString("  ")
				}
			case "img":
				for _, a := range tok.Attr {
					if a.Key == "src" {
						if path, _ := imagePath(a.Val); path != "" {
							fmt.Fprintf(&b, "![插图](%s)", path)
						}
					}
				}
			}
		}
	}
}
