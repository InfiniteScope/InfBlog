package ui

import (
	"image"
	"strings"
	"testing"

	tea "charm.land/bubbletea/v2"
)

// A full trip through one image, including two visits and several zoom steps.
// Use the same generated source for all protocols. This measures the model
// and the number of acquisitions, not network time or the TTY's paint cost.
func BenchmarkPictureRevisit(b *testing.B) {
	for _, protocol := range []tea.ImageProtocol{tea.ImageProtocolKitty, tea.ImageProtocolHalfBlocks} {
		b.Run(protocol.String(), func(b *testing.B) {
			site := &illustratedSite{article: "![sample](/images/a.png)\n\n" + strings.Repeat("text\n\n", 24)}
			m := newModel(b.Context(), site, "posts", "", "", true)
			run(m, m.Init())
			send(m, tea.ImageSupportMsg{Protocol: protocol, CellWidth: 8, CellHeight: 16})
			send(m, tea.WindowSizeMsg{Width: 100, Height: 32})
			press(m, tea.KeyEnter)
			b.ReportAllocs()
			var calls int
			for b.Loop() {
				// Always start with an empty cache.
				m.photos.cache = nil
				site.requests, site.sizes = site.requests[:0], site.sizes[:0]
				send(m, tea.WindowSizeMsg{Width: 100, Height: 32})
				for _, key := range "i+++0iijki" {
					press(m, key)
					_ = m.View()
				}
				calls += len(site.requests)
			}
			b.ReportMetric(float64(calls)/float64(b.N), "loads/trip")
		})
	}
}

func BenchmarkPictureMonochromeScroll(b *testing.B) {
	m := newModel(b.Context(), &fakeSite{}, "posts", "", "", false)
	img := image.NewRGBA(image.Rect(0, 0, 256, 192))
	m.photos.cache = map[string]*picture{"sample": {img: img}}
	viewport := image.Rect(0, 0, 96, 26)
	lines := make([]string, 26)
	var out []tea.Image
	b.ReportAllocs()
	i := 0
	for b.Loop() {
		m.drawPhoto(lines, &out, "sample", 0, 0, 96, false, viewport, -i%16, 26, 1)
		i++
	}
}
