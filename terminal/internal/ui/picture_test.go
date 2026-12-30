package ui

import (
	"context"
	"errors"
	"fmt"
	"image"
	"strings"
	"testing"

	tea "charm.land/bubbletea/v2"

	"infblog/terminal/internal/content"
)

type illustratedSite struct {
	fakeSite
	article  string
	requests []string
	sizes    []int
	failing  bool
}

func (s *illustratedSite) Body(context.Context, string, string) (string, bool, error) {
	return s.article, false, nil
}

func (s *illustratedSite) ImageAt(ctx context.Context, path string, size int) (image.Image, error) {
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	s.requests = append(s.requests, path)
	s.sizes = append(s.sizes, size)
	if s.failing {
		return nil, errors.New("unavailable")
	}
	return content.FitImage(image.NewGray(image.Rect(0, 0, size, size/2)), size), nil
}

func illustrated(t *testing.T, md string, color bool) (*model, *illustratedSite) {
	t.Helper()
	s := &illustratedSite{article: md}
	m := newModel(t.Context(), s, "posts", "", "", color)
	run(m, m.Init())
	if len(s.requests) != 0 {
		t.Fatal("index loaded an image")
	}
	press(m, tea.KeyEnter)
	screenFits(t, m)
	return m, s
}

func TestInlineGalleryAndRestore(t *testing.T) {
	m, s := illustrated(t, "![图一](/images/one.png)\n\n"+strings.Repeat("文字段落。\n\n", 40)+"![图二](/uploads/two.png)", true)
	p := m.active()
	if len(p.figures) != 2 || len(m.View().Images) != 1 || len(s.requests) != 1 || s.requests[0] != "/images/one.png" {
		t.Fatalf("wrong initial images: %v %v", p.figures, s.requests)
	}
	img := m.View().Images[0]
	if img.Clip == nil || img.Clip.Min.Y < 5 || img.Clip.Max.Y > m.height-3 {
		t.Fatalf("image overlaps chrome: %+v", img)
	}
	typeText(m, "jj")
	next := m.View().Images[0]
	if next.Y != img.Y-2 || next.Clip.Min.Y < 5 || len(s.requests) != 1 {
		t.Fatalf("wrong scroll or repeated request: %+v", next)
	}
	typeText(m, "G")
	at := p.scroll
	if len(s.requests) != 2 || s.requests[1] != "/uploads/two.png" {
		t.Fatalf("second image not lazy: %v", s.requests)
	}
	typeText(m, "i")
	if !m.showPicture || m.photos.index != 1 || !strings.Contains(m.View().Content, "2/2") {
		t.Fatal("i did not open nearby image")
	}
	typeText(m, "++++lj")
	zoomed := m.View().Images[0]
	if m.photos.zoom != maxZoom || s.sizes[len(s.sizes)-1] != content.MaxDetailSide || zoomed.X < 0 || zoomed.Width > m.width || zoomed.Image.Bounds().Dx() >= 600 {
		t.Fatalf("no zoom: %v %v", s.sizes, m.photos)
	}
	press(m, tea.KeyLeft)
	if m.photos.index != 0 || m.photos.zoom != 1 {
		t.Fatal("previous image did not reset zoom")
	}
	press(m, tea.KeyRight)
	typeText(m, "+0")
	press(m, tea.KeyEsc)
	if p.scroll != at || m.showPicture || len(m.View().Images) != 1 {
		t.Fatal("lost reading position")
	}
	screenFits(t, m)
}

func TestInlineFailureRetryAndCancellation(t *testing.T) {
	m, s := illustrated(t, strings.Repeat("前言\n\n", 25)+"![末尾](/images/a.png)", true)
	_, pending := m.Update(tea.KeyPressMsg{Code: 'G', Text: "G"})
	if pending == nil || m.photos.pending != 1 {
		t.Fatal("no request at bottom")
	}
	typeText(m, "g")
	run(m, pending)
	if len(s.requests) != 0 || m.photos.pending != 0 || len(m.photos.cache) != 0 {
		t.Fatal("request not canceled on scroll")
	}
	s.failing = true
	typeText(m, "Gii")
	if len(s.requests) != 1 || !strings.Contains(m.View().Content, "不可用") {
		t.Fatal("automatic retry loop or missing hint")
	}
	s.failing = false
	typeText(m, "ir")
	if len(m.View().Images) != 1 || len(s.requests) != 2 {
		t.Fatal("manual retry failed")
	}
}

func TestPaneClipsAndBoundedCache(t *testing.T) {
	var md strings.Builder
	for i := 0; i < 15; i++ {
		fmt.Fprintf(&md, "![图 %d](/images/%d.jpg)\n\n", i, i)
	}
	for _, color := range []bool{true, false} {
		m, _ := illustrated(t, md.String(), color)
		send(m, tea.WindowSizeMsg{Width: 140, Height: 40})
		typeText(m, "v")
		if color {
			found := [2]bool{}
			for _, img := range m.View().Images {
				switch {
				case img.Clip == nil:
					t.Fatal("missing pane clip")
				case img.Clip.Max.X < 70:
					found[0] = true
				case img.Clip.Min.X > 69:
					found[1] = true
				default:
					t.Fatal("image crosses divider")
				}
			}
			if !found[0] || !found[1] {
				t.Fatal("missing figure in split pane")
			}
		}
		typeText(m, "si")
		for range 18 {
			typeText(m, "]+")
			if len(m.photos.cache) > maxPictures || m.photos.pending > 2 {
				t.Fatal("unbounded cache")
			}
			bytes := 0
			for _, p := range m.photos.cache {
				if p.img != nil {
					bytes += len(p.img.(*image.RGBA).Pix)
				}
			}
			if bytes > 4<<20 {
				t.Fatalf("decoded image cache exceeds 4 MiB: %d", bytes)
			}
			screenFits(t, m)
		}
		typeText(m, "i")
		for _, size := range [][2]int{{61, 30}, {41, 15}, {20, 6}, {140, 40}} {
			send(m, tea.WindowSizeMsg{Width: size[0], Height: size[1]})
			screenFits(t, m)
			for _, img := range m.View().Images {
				if img.Clip == nil || !img.Clip.In(image.Rect(0, 1, m.width, m.height-1)) {
					t.Fatalf("bad clip at %v: %v", size, img.Clip)
				}
			}
		}
	}
}
