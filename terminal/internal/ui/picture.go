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

// Keep the decoded pixels in the session only. Reuse details until the
// visible images need the space, including after leaving the gallery.
type gallery struct {
	cache                   map[string]*picture
	support                 tea.ImageSupportMsg
	probing                 bool
	pending                 int
	clock                   uint64
	index, zoom, panX, panY int
}

type picture struct {
	img       image.Image
	side      int
	reduced   bool
	used      uint64
	failed    bool
	request   *pictureRequest
	mono      []string
	monoWidth int
}

type pictureRequest struct {
	path   string
	side   int
	cancel context.CancelFunc
}

type pictureResult struct {
	request *pictureRequest
	img     image.Image
	resized bool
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
		p.reduced = false
		p.mono = nil
		b := v.img.Bounds()
		if !v.resized && max(b.Dx(), b.Dy()) < r.side && b.Dx()*b.Dy() < content.ImageBudget(r.side)-2*r.side {
			// The original is already smaller. A larger request won't help.
			p.side = content.MaxDetailSide
		}
	}
}

func (m *model) targetSide(width, height int, detail bool) int {
	caps := m.photos.support
	// A single server preview covers every character-cell zoom. Graphics
	// terminals can request a denser article or detail variant.
	if !m.color || caps.Protocol == tea.ImageProtocolHalfBlocks {
		return inlineSide
	}
	cw, ch := caps.CellWidth, caps.CellHeight
	if cw <= 0 || ch <= 0 {
		cw, ch = 10, 20
	}
	w, h := width*min(cw, 64), height*min(ch, 128)
	if max(w, h) <= inlineSide && w*h <= content.PreviewPixels {
		return inlineSide
	}
	if !detail {
		return content.ArticleSide
	}
	return content.MaxDetailSide
}

func (m *model) loadVisibleImages() tea.Cmd {
	g := &m.photos
	if m.width < 20 || m.height < 6 || m.mode == "?" {
		g.cancelHidden(nil)
		return nil
	}
	wanted := make(map[string]int, maxPictures)
	var order [maxPictures]string
	count := 0
	add := func(path string, side int) {
		if _, ok := wanted[path]; !ok {
			if count == maxPictures {
				return
			}
			order[count] = path
			count++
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
			if p.dockRows > 0 {
				if n := p.dockIndex(b.h); n >= 0 {
					add(p.doc.images[n].Path, m.targetSide(p.rendered, p.dockHeight(), false))
				}
				continue
			}
			for _, f := range p.figures {
				if f.Row < p.scroll+textHeight(b.h) && f.Row+p.figureRows > p.scroll {
					add(p.doc.images[f.Index].Path, m.targetSide(p.rendered, p.figureRows, false))
				}
			}
		}
	}
	if !m.showPicture {
		g.planArticle(wanted, order[:count])
	}
	g.cancelHidden(wanted)
	if count == 0 || g.pending >= 2 {
		return nil
	}
	g.makeRoom(wanted)
	if g.cache == nil {
		g.cache = make(map[string]*picture)
	}
	var cmds []tea.Cmd
	if m.color && !g.probing && g.support.Protocol == tea.ImageProtocolAuto {
		// Hide terminal negotiation latency behind the first image download.
		g.probing = true
		cmds = append(cmds, tea.RequestImageSupport)
	}
	for _, path := range order[:count] {
		p := g.cache[path]
		if p == nil {
			p = &picture{}
			g.cache[path] = p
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
			img, resized, err := client.ImageVariant(ctx, request.path, request.side)
			if err != nil {
				img = nil
			}
			return pictureResult{request, img, resized}
		})
		if g.pending >= 2 {
			break
		}
	}
	return tea.Batch(cmds...)
}

// Budget one preview per visible path, then assign the remaining space
// to graphics terminals. Keep both neighboring diagrams at a stable size
// while scrolling. In a dense split prefer already visible sharp images.
func (g *gallery) planArticle(wanted map[string]int, order []string) {
	const extra = content.ArticlePixels - content.PreviewPixels
	slots := (maxPictures - len(order)) * content.PreviewPixels / extra
	for _, warm := range []bool{true, false} {
		for _, path := range order {
			p := g.cache[path]
			loading := p != nil && p.request != nil && p.request.side == content.ArticleSide
			// A cache-pressure downgrade must not trigger an immediate
			// round trip on returning to the page. Explicit zoom still
			// requests a full detail.
			if p != nil && p.reduced {
				wanted[path] = inlineSide
				continue
			}
			// Capability detection runs alongside the first request. Don't
			// restart it when a terminal falls back to half-blocks.
			if warm && loading {
				wanted[path] = content.ArticleSide
			}
			if wanted[path] != content.ArticleSide || warm != (loading || p != nil && p.side >= content.ArticleSide) {
				continue
			}
			if slots == 0 {
				wanted[path] = inlineSide
			} else {
				slots--
			}
		}
	}
}

func (g *gallery) cancelHidden(wanted map[string]int) {
	for path, p := range g.cache {
		if p.request != nil && p.request.side > wanted[path] {
			p.request.cancel()
			p.request = nil
			if p.img == nil {
				delete(g.cache, path)
			}
		}
	}
}

func (p *picture) pixels() int {
	if p == nil || p.img == nil {
		return 0
	}
	b := p.img.Bounds()
	return b.Dx() * b.Dy()
}

func (p *picture) shrink(side int) {
	p.img = content.FitImage(p.img, side)
	p.side = side
	p.reduced = side == inlineSide
	p.mono = nil
}

// Reserve the worst case for each new or in-flight request. Old versions
// of a visible image are replaced, never added as another cache entry.
func (g *gallery) makeRoom(wanted map[string]int) {
	const maxPixels = maxPictures * content.PreviewPixels
	count, pixels := len(g.cache), 0
	for _, p := range g.cache {
		pixels += p.pixels()
	}
	for path, side := range wanted {
		p := g.cache[path]
		if p == nil {
			count++
		} else if p.side >= side || p.failed {
			continue
		}
		pixels += content.ImageBudget(side) - p.pixels()
	}
	for count > maxPictures || pixels > maxPixels {
		oldest := ""
		for path, p := range g.cache {
			if wanted[path] == 0 && (oldest == "" || p.used < g.cache[oldest].used) {
				oldest = path
			}
		}
		if oldest == "" {
			// A split or resize needs several previews at once. Only now
			// downsample retained details that are still on screen.
			for path, p := range g.cache {
				if pixels <= maxPixels {
					break
				}
				n := p.pixels()
				if n > content.ImageBudget(wanted[path]) {
					p.shrink(wanted[path])
					pixels -= n - p.pixels()
				}
			}
			break
		}
		// When switching to another large diagram, a small copy of the
		// previous one usually still fits. Keep it for the return to prose.
		old := g.cache[oldest]
		pixels -= old.pixels()
		if count <= maxPictures && old.pixels() > content.PreviewPixels && pixels+content.PreviewPixels <= maxPixels {
			old.shrink(inlineSide)
			break
		}
		count--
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
	if index := p.dockIndex(m.box().h); index >= 0 {
		g.index = index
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
	waitingForDetail := m.showPicture && p != nil && p.request != nil &&
		(m.photos.support.Protocol == tea.ImageProtocolSixel || m.photos.support.Protocol == tea.ImageProtocolITerm2)
	if p == nil || p.img == nil || waitingForDetail {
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
	b := p.img.Bounds()
	if b.Empty() {
		return
	}
	cw, ch := m.photos.support.CellWidth, m.photos.support.CellHeight
	if cw <= 0 || ch <= 0 || !m.color {
		cw, ch = 10, 20
	}
	cw, ch = min(cw, 64), min(ch, 128)
	if zoom > 1 {
		w = max(1, min(w, h*ch*b.Dx()/(cw*b.Dy()))) * zoom
		h = max(1, min(h, viewport.Dx()*cw*b.Dy()/(ch*b.Dx()))) * zoom
		x += (viewport.Dx()-w)/2 - limitPan(m.photos.panX, w-viewport.Dx())
		y += (rows-h)/2 - limitPan(m.photos.panY, h-rows)
	} else if m.color {
		// While the high-resolution request is in flight, keep the preview
		// in its existing box. Kitty can move it without uploading a scaled
		// copy that will be discarded as soon as the request finishes.
		if m.showPicture && p.request != nil {
			pane := m.active()
			if pane.rendered > 0 && pane.figureRows > 0 {
				w, h = min(w, pane.rendered), min(h, pane.figureRows)
			}
		}
		// Omit whole cells of transparent letterboxing. Keep the same
		// fitted image size, centering and clipping as FitContain.
		pw, ph := b.Dx()*ch, b.Dy()*cw
		w, h = min(w, (h*pw+ph-1)/ph), min(h, (w*ph+pw-1)/pw)
		x += (viewport.Dx() - w) / 2
		y += (rows - h) / 2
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
	// Monochrome terminals don't have the renderer's pixel cache. Scrolling
	// only changes which rows are visible, not their pixel values.
	box := image.Rect(0, 0, w, h)
	part := box.Intersect(visible.Sub(image.Pt(x, y)))
	if part.Empty() {
		return
	}
	mono := p.mono
	start := 0
	if zoom > 1 {
		// Never allocate a 4×4 canvas for a zoomed/panned view.
		mono = monochrome(p.img, box, part)
		start = part.Min.Y
	} else if p.monoWidth != w || len(mono) != h {
		p.monoWidth = w
		mono = monochrome(p.img, box, box)
		p.mono = mono
	}
	prefix := spaces(x + part.Min.X)
	suffix := spaces(lineWidth - x - part.Max.X)
	for r := part.Min.Y; r < part.Max.Y; r++ {
		lines[y+r] = prefix + mono[r-start] + suffix
	}
}

// Assume a 1:2 cell aspect ratio in monochrome terminals.
func monochrome(img image.Image, box, part image.Rectangle) []string {
	const shades = " .:-=+*#%@"
	rows := make([]string, part.Dy())
	b := img.Bounds()
	w, h := box.Dx(), box.Dy()
	cols := min(w, max(1, h*2*b.Dx()/b.Dy()))
	height := min(h, max(1, w*b.Dy()/(2*b.Dx())))
	x0, y0 := (w-cols)/2, (h-height)/2
	region := part.Intersect(image.Rect(x0, y0, x0+cols, y0+height))
	blank := spaces(part.Dx())
	line := []byte(blank)
	for y := part.Min.Y; y < part.Max.Y; y++ {
		if y < region.Min.Y || y >= region.Max.Y {
			rows[y-part.Min.Y] = blank
			continue
		}
		sy := b.Min.Y + (y-y0)*b.Dy()/height
		for x := region.Min.X; x < region.Max.X; x++ {
			sx := b.Min.X + (x-x0)*b.Dx()/cols
			level := int(color.GrayModel.Convert(img.At(sx, sy)).(color.Gray).Y)
			line[x-part.Min.X] = shades[level*len(shades)/256]
		}
		rows[y-part.Min.Y] = string(line)
	}
	return rows
}
