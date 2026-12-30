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
	"strings"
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

// ImageAt keeps the same input limits at every zoom level. Only the output
// resolution varies. Never pass the original file or its metadata to a TTY.
func (c *Client) ImageAt(ctx context.Context, raw string, longest int) (image.Image, error) {
	longest = min(MaxDetailSide, max(1, longest))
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
	select {
	case decodeSlot <- struct{}{}:
		defer func() { <-decodeSlot }()
	case <-ctx.Done():
		return nil, ctx.Err()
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
	return FitImage(src, longest), nil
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
