// Package content reads the public InfBlog JSON API. It never accesses the
// site's source files, opens a URL supplied in a story, or executes MDX.
package content

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
	"unicode"
	"unicode/utf8"

	"golang.org/x/net/idna"
)

const maxResponse = 2 << 20

type Entry struct {
	ID      string   `json:"id"`
	Title   string   `json:"title"`
	URL     string   `json:"url"`
	Date    string   `json:"date"`
	Summary string   `json:"summary"`
	Detail  string   `json:"detail"`
	Tags    []string `json:"tags"`
}

// A Client is safe to share across sessions. A blank cache directory disables
// disk access completely, including the offline fallback.
type Client struct {
	base     *url.URL
	linkBase *url.URL // Display only. Network requests and cache keys always use base.
	http     *http.Client
	cache    *diskCache
	posts    atomic.Pointer[rssPosts]
	views    *viewTarget
}

func New(baseURL, cacheDir string) (*Client, error) {
	return NewWithPublicBase(baseURL, cacheDir, "")
}

// NewWithPublicBase lets a loopback service show visitors the public article URLs.
func NewWithPublicBase(baseURL, cacheDir, publicBase string) (*Client, error) {
	base, err := url.Parse(baseURL)
	if err != nil || !webURL(base) || base.RawQuery != "" || base.ForceQuery || base.Fragment != "" || strings.Contains(baseURL, "\\") {
		return nil, errors.New("请提供有效的博客 HTTP(S) 地址")
	}
	base.Path = strings.TrimRight(base.Path, "/") + "/"
	linkBase := base
	if publicBase != "" {
		linkBase, err = publicOrigin(publicBase)
		if err != nil {
			return nil, err
		}
	}
	return &Client{
		base:     base,
		linkBase: linkBase,
		http: &http.Client{
			Timeout:       12 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
		cache: newCache(cacheDir),
		views: nativeViews(base),
	}, nil
}

func publicOrigin(raw string) (*url.URL, error) {
	invalid := errors.New("公开链接地址必须是 HTTPS 网站根地址，不能含用户信息、查询参数或片段")
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil ||
		(u.Path != "" && u.Path != "/") || strings.ContainsAny(raw, "\\%?#") || strings.HasSuffix(u.Host, ":") {
		return nil, invalid
	}
	if port := u.Port(); port != "" {
		if n, err := strconv.ParseUint(port, 10, 16); err != nil || n == 0 {
			return nil, invalid
		}
	}
	if strings.HasPrefix(u.Host, "[") {
		if ip, err := netip.ParseAddr(u.Hostname()); err != nil || !ip.Is6() {
			return nil, invalid
		}
	} else {
		dns := idna.New(idna.MapForLookup(), idna.BidiRule(), idna.VerifyDNSLength(true))
		host, err := dns.ToASCII(u.Hostname())
		if err != nil || host == "" || host == "." {
			return nil, invalid
		}
		u.Host = host + strings.TrimPrefix(u.Host, u.Hostname())
	}
	return u, nil
}

func webURL(u *url.URL) bool {
	return (u.Scheme == "http" || u.Scheme == "https") && u.Hostname() != "" && u.User == nil
}

func hasBody(s string) bool {
	return s == "posts" || s == "docs" || s == "updates"
}

func IsFolder(s string) bool {
	return hasBody(s) || s == "feed" || s == "tech" || s == "friends"
}

func validID(id string) bool {
	return id != "" && len(id) <= 512 && utf8.ValidString(id) && id != "." && id != ".." &&
		!strings.ContainsAny(id, "/\\") && strings.IndexFunc(id, unicode.IsControl) == -1 &&
		cleanText(id) == id
}

// Index and Body return offline=true only when a transient failure was
// recovered from a previously validated local copy.
func (c *Client) Index(ctx context.Context, folder string) ([]Entry, bool, error) {
	if !IsFolder(folder) {
		return nil, false, errors.New("未知目录")
	}
	endpoint := c.base.JoinPath("api", "terminal", folder)
	entries, offline, err := read(ctx, c, endpoint.String(), func(data []byte) ([]Entry, error) {
		var entries []Entry
		if err := json.Unmarshal(data, &entries); err != nil || entries == nil {
			return nil, errors.New("目录格式有误")
		}
		valid := entries[:0]
		for _, e := range entries {
			if !validID(e.ID) {
				continue
			}
			link, err := url.Parse(e.URL)
			if err != nil || e.URL == "" || strings.Contains(e.URL, "\\") || cleanText(e.URL) != e.URL {
				continue
			}
			// The first-party API sends relative post URLs, external sources
			// have to provide their own explicit HTTP(S) origin.
			if !link.IsAbs() && hasBody(folder) && link.Host == "" && strings.HasPrefix(e.URL, "/") {
				link = c.linkBase.ResolveReference(link)
			}
			if !webURL(link) {
				continue
			}
			e.URL = link.String()
			e.Title = singleLine(e.Title)
			e.Summary = singleLine(e.Summary)
			e.Detail = singleLine(e.Detail)
			e.Date = singleLine(e.Date)
			for i, tag := range e.Tags {
				e.Tags[i] = singleLine(tag)
			}
			if e.Title != "" {
				valid = append(valid, e)
			}
		}
		if len(entries) > 0 && len(valid) == 0 {
			return nil, errors.New("没有可用的目录条目")
		}
		return valid, nil
	})
	if err == statusError(http.StatusNotFound) && c.base.String() == "https://infinitescope.site/" {
		return c.rssIndex(ctx, folder)
	}
	if folder == "posts" && err == nil {
		c.posts.Store(nil)
	}
	return entries, offline, err
}

func (c *Client) Body(ctx context.Context, folder, slug string) (string, bool, error) {
	if !hasBody(folder) || !validID(slug) {
		return "", false, errors.New("无效的文章标识或目录")
	}
	if folder == "posts" && strings.HasPrefix(slug, "rss:") {
		if posts := c.posts.Load(); posts != nil {
			if html, ok := posts.body[slug]; ok {
				return rssText(html), posts.offline, nil
			}
			return "", false, errors.New("文章已不在订阅源中")
		}
	}
	endpoint := c.base.JoinPath("api", "terminal", folder)
	endpoint.RawQuery = url.Values{"slug": {slug}}.Encode()
	return read(ctx, c, endpoint.String(), func(data []byte) (string, error) {
		var post struct {
			Content *string `json:"content"`
		}
		if err := json.Unmarshal(data, &post); err != nil || post.Content == nil {
			return "", errors.New("正文格式有误")
		}
		return cleanText(*post.Content), nil
	})
}

type statusError int

func (s statusError) Error() string { return fmt.Sprintf("博客返回 HTTP %d", s) }

func read[T any](ctx context.Context, c *Client, endpoint string, parse func([]byte) (T, error)) (T, bool, error) {
	var zero T
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return zero, false, errors.New("请求地址无效")
	}
	req.Header.Set("Accept", "application/json")
	if c.cache != nil && req.URL.Query().Has("slug") {
		req.Header.Set("X-InfBlog-Offline", "1")
	}
	ticket := c.cache.begin(endpoint)
	defer ticket.finish()
	fallback := func(cause error) (T, bool, error) {
		if err := ctx.Err(); err != nil {
			return zero, false, err
		}
		if cached := ticket.load(); cached != nil {
			if value, err := parse(cached); err == nil {
				return value, true, nil
			}
		}
		return zero, false, cause
	}

	res, err := c.http.Do(req)
	if err != nil {
		return fallback(errors.New("暂时连不上博客"))
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		cause := statusError(res.StatusCode)
		if res.StatusCode >= 500 || res.StatusCode == 408 || res.StatusCode == 429 {
			return fallback(cause)
		}
		// A deleted or newly restricted post must not reappear offline.
		if res.StatusCode == 401 || res.StatusCode == 403 || res.StatusCode == 404 || res.StatusCode == 410 {
			ticket.purge()
		}
		return zero, false, cause
	}
	data, err := readLimited(res.Body)
	if err != nil {
		return fallback(err)
	}
	value, err := parse(data)
	if err != nil {
		return zero, false, err
	}
	if strings.Contains(strings.ToLower(res.Header.Get("Cache-Control")), "no-store") {
		ticket.purge()
	} else {
		ticket.save(data)
	}
	return value, false, nil
}

func readLimited(r io.Reader) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(r, maxResponse+1))
	if err != nil {
		return nil, errors.New("读取中断")
	}
	if len(data) > maxResponse {
		return nil, errors.New("内容超过 2 MiB 上限")
	}
	return data, nil
}
