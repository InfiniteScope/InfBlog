package content

import (
	"bytes"
	"context"
	"encoding/base64"
	"image"
	"image/png"
	"net/http"
	"strconv"
	"strings"
	"testing"

	"github.com/charmbracelet/x/ansi"
	"golang.org/x/image/draw"
)

func TestImageVariantsSelectTierAndKeepOrigin(t *testing.T) {
	var b bytes.Buffer
	if err := png.Encode(&b, image.NewRGBA(image.Rect(0, 0, 24, 12))); err != nil {
		t.Fatal(err)
	}
	for _, tc := range [][2]int{{64, 512}, {512, 512}, {640, 1024}, {1024, 1024}, {1200, 1280}, {5000, 1280}} {
		path := "/uploads/a-1_b.JPG"
		requests := 0
		c := mockClient(t, "", func(r *http.Request) (*http.Response, error) {
			requests++
			q := r.URL.Query()
			if r.URL.Host != "blog.example" || r.URL.Path != "/api/terminal/image" || len(q) != 3 || q.Get("format") != "auto" || r.Header.Get("Accept") != "image/webp, image/png" || q.Get("src") != path ||
				q.Get("size") != strconv.Itoa(tc[1]) || r.Method != "GET" || r.Header.Get("X-InfBlog-Reader") != "" {
				t.Fatal("unexpected target", r.URL)
			}
			res := response(200, b.String())
			res.Header.Set("Content-Type", "image/png")
			res.Header.Set("X-InfBlog-Resized", "1")
			return res, nil
		})
		img, reduced, err := c.ImageVariant(t.Context(), path, tc[0])
		if err != nil || !reduced || img.Bounds().Dx() != 24 || requests != 1 {
			t.Fatalf("%v, resized=%t, requests=%d", err, reduced, requests)
		}
	}
}

func TestLosslessWebPVariantAndFallback(t *testing.T) {
	// A 2x2 lossless WebP with red, green, blue and translucent white.
	decode := func(s string) string {
		t.Helper()
		data, err := base64.StdEncoding.DecodeString(s)
		if err != nil {
			t.Fatal(err)
		}
		return string(data)
	}
	webp := decode("UklGRjAAAABXRUJQVlA4TCMAAAAvAUAAEB8gEEjeHzqN+RcQFPwfnYCg6LrlImYPwg0YIvofAgA=")
	lossy := decode("UklGRloAAABXRUJQVlA4WAoAAAAQAAAAAQAAAQAAQUxQSAUAAAAA////gABWUDggLgAAAJABAJ0BKgIAAgABQCYlpAAC51m2AAD+9n//nA4hLfyr//tGPzy173V6Jh4AAAA=")
	var pngData bytes.Buffer
	if err := png.Encode(&pngData, image.NewGray(image.Rect(0, 0, 3, 1))); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name, kind, body string
		accept           bool
	}{
		{"lossless", "image/webp", webp, true},
		{"lossy", "image/webp", lossy, false},
		{"truncated", "image/webp", webp[:15], false},
		{"webp-as-png", "image/png", webp, false},
		{"png-as-webp", "image/webp", pngData.String(), false},
		{"unknown", "image/gif", webp, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			requests := 0
			c := mockClient(t, "", func(r *http.Request) (*http.Response, error) {
				requests++
				if requests == 1 {
					if r.URL.Path != "/api/terminal/image" || r.URL.Query().Get("size") != "1280" ||
						r.URL.Query().Get("format") != "auto" || r.Header.Get("Accept") != "image/webp, image/png" {
						t.Fatal("missing image negotiation", r.URL)
					}
					res := response(200, tc.body)
					res.Header.Set("Content-Type", tc.kind)
					res.Header.Set("X-InfBlog-Resized", "1")
					return res, nil
				}
				if tc.accept || requests != 2 || r.URL.Path != "/uploads/figure.png" || r.URL.RawQuery != "" || r.Header.Get("Accept") != "image/png" {
					t.Fatal("unexpected original", r.URL)
				}
				res := response(200, pngData.String())
				res.Header.Set("Content-Type", "image/png")
				return res, nil
			})
			img, reduced, err := c.ImageVariant(t.Context(), "/uploads/figure.png", MaxDetailSide)
			if err != nil || img == nil || reduced != tc.accept {
				t.Fatal("unexpected variant", err, reduced)
			}
			if !tc.accept {
				if requests != 2 || img.Bounds() != image.Rect(0, 0, 3, 1) {
					t.Fatal("missing original")
				}
				return
			}
			want := []byte{255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 128, 128, 128, 128}
			if requests != 1 || img.Bounds() != image.Rect(0, 0, 2, 2) || !bytes.Equal(img.(*image.RGBA).Pix, want) {
				t.Fatalf("changed pixels: %v", img)
			}
		})
	}
}

func TestImageVariantFallbackAndCancellation(t *testing.T) {
	var b bytes.Buffer
	if err := png.Encode(&b, image.NewGray(image.Rect(0, 0, 16, 16))); err != nil {
		t.Fatal(err)
	}
	for _, status := range []int{404, 503, 302, 200, 0} {
		ctx, cancel := context.WithCancel(t.Context())
		requests := 0
		c := mockClient(t, "", func(r *http.Request) (*http.Response, error) {
			requests++
			if r.URL.Host != "blog.example" {
				t.Fatal("escaped origin")
			}
			if requests == 1 {
				if r.URL.Path != "/api/terminal/image" {
					t.Fatal("missed preview")
				}
				if status == 0 {
					cancel()
					return nil, context.Canceled
				}
				res := response(status, "malformed")
				res.Header.Set("Content-Type", "image/png")
				res.Header.Set("Location", "https://other.example/x.png")
				return res, nil
			}
			if r.URL.Path != "/uploads/a.png" || r.URL.RawQuery != "" || requests != 2 {
				t.Fatal("unexpected original", r.URL)
			}
			res := response(200, b.String())
			res.Header.Set("Content-Type", "image/png")
			return res, nil
		})
		img, reduced, err := c.ImageVariant(ctx, "/uploads/a.png", 512)
		cancel()
		if status == 0 {
			if err != context.Canceled || requests != 1 {
				t.Fatal("retried after cancellation")
			}
		} else if err != nil || reduced || img == nil || requests != 2 {
			t.Fatal("invalid fallback", status, err)
		}
	}
}

// Uniformly spaced one-pixel rules are a worst case for a diagram thumbnail.
// A coverage-preserving reduction retains all the rules, independently of
// which column they happen to occupy.
func BenchmarkArticleReduction(b *testing.B) {
	src := image.NewRGBA(image.Rect(0, 0, 2048, 1024))
	for i := 3; i < len(src.Pix); i += 4 {
		src.Pix[i] = 255
	}
	for x := 0; x < 2048; x += 4 {
		for y := 0; y < 1024; y++ {
			i := src.PixOffset(x, y)
			src.Pix[i], src.Pix[i+1], src.Pix[i+2] = 255, 255, 255
		}
	}
	for _, test := range []struct {
		name  string
		scale draw.Scaler
	}{
		{"Approx", draw.ApproxBiLinear}, {"BiLinear", draw.BiLinear}, {"CatmullRom", draw.CatmullRom}, {"Reader", nil},
	} {
		b.Run(test.name, func(b *testing.B) {
			var result *image.RGBA
			b.ReportAllocs()
			for b.Loop() {
				if test.scale == nil {
					result = FitImage(src, PreviewSide).(*image.RGBA)
				} else {
					result = image.NewRGBA(image.Rect(0, 0, 512, 256))
					test.scale.Scale(result, result.Bounds(), src, src.Bounds(), draw.Src, nil)
				}
			}
			b.ReportMetric(float64(result.RGBAAt(32, 40).R), "line-luma")
		})
	}
}

func TestArticleFigureOrderAndSourceBoundaries(t *testing.T) {
	md := "前段\n\n![甲](/images/a.png)![乙][sample] 结尾\n\n" +
		"\x60![代码](/uploads/code.png)\x60\n\n~~~md\n![](/images/in-code.png)\n~~~\n\n" +
		"![外站](https://other.example/uploads/p.png)\n\n" +
		"![路径](/uploads/a%2Fb.jpg)\n\n" +
		"![绝对](//example.org/images/o.jpg)\n\n" +
		"\\![转义](/images/escaped.png)\n\n" +
		"![末图](/uploads/%E5%9B%BE.webp \"title\")\n\n[sample]: /uploads/b.jpeg"
	raw, refs := PrepareImages(md)
	if len(refs) != 3 || refs[0].Alt != "甲" || refs[1].Path != "/uploads/b.jpeg" || refs[2].Path != "/uploads/图.webp" {
		t.Fatalf("unexpected references: %+v", refs)
	}
	for _, width := range []int{16, 27, 95} {
		for _, color := range []bool{false, true} {
			lines, figs := RenderArticle(raw, refs, width, 6, color)
			out := ansi.Strip(strings.Join(lines, "\n"))
			if len(figs) != len(refs) || !strings.Contains(out, "前段") || !strings.Contains(out, "结尾") || strings.ContainsRune(out, imageMark) {
				t.Fatalf("layout %d %t: %v %q", width, color, figs, out)
			}
			for i, f := range figs {
				if i != f.Index || lines[f.Row+6] != refs[i].Alt || i > 0 && f.Row <= figs[i-1].Row+6 {
					t.Fatalf("incorrect caption or overlapping slots: %+v", figs)
				}
			}
		}
	}
	_, refs = PrepareImages(strings.Repeat("![](/images/repeated.png)\n\n", maxFigures+8))
	if len(refs) != maxFigures {
		t.Fatalf("expected %d references, got %d", maxFigures, len(refs))
	}
}

func TestAdaptiveImageSize(t *testing.T) {
	var data bytes.Buffer
	if err := png.Encode(&data, image.NewGray(image.Rect(0, 0, 1600, 800))); err != nil {
		t.Fatal(err)
	}
	c := mockClient(t, "", func(r *http.Request) (*http.Response, error) {
		res := response(200, data.String())
		res.Header.Set("Content-Type", "image/png")
		return res, nil
	})
	for _, side := range []int{128, 512, MaxDetailSide, 50000} {
		img, err := c.ImageAt(t.Context(), "/uploads/diagram.png", side)
		if err != nil {
			t.Fatal(err)
		}
		w, h := img.Bounds().Dx(), img.Bounds().Dy()
		if w > min(side, MaxDetailSide) || w*h > DetailPixels || w < min(side, 1240)-1 || w-2*h > 1 {
			t.Fatalf("resolution %d: %dx%d", side, w, h)
		}
	}
}

func TestFitImageKeepsOnlyTightRGBA(t *testing.T) {
	rect := image.Rect(0, 0, 320, 160)
	clean := image.NewRGBA(rect)
	if FitImage(clean, PreviewSide) != clean {
		t.Fatal("copied a full-size, tightly packed PNG")
	}
	oversized := image.NewRGBA(image.Rect(0, 0, 320, 1024))
	crop := oversized.SubImage(rect)
	got := FitImage(crop, PreviewSide).(*image.RGBA)
	if got == crop || cap(got.Pix) != 4*rect.Dx()*rect.Dy() {
		t.Fatal("retained a large backing store")
	}
}

func TestArticlePixelsAndDiagramCoverage(t *testing.T) {
	src := image.NewRGBA(image.Rect(0, 0, 1920, 1080))
	before := FitImage(src, PreviewSide).Bounds()
	after := FitImage(src, ArticleSide).Bounds()
	if after.Dx() < 960 || after.Dy() < 540 || after.Dx()*after.Dy() > ArticlePixels || after.Dx() < 2*before.Dx() {
		t.Fatalf("insufficient detail or exceeded budget: %v -> %v", before, after)
	}
	// Every fourth pixel column belongs to a one-pixel rule. A 4:1
	// reduction should keep one quarter of its intensity and alpha.
	for x := 0; x < 1920; x += 4 {
		for y := 0; y < 1080; y++ {
			i := src.PixOffset(x, y)
			src.Pix[i], src.Pix[i+3] = 255, 255
		}
	}
	result := FitImage(src, 480).(*image.RGBA)
	for i := 0; i < len(result.Pix); i += 4 {
		if result.Pix[i] != 64 || result.Pix[i+3] != 64 {
			t.Fatal("lost thin rule or its alpha")
		}
	}
	// Fully transparent RGB must never bleed into neighboring pixels.
	n := image.NewNRGBA(image.Rect(0, 0, 8, 8))
	for i := 0; i < len(n.Pix); i += 4 {
		n.Pix[i+1] = 255
	}
	n.Pix[0], n.Pix[1], n.Pix[3] = 255, 0, 128
	out := FitImage(n, 2).(*image.RGBA).RGBAAt(0, 0)
	if out.R != 8 || out.G != 0 || out.A != 8 {
		t.Fatalf("unpremultiplied edge: %v", out)
	}
}

func TestFirstImage(t *testing.T) {
	md := "```md\n![example](/uploads/example.jpg)\n```\n" +
		"`![code](/images/code.png)`\n" +
		"![other](https://image.example/header.webp)\n" +
		"![diagram](/uploads/docs/%E5%9B%BE.png \"illustration\")\n" +
		"![](/images/later.jpg)"
	if got := FirstImage(md); got != "/uploads/docs/图.png" {
		t.Fatalf("unexpected image %q", got)
	}
	if FirstImage("![x](data:image/png;base64,xx)") != "" {
		t.Fatal("inline image")
	}
}

func TestImageOriginAndPath(t *testing.T) {
	requests := 0
	c := mockClient(t, "", func(r *http.Request) (*http.Response, error) {
		requests++
		if r.URL.Host != "blog.example" || r.URL.Path != "/images/图.png" {
			t.Fatalf("unexpected %s", r.URL)
		}
		res := response(302, "")
		res.Header.Set("Location", "https://other.example/images/redirect.png")
		return res, nil
	})
	for _, s := range []string{"https://other.example/upload/a.jpg", "//other.example/images/b.jpg", "/images/../secret.jpg", "/uploads/x%2fa.png", "/images/x%2Fa.png", "/uploads/x%5ca.png", "/images/%252fsecret.jpeg", "/uploads/%2e%2e/file.webp", "/uploads/a.png?q=1", "/images/a.png#anchor", "/api/image.jpg", "/images/.hidden.png", "/images/vector.svg", "/uploads/xx\x1b.png"} {
		if _, err := c.Image(t.Context(), s); err == nil {
			t.Errorf("accepted %q", s)
		}
	}
	if _, err := c.Image(t.Context(), "/images/图.png"); err == nil || requests != 1 {
		t.Fatal("unexpected redirect")
	}
}

func TestThumbnailBounds(t *testing.T) {
	var data bytes.Buffer
	for _, test := range []struct {
		w, h  int
		mime  string
		valid bool
	}{
		{1280, 720, "image/png", true},
		{128, 128, "image/jpeg", false},
		{4097, 16, "image/png", false},
		{2049, 2048, "image/png", false},
	} {
		data.Reset()
		if err := png.Encode(&data, image.NewGray(image.Rect(0, 0, test.w, test.h))); err != nil {
			t.Fatal(err)
		}
		c := mockClient(t, "", func(r *http.Request) (*http.Response, error) {
			res := response(200, data.String())
			res.Header.Set("Content-Type", test.mime)
			return res, nil
		})
		img, err := c.Image(t.Context(), "/uploads/article.png")
		if !test.valid {
			if err == nil {
				t.Fatal("oversized or mislabeled image")
			}
			continue
		}
		if err != nil || img.Bounds() != image.Rect(0, 0, 640, 360) {
			t.Fatalf("unexpected thumbnail %v", err)
		}
	}
}
