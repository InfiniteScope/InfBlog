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

func TestReducedPreviewRemainsUpgradeable(t *testing.T) {
	for _, reduced := range []bool{true, false} {
		ctx, cancel := context.WithCancel(t.Context())
		request := &pictureRequest{path: "/uploads/a.png", side: content.PreviewSide, cancel: cancel}
		p := &picture{request: request}
		g := gallery{cache: map[string]*picture{request.path: p}, pending: 1}
		g.finish(pictureResult{request: request, img: image.NewRGBA(image.Rect(0, 0, 320, 192)), resized: reduced})
		if ctx.Err() == nil || (p.side == content.MaxDetailSide) == reduced {
			t.Fatalf("wrong detail eligibility: %t %d", reduced, p.side)
		}
	}
}

func (s *illustratedSite) Body(context.Context, string, string) (string, bool, error) {
	return s.article, false, nil
}

func (s *illustratedSite) ImageVariant(ctx context.Context, path string, size int) (image.Image, bool, error) {
	if ctx.Err() != nil {
		return nil, false, ctx.Err()
	}
	s.requests = append(s.requests, path)
	s.sizes = append(s.sizes, size)
	if s.failing {
		return nil, false, errors.New("unavailable")
	}
	return content.FitImage(image.NewGray(image.Rect(0, 0, size, size/2)), size), true, nil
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

func TestPreviewToDetailReusesImage(t *testing.T) {
	for _, protocol := range []tea.ImageProtocol{tea.ImageProtocolKitty, tea.ImageProtocolHalfBlocks} {
		t.Run(protocol.String(), func(t *testing.T) {
			m, s := illustrated(t, "![图一](/images/one.png)\n\n"+strings.Repeat("正文\n\n", 25), true)
			send(m, tea.ImageSupportMsg{Protocol: protocol, CellWidth: 8, CellHeight: 16})
			before := m.View().Images[0]
			_, cmd := m.Update(tea.KeyPressMsg{Code: 'i', Text: "i"})
			preview := m.View().Images[0]
			if protocol == tea.ImageProtocolKitty && (preview.Image != before.Image || before.Width != preview.Width || before.Height != preview.Height) {
				t.Fatalf("needless Kitty re-upload before detail arrived: %+v -> %+v", before, preview)
			}
			run(m, cmd)
			typeText(m, "+++0ii++0i")
			want := 1
			if protocol == tea.ImageProtocolKitty {
				want++
			}
			if len(s.requests) != want {
				t.Fatalf("expected %d image requests, got %v", want, s.sizes)
			}
		})
	}
}

func TestVisibleImagesShareBudget(t *testing.T) {
	g := gallery{cache: map[string]*picture{
		"detail": {img: image.NewRGBA(image.Rect(0, 0, 1024, 768)), side: content.MaxDetailSide},
		"first":  {img: image.NewRGBA(image.Rect(0, 0, 512, 256)), side: inlineSide},
		"second": {img: image.NewRGBA(image.Rect(0, 0, 512, 256)), side: inlineSide},
	}}
	want := map[string]int{"detail": inlineSide, "first": inlineSide, "second": inlineSide}
	g.makeRoom(want)
	if g.cache["detail"].side != content.MaxDetailSide {
		t.Fatal("discarded a reusable detail")
	}
	want["third"] = inlineSide
	g.makeRoom(want)
	if g.cache["detail"].side != inlineSide || g.cache["detail"].pixels() > content.PreviewPixels {
		t.Fatal("failed to reserve the fourth visible preview")
	}
}

func TestMonochromeZoomOnlyDrawsCrop(t *testing.T) {
	img := image.NewGray(image.Rect(0, 0, 120, 84))
	for i := range img.Pix {
		img.Pix[i] = byte(i * 17)
	}
	for _, box := range []image.Rectangle{image.Rect(0, 0, 130, 30), image.Rect(0, 0, 110, 80)} {
		all := monochrome(img, box, box)
		part := image.Rect(8, 3, 67, 28)
		view := monochrome(img, box, part)
		if len(view) != part.Dy() {
			t.Fatal("allocated hidden rows")
		}
		for row, line := range view {
			if line != all[row+part.Min.Y][part.Min.X:part.Max.X] {
				t.Fatal("crop differs from full-size rendering")
			}
		}
	}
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

func TestSwitchToLargeFigurePreservesPreviousPreview(t *testing.T) {
	first := &picture{img: image.NewRGBA(image.Rect(0, 0, 1000, 720)), side: content.MaxDetailSide}
	g := gallery{cache: map[string]*picture{"first": first}}
	g.makeRoom(map[string]int{"second": content.MaxDetailSide})
	if g.cache["first"] != first || first.side != inlineSide || first.pixels() > content.PreviewPixels || first.img == nil {
		t.Fatal("returning to the original page would download the figure again")
	}
	want := map[string]int{"first": content.ArticleSide}
	g.planArticle(want, []string{"first"})
	if want["first"] > first.side {
		t.Fatal("returning to the original page would refetch the thumbnail")
	}
}

func TestTwoGraphicsImagesKeepResolutionOnScroll(t *testing.T) {
	for _, proto := range []tea.ImageProtocol{tea.ImageProtocolKitty, tea.ImageProtocolITerm2, tea.ImageProtocolSixel, tea.ImageProtocolHalfBlocks} {
		t.Run(proto.String(), func(t *testing.T) {
			s := &illustratedSite{article: "![one](/images/a.png)\n\n![two](/images/b.png)\n\n" + strings.Repeat("正文\n\n", 20)}
			m := newModel(t.Context(), s, "posts", "", "", true)
			run(m, m.Init())
			send(m, tea.ImageSupportMsg{Protocol: proto, CellWidth: 10, CellHeight: 20})
			send(m, tea.WindowSizeMsg{Width: 108, Height: 36})
			press(m, tea.KeyEnter)
			for range 3 {
				typeText(m, strings.Repeat("j", 27)+strings.Repeat("k", 27))
			}
			want := content.ArticleSide
			if proto == tea.ImageProtocolHalfBlocks {
				want = inlineSide
			}
			if len(s.sizes) != 2 || s.sizes[0] != want || s.sizes[1] != want {
				t.Fatalf("unstable resolution or extra downloads: %v", s.sizes)
			}
			total := 0
			for _, cached := range m.photos.cache {
				total += len(cached.img.(*image.RGBA).Pix)
			}
			if total > 4<<20 {
				t.Fatalf("cache size %d", total)
			}
		})
	}
}

func TestPictureResolutionTracksWindow(t *testing.T) {
	m := newModel(t.Context(), &fakeSite{}, "posts", "", "", true)
	m.photos.support = tea.ImageSupportMsg{Protocol: tea.ImageProtocolKitty, CellWidth: 10, CellHeight: 20}
	if m.targetSide(40, 12, false) != inlineSide || m.targetSide(96, 27, false) != content.ArticleSide || m.targetSide(96, 27, true) != content.MaxDetailSide {
		t.Fatal("pixel budget does not follow terminal window")
	}
	m.photos.support.Protocol = tea.ImageProtocolHalfBlocks
	if m.targetSide(160, 45, true) != inlineSide {
		t.Fatal("unnecessary full decode in a character terminal")
	}
}

// On Windows Terminal a moved Sixel is erased, then uploaded again. The
// reading position can change; the placement and pixel identity must not.
func TestSixelScrollUsesStablePlacement(t *testing.T) {
	for _, proto := range []tea.ImageProtocol{tea.ImageProtocolSixel, tea.ImageProtocolITerm2} {
		s := &illustratedSite{article: strings.Repeat("prefix\n\n", 4) + "![River](/images/one.png)\n\n" + strings.Repeat("body\n\n", 38) + "![Forest](/images/two.png)\n\nLast paragraph."}
		m := newModel(t.Context(), s, "posts", "", "", true)
		run(m, m.Init())
		send(m, tea.WindowSizeMsg{Width: 108, Height: 35})
		send(m, tea.ImageSupportMsg{Protocol: proto, CellWidth: 8, CellHeight: 16})
		press(m, tea.KeyEnter)
		p := m.active()
		if len(p.figures) != 2 || p.figureRows != 0 || p.dockRows < 3 || len(m.View().Images) != 1 {
			t.Fatalf("missing dock: %+v", p.figures)
		}
		first := m.View().Images[0]
		for _, key := range "jjjjkkkkjjjkkk" {
			before := p.scroll
			typeText(m, string(key))
			if before == p.scroll {
				t.Fatal("no motion")
			}
			all := m.View().Images
			if len(all) != 1 || first.Image != all[0].Image || first.X != all[0].X || first.Y != all[0].Y || first.Height != all[0].Height || *first.Clip != *all[0].Clip {
				t.Fatal("overlay moved on scroll")
			}
		}
		// No gap in reading progress when the final figure consumes rows.
		for p.scroll < lastLine(p, m.box().h) {
			before := p.scroll
			typeText(m, "j")
			if p.scroll != before+1 {
				t.Fatalf("skipped %d -> %d", before, p.scroll)
			}
		}
		if !strings.Contains(m.View().Content, "Last paragraph.") || len(m.View().Images) != 1 {
			t.Fatal("last lines hidden behind image")
		}
		typeText(m, "i")
		if m.photos.index != 1 {
			t.Fatal("gallery opened wrong image")
		}
		press(m, tea.KeyEsc)
		send(m, tea.WindowSizeMsg{Width: 42, Height: 16})
		screenFits(t, m)
		typeText(m, "G")
		if !strings.Contains(m.View().Content, "Last paragraph.") {
			t.Fatal("resize hid final text")
		}
		send(m, tea.ImageSupportMsg{Protocol: tea.ImageProtocolKitty, CellWidth: 8, CellHeight: 16})
		if p.dockRows != 0 || p.figureRows == 0 {
			t.Fatal("Kitty should retain moving inline placement")
		}
	}
}
