package content

import (
	"bytes"
	"context"
	"errors"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"mime"
	"net/http"
	"net/url"
	"path"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/text"
	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp"
)

const (
	thumbnailSide  = 640
	maxImageSide   = 4096
	maxImagePixels = 4 << 20
)

// Bound peak decoded image memory even when multiple readers request images.
var imageSlots = make(chan struct{}, 2)

// FirstImage skips code examples, HTML, remote embeds and unsupported formats.
// Looking up a reference does no I/O.
func FirstImage(markdown string) string {
	if len(markdown) > maxResponse {
		return ""
	}
	doc := goldmark.New().Parser().Parse(text.NewReader([]byte(markdown)))
	var found string
	_ = ast.Walk(doc, func(n ast.Node, entering bool) (ast.WalkStatus, error) {
		if img, ok := n.(*ast.Image); ok && entering {
			if decoded, _ := imagePath(string(img.Destination)); decoded != "" {
				found = decoded
				return ast.WalkStop, nil
			}
		}
		return ast.WalkContinue, nil
	})
	return found
}

// Decode each segment independently. Escaped separators, hidden directories,
// further percent escapes and URL parameters are never part of a file name.
func imagePath(raw string) (string, string) {
	if len(raw) > 1024 || !(strings.HasPrefix(raw, "/uploads/") || strings.HasPrefix(raw, "/images/")) {
		return "", ""
	}
	segments := strings.Split(raw[1:], "/")
	for i, s := range segments {
		decoded, err := url.PathUnescape(s)
		if err != nil || decoded == "" || len(decoded) > 255 || !utf8.ValidString(decoded) || decoded[0] == '.' || strings.HasSuffix(decoded, ".") {
			return "", ""
		}
		for _, r := range decoded {
			if !unicode.IsLetter(r) && !unicode.IsDigit(r) && r != '-' && r != '_' && r != '.' {
				return "", ""
			}
		}
		segments[i] = decoded
	}
	p := "/" + strings.Join(segments, "/")
	switch strings.ToLower(path.Ext(p)) {
	case ".jpg", ".jpeg":
		return p, "jpeg"
	case ".png":
		return p, "png"
	case ".webp":
		return p, "webp"
	}
	return "", ""
}

// Image returns only decoded pixels. The UI chooses the display protocol.
// No terminal output is derived from image metadata or arbitrary source URLs.
func (c *Client) Image(ctx context.Context, raw string) (image.Image, error) {
	p, format := imagePath(raw)
	if p == "" {
		return nil, errors.New("仅支持站内 PNG、JPEG、WebP 静态插图")
	}
	target := *c.base
	target.Path, target.RawPath = p, ""
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target.String(), nil)
	if err != nil {
		return nil, errors.New("插图地址无效")
	}
	req.Header.Set("Accept", "image/"+format)
	select {
	case imageSlots <- struct{}{}:
		defer func() { <-imageSlots }()
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	response, err := c.http.Do(req)
	if err != nil {
		return nil, errors.New("暂时连不上博客")
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, errors.New("插图暂时不可用")
	}
	if response.ContentLength > maxResponse {
		return nil, errors.New("插图超过 2 MiB 上限")
	}
	kind, _, err := mime.ParseMediaType(response.Header.Get("Content-Type"))
	if err != nil || kind != "image/"+format {
		return nil, errors.New("插图格式不匹配")
	}
	data, err := readLimited(response.Body)
	if err != nil {
		return nil, err
	}
	cfg, actual, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || actual != format {
		return nil, errors.New("插图无法识别")
	}
	w, h := cfg.Width, cfg.Height
	if w < 1 || h < 1 || max(w, h) > maxImageSide || w*h > maxImagePixels {
		return nil, errors.New("插图尺寸过大")
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	src, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, errors.New("插图解码失败")
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if side := max(w, h); side > thumbnailSide {
		w = max(1, w*thumbnailSide/side)
		h = max(1, h*thumbnailSide/side)
	}
	dst := image.NewRGBA(image.Rect(0, 0, w, h))
	draw.ApproxBiLinear.Scale(dst, dst.Bounds(), src, src.Bounds(), draw.Src, nil)
	return dst, nil
}
