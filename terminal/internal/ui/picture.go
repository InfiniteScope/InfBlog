package ui

import (
	"context"
	"fmt"
	"image"
	"image/color"
	"strings"

	tea "charm.land/bubbletea/v2"
	"github.com/charmbracelet/x/ansi"

	"infblog/terminal/internal/content"
)

const (
	maxPictures = 8
	inlineSide  = content.PreviewSide
	maxZoom     = 4
)

// Per reader: eight 0.5 MiB previews, or two previews plus one 3 MiB detail.
// No disk or cross-session cache.
type gallery struct {
	cache                   map[string]*picture
	support                 tea.ImageSupportMsg
	pending                 int
	clock                   uint64
	index, zoom, panX, panY int
}

type picture struct {
	img     image.Image
	side    int
	used    uint64
	failed  bool
	request *pictureRequest
}

type pictureRequest struct {
	path   string
	side   int
	cancel context.CancelFunc
}

type pictureResult struct {
	request *pictureRequest
	img     image.Image
}

func inlineRows(width, height int) int {
	// Keep the slot stable while loading. Reserve enough space for diagrams,
	// but leave some of the surrounding text visible even on short screens.
	return max(3, min(max(width*9/32, height/3), height*2/3))
}

func (g *gallery) finish(v pictureResult) {
	g.pending--
	r := v.request
	r.cancel()
	p := g.cache[r.path]
	if p == nil || p.request != r {
		return // no longer visible, or superseded by another resolution
	}
	p.request = nil
	p.failed = v.img == nil
	if v.img != nil {
		p.img, p.side = v.img, r.side
		b := v.img.Bounds()
		if max(b.Dx(), b.Dy()) < r.side && b.Dx()*b.Dy() < content.PreviewPixels-1024 {
			// The original is already smaller. A larger request won't help.
			p.side = content.MaxDetailSide
		}
	}
}

func (m *model) targetSide(width, height int, detail bool) int {
	caps := m.photos.support
	if !m.color || caps.Protocol == tea.ImageProtocolHalfBlocks {
		return min(inlineSide, max(128, ((max(width, height*2)+127)/128)*128))
	}
	cw, ch := caps.CellWidth, caps.CellHeight
	if cw <= 0 || ch <= 0 {
		cw, ch = 10, 20
	}
	target := max(width*min(cw, 64), height*min(ch, 128))
	limit := inlineSide
	if detail {
		limit = content.MaxDetailSide
	}
	// Quantize, so a one-column resize doesn't repeatedly fetch the image.
	for _, bucket := range []int{256, 384, inlineSide, 896, content.MaxDetailSide} {
		if bucket >= target || bucket >= limit {
			return bucket
		}
	}
	return limit
}

func (m *model) loadVisibleImages() tea.Cmd {
	g := &m.photos
	if m.width < 20 || m.height < 6 || m.mode == "?" {
		g.cancelHidden(nil)
		return nil
	}
	wanted := make(map[string]int)
	var order []string
	add := func(path string, side int) {
		if _, ok := wanted[path]; !ok {
			if len(order) == maxPictures {
				return
			}
			order = append(order, path)
		}
		wanted[path] = max(wanted[path], side)
	}
	if m.showPicture {
		ref := m.active().doc.images[g.index]
		add(ref.Path, m.targetSide((m.width-2)*g.zoom, (m.height-4)*g.zoom, true))
	} else {
		for _, b := range m.layout() {
			p := b.pane
			if p.focus != reading || p.doc == nil || p.doc.offline || p.rendered != paperWidth(b.w) || p.rendering != 0 {
				continue
			}
			for _, f := range p.figures {
				if f.Row < p.scroll+textHeight(b.h) && f.Row+p.figureRows > p.scroll {
					add(p.doc.images[f.Index].Path, m.targetSide(p.rendered, p.figureRows, false))
				}
			}
		}
	}
	g.cancelHidden(wanted)
	if m.showPicture && wanted[order[0]] > inlineSide {
		g.makeRoom(wanted, 3)
	}
	if len(order) == 0 || g.pending >= 2 {
		return nil
	}
	if g.cache == nil {
		g.cache = make(map[string]*picture)
	}
	var cmds []tea.Cmd
	for _, path := range order {
		p := g.cache[path]
		if p == nil {
			p = &picture{}
			g.cache[path] = p
			limit := maxPictures
			if wanted[path] > inlineSide {
				limit = 3
			}
			g.makeRoom(wanted, limit)
		}
		g.clock++
		p.used = g.clock
		if p.request != nil || p.failed || p.side >= wanted[path] {
			continue
		}
		ctx, cancel := context.WithCancel(m.ctx)
		request := &pictureRequest{path, wanted[path], cancel}
		p.request = request
		g.pending++
		client := m.client
		cmds = append(cmds, func() tea.Msg {
			img, err := client.ImageAt(ctx, request.path, request.side)
			if err != nil {
				img = nil
			}
			return pictureResult{request, img}
		})
		if g.pending >= 2 {
			break
		}
	}
	return tea.Batch(cmds...)
}

func (g *gallery) cancelHidden(wanted map[string]int) {
	for path, p := range g.cache {
		if wanted[path] > inlineSide {
			continue
		}
		if p.request != nil && (wanted[path] == 0 || p.request.side > inlineSide) {
			p.request.cancel()
			p.request = nil
			if p.img == nil {
				delete(g.cache, path)
			}
		}
		if p.img != nil {
			b := p.img.Bounds()
			if max(b.Dx(), b.Dy()) > inlineSide || b.Dx()*b.Dy() > content.PreviewPixels {
				p.img = content.FitImage(p.img, inlineSide)
				p.side = inlineSide
			}
		}
	}
}

func (g *gallery) makeRoom(wanted map[string]int, limit int) {
	for len(g.cache) > limit {
		oldest := ""
		for path, p := range g.cache {
			if wanted[path] == 0 && (oldest == "" || p.used < g.cache[oldest].used) {
				oldest = path
			}
		}
		if oldest == "" {
			return
		}
		delete(g.cache, oldest)
	}
}

func (m *model) picture(p *pane) {
	if p.doc == nil || p.doc.loading || p.doc.failed {
		return
	}
	if len(p.doc.images) == 0 {
		m.hint = "此文没有可显示的站内插图"
		return
	}
	g := &m.photos
	g.index = 0
	centerRow := p.scroll + textHeight(m.box().h)/2
	best := len(p.lines) + m.height + 1
	for _, f := range p.figures {
		delta := f.Row + p.figureRows/2 - centerRow
		if d := max(delta, -delta); d < best {
			g.index, best = f.Index, d
		}
	}
	g.zoom, g.panX, g.panY = 1, 0, 0
	m.showPicture = true
}

func (m *model) pictureKey(key string) {
	g := &m.photos
	refs := m.active().doc.images
	switch key {
	case "esc", "i", "q", "enter":
		m.showPicture = false
	case "left", "[", "p":
		g.index = (g.index + len(refs) - 1) % len(refs)
		g.zoom, g.panX, g.panY = 1, 0, 0
	case "right", "]", "n":
		g.index = (g.index + 1) % len(refs)
		g.zoom, g.panX, g.panY = 1, 0, 0
	case "+", "=":
		g.zoom = min(maxZoom, g.zoom+1)
	case "-":
		g.zoom = max(1, g.zoom-1)
	case "0":
		g.zoom, g.panX, g.panY = 1, 0, 0
	case "h":
		g.panX -= max(2, m.width/10)
	case "l":
		g.panX += max(2, m.width/10)
	case "k", "up":
		g.panY -= max(1, m.height/10)
	case "j", "down":
		g.panY += max(1, m.height/10)
	case "r":
		if p := g.cache[refs[g.index].Path]; p != nil {
			p.failed = false
		}
	}
	g.panX = limitPan(g.panX, (g.zoom-1)*(m.width-2))
	g.panY = limitPan(g.panY, (g.zoom-1)*(m.height-4))
}

func limitPan(v, excess int) int {
	excess = max(0, excess)
	return max(-excess/2, min(v, (excess+1)/2))
}

func (m *model) pictureView() tea.View {
	g := &m.photos
	refs := m.active().doc.images
	ref := refs[g.index]
	row, _ := m.selected(m.active())
	lines := make([]string, m.height)
	caption := ref.Alt
	if caption == "" {
		caption = row.Title
	}
	label := fmt.Sprintf(" %d/%d · %d× ", g.index+1, len(refs), g.zoom)
	lines[0] = fit(m.badge(mint, label)+"  "+m.fg(lilac, caption), m.width)
	help := " ← → 切图    + − 缩放    0 还原    hjkl 平移    Esc 返回"
	if m.width < ansi.StringWidth(help) {
		help = " ← → 切图  +/- 缩放  Esc 返回"
	}
	if m.width < ansi.StringWidth(help) {
		help = " ← →  +/-  Esc"
	}
	lines[m.height-1] = fit(m.fg(muted, help), m.width)
	v := tea.View{AltScreen: true, MouseMode: tea.MouseModeCellMotion}
	m.drawPhoto(lines, &v.Images, ref.Path, 0, 0, m.width, false, image.Rect(1, 2, m.width-1, m.height-2), 2, m.height-4, g.zoom)
	v.Content = strings.Join(lines, "\n")
	return v
}

// Inline and enlarged images share clipping rules. Coordinates are relative
// to the pane until translated to the terminal's screen by ox/oy.
func (m *model) drawPhoto(lines []string, out *[]tea.Image, path string, ox, oy, lineWidth int, offline bool, viewport image.Rectangle, y, rows, zoom int) {
	visible := image.Rect(viewport.Min.X, y, viewport.Max.X, y+rows).Intersect(viewport)
	if visible.Empty() {
		return
	}
	p := m.photos.cache[path]
	if p == nil || p.img == nil {
		text := "正在读取插图…"
		if p != nil && p.failed {
			text = "插图不可用 · i 查看"
			if m.showPicture {
				text = "插图不可用 · r 重试"
			}
		}
		if offline {
			text = "i 查看插图"
		}
		at := (visible.Min.Y + visible.Max.Y) / 2
		lines[at] = fit(m.fg(muted, center(text, lineWidth)), lineWidth)
		return
	}
	w, h := viewport.Dx(), rows
	x := viewport.Min.X
	if zoom > 1 {
		b := p.img.Bounds()
		cw, ch := m.photos.support.CellWidth, m.photos.support.CellHeight
		if cw <= 0 || ch <= 0 || !m.color {
			cw, ch = 10, 20
		}
		cw, ch = min(cw, 64), min(ch, 128)
		w = max(1, min(w, h*ch*b.Dx()/(cw*b.Dy()))) * zoom
		h = max(1, min(h, viewport.Dx()*cw*b.Dy()/(ch*b.Dx()))) * zoom
		x += (viewport.Dx()-w)/2 - limitPan(m.photos.panX, w-viewport.Dx())
		y += (rows-h)/2 - limitPan(m.photos.panY, h-rows)
	}
	if m.color {
		clip := visible.Add(image.Pt(ox, oy))
		im := tea.Image{Image: p.img, X: x + ox, Y: y + oy, Width: w, Height: h, Clip: &clip}
		// A graphics renderer can allocate a canvas for the entire box, even
		// outside its clip. Submit only the visible source pixels when zoomed.
		if zoom > 1 {
			box := image.Rect(x, y, x+w, y+h)
			view := visible.Intersect(box)
			if view.Empty() {
				return
			}
			pixels := p.img.Bounds()
			rel := view.Sub(box.Min)
			crop := image.Rect(rel.Min.X*pixels.Dx()/w, rel.Min.Y*pixels.Dy()/h,
				(rel.Max.X*pixels.Dx()+w-1)/w, (rel.Max.Y*pixels.Dy()+h-1)/h).Add(pixels.Min)
			if sub, ok := p.img.(interface {
				SubImage(image.Rectangle) image.Image
			}); ok {
				im.Image = sub.SubImage(crop)
				im.Key = fmt.Sprintf("%p/%v", p.img, crop)
				im.X, im.Y = view.Min.X+ox, view.Min.Y+oy
				im.Width, im.Height = view.Dx(), view.Dy()
			}
		}
		*out = append(*out, im)
		return
	}
	mono := monochrome(p.img, w, h)
	for r := visible.Min.Y; r < visible.Max.Y; r++ {
		if r < y || r >= y+h {
			continue
		}
		row := center(mono[r-y], w)
		left, right := max(0, visible.Min.X-x), min(len(row), visible.Max.X-x)
		if left < right {
			lines[r] = fit(spaces(max(x, visible.Min.X))+row[left:right], lineWidth)
		}
	}
}

// Assume a 1:2 cell aspect ratio in monochrome terminals.
func monochrome(img image.Image, w, h int) []string {
	const shades = " .:-=+*#%@"
	rows := make([]string, h)
	b := img.Bounds()
	if b.Empty() {
		return rows
	}
	cols := min(w, max(1, h*2*b.Dx()/b.Dy()))
	height := min(h, max(1, w*b.Dy()/(2*b.Dx())))
	for y := 0; y < height; y++ {
		line := make([]byte, cols)
		for x := range line {
			pixel := img.At(b.Min.X+x*b.Dx()/cols, b.Min.Y+y*b.Dy()/height)
			level := int(color.GrayModel.Convert(pixel).(color.Gray).Y)
			line[x] = shades[level*len(shades)/256]
		}
		rows[(h-height)/2+y] = string(line)
	}
	return rows
}
