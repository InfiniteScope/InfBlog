package content

import (
	"bytes"
	"image"
	"image/png"
	"net/http"
	"strings"
	"testing"

	"github.com/charmbracelet/x/ansi"
)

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
