package content

import (
	"bytes"
	"context"
	"errors"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"math"
	"mime"
	"net/http"
	"net/url"
	"path"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp"
)

const (
	thumbnailSide  = 640
	MaxDetailSide  = 1280
	ArticleSide    = 1024
	PreviewSide    = 512
	PreviewPixels  = 128 << 10
	ArticlePixels  = 512 << 10
	DetailPixels   = 768 << 10
	maxImageSide   = 4096
	maxImagePixels = 4 << 20
)

// Two downloads, but only one full-size decode at a time across all readers.
var imageSlots = make(chan struct{}, 2)
var decodeSlot = make(chan struct{}, 1)

// FirstImage skips code examples, HTML, remote embeds and unsupported formats.
// Looking up a reference does no I/O.
func FirstImage(markdown string) string {
	_, images := PrepareImages(markdown)
	if len(images) == 0 {
		return ""
	}
	return images[0].Path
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
	return c.ImageAt(ctx, raw, thumbnailSide)
}

var presetPath = regexp.MustCompile(`^/uploads/[A-Za-z0-9][A-Za-z0-9._-]*\.(?i:png|jpe?g|webp)$`)

func (c *Client) ImageAt(ctx context.Context, raw string, longest int) (image.Image, error) {
	img, _, err := c.ImageVariant(ctx, raw, longest)
	return img, err
}

// ImageVariant returns decoded pixels and whether the server reduced a larger
// source. A reduced server preview must remain eligible for a zoom upgrade.
func (c *Client) ImageVariant(ctx context.Context, raw string, longest int) (image.Image, bool, error) {
	longest = min(MaxDetailSide, max(1, longest))
	p, format := imagePath(raw)
	if p == "" {
		return nil, false, errors.New("仅支持站内 PNG、JPEG、WebP 静态插图")
	}
	select {
	case imageSlots <- struct{}{}:
		defer func() { <-imageSlots }()
	case <-ctx.Done():
		return nil, false, ctx.Err()
	}
	if presetPath.MatchString(p) {
		size := PreviewSide
		if longest > ArticleSide {
			size = MaxDetailSide
		} else if longest > PreviewSide {
			size = ArticleSide
		}
		preview := c.base.JoinPath("api", "terminal", "image")
		preview.RawQuery = url.Values{"src": {p}, "size": {strconv.Itoa(size)}, "format": {"auto"}}.Encode()
		// Bound the additional wait on older servers or a cold image cache.
		probe, cancel := context.WithTimeout(ctx, 3*time.Second)
		img, reduced, err := c.fetchImage(probe, preview, format, longest, true)
		cancel()
		if ctx.Err() != nil {
			return nil, false, ctx.Err()
		}
		if err == nil {
			return img, reduced, nil
		}
	}
	target := *c.base
	target.Path, target.RawPath = p, ""
	return c.fetchImage(ctx, &target, format, longest, false)
}

// Apply the same byte, pixel and origin checks to both routes. Neither
// request can follow redirects or receive a reader credential.
func (c *Client) fetchImage(ctx context.Context, target *url.URL, format string, longest int, preset bool) (image.Image, bool, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target.String(), nil)
	if err != nil {
		return nil, false, errors.New("插图地址无效")
	}
	if preset {
		req.Header.Set("Accept", "image/webp, image/png")
	} else {
		req.Header.Set("Accept", "image/"+format)
	}
	response, err := c.http.Do(req)
	if err != nil {
		return nil, false, errors.New("暂时连不上博客")
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, false, errors.New("插图暂时不可用")
	}
	if response.ContentLength > maxResponse {
		return nil, false, errors.New("插图超过 2 MiB 上限")
	}
	kind, _, err := mime.ParseMediaType(response.Header.Get("Content-Type"))
	if preset {
		switch kind {
		case "image/png", "image/webp":
			format = strings.TrimPrefix(kind, "image/")
		default:
			return nil, false, errors.New("插图格式不匹配")
		}
	}
	if err != nil || kind != "image/"+format {
		return nil, false, errors.New("插图格式不匹配")
	}
	data, err := readLimited(response.Body)
	if err != nil {
		return nil, false, err
	}
	// Renditions strip metadata and encode lossless WebP in a simple VP8L
	// chunk. Keep original uploads independent of this stricter contract.
	if preset && format == "webp" && (len(data) < 16 || string(data[12:16]) != "VP8L") {
		return nil, false, errors.New("插图无法识别")
	}
	cfg, actual, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || actual != format {
		return nil, false, errors.New("插图无法识别")
	}
	w, h := cfg.Width, cfg.Height
	if w < 1 || h < 1 || max(w, h) > maxImageSide || w*h > maxImagePixels {
		return nil, false, errors.New("插图尺寸过大")
	}
	select {
	case decodeSlot <- struct{}{}:
		defer func() { <-decodeSlot }()
	case <-ctx.Done():
		return nil, false, ctx.Err()
	}
	if err := ctx.Err(); err != nil {
		return nil, false, err
	}
	src, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, false, errors.New("插图解码失败")
	}
	if err := ctx.Err(); err != nil {
		return nil, false, err
	}
	return FitImage(src, longest), preset && response.Header.Get("X-InfBlog-Resized") == "1", nil
}

// ImageBudget is also used by the reader to reserve space before decoding.
// Two full-size article illustrations can share the 4 MiB session cache.
func ImageBudget(longest int) int {
	switch {
	case longest <= PreviewSide:
		return PreviewPixels
	case longest <= ArticleSide:
		return ArticlePixels
	default:
		return DetailPixels
	}
}

// FitImage enforces both a pixel budget and a longest edge. A wide diagram
// can keep more detail than a square photo with the same memory cost.
func FitImage(src image.Image, longest int) image.Image {
	longest = min(MaxDetailSide, max(1, longest))
	pixels := ImageBudget(longest)
	w, h := src.Bounds().Dx(), src.Bounds().Dy()
	scale := min(1.0, float64(longest)/float64(max(w, h)), math.Sqrt(float64(pixels)/float64(w*h)))
	w = max(1, int(float64(w)*scale))
	h = max(1, int(float64(h)*scale))
	// PNG often already gives us the exact RGBA buffer needed for detail.
	// Never retain an oversized backing store through a cropped subimage.
	if rgba, ok := src.(*image.RGBA); ok && rgba.Rect == image.Rect(0, 0, w, h) &&
		rgba.Stride == w*4 && cap(rgba.Pix) == w*h*4 {
		return rgba
	}
	dst := image.NewRGBA(image.Rect(0, 0, w, h))
	// A bilinear sample covers at most two rows and columns. At stronger
	// reductions this can swallow a fine stroke completely. Average each
	// box instead, without a full-size floating-point intermediate.
	if b := src.Bounds(); b.Dx() > 2*w && b.Dy() > 2*h {
		switch s := src.(type) {
		case *image.RGBA:
			reduceDiagram(dst, s.Pix, s.Stride, b.Dx(), b.Dy(), false)
			return dst
		case *image.NRGBA:
			reduceDiagram(dst, s.Pix, s.Stride, b.Dx(), b.Dy(), true)
			return dst
		}
	}
	draw.ApproxBiLinear.Scale(dst, dst.Bounds(), src, src.Bounds(), draw.Src, nil)
	return dst
}

// Group neighboring source pixels by the closest destination center.
// Each pixel, including its premultiplied alpha, contributes exactly once.
func reduceDiagram(dst *image.RGBA, src []byte, stride, sw, sh int, straightAlpha bool) {
	w, h := dst.Rect.Dx(), dst.Rect.Dy()
	edges := make([]int, w+1)
	for x := range edges {
		edges[x] = (x*sw + w/2) / w
	}
	y0 := 0
	for y := 0; y < h; y++ {
		y1 := ((y+1)*sh + h/2) / h
		for x := 0; x < w; x++ {
			x0, x1 := edges[x], edges[x+1]
			r, g, b, a := 0, 0, 0, 0
			for yy := y0; yy < y1; yy++ {
				line := src[yy*stride+x0*4 : yy*stride+x1*4]
				for len(line) >= 4 {
					alpha := int(line[3])
					if straightAlpha && alpha != 255 {
						r += (int(line[0])*alpha + 127) / 255
						g += (int(line[1])*alpha + 127) / 255
						b += (int(line[2])*alpha + 127) / 255
					} else {
						r += int(line[0])
						g += int(line[1])
						b += int(line[2])
					}
					a += alpha
					line = line[4:]
				}
			}
			n := (x1 - x0) * (y1 - y0)
			out := dst.Pix[y*dst.Stride+x*4:][:4]
			out[0], out[1], out[2], out[3] = byte((r+n/2)/n), byte((g+n/2)/n), byte((b+n/2)/n), byte((a+n/2)/n)
		}
		y0 = y1
	}
}
