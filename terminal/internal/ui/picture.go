package ui

import (
	"image"
	"image/color"
	"strings"

	tea "charm.land/bubbletea/v2"
	"infblog/terminal/internal/content"
)

type picture struct {
	pending bool
	img     image.Image
}
type pictureResult struct {
	request *picture
	img     image.Image
}

// No request (even to the blog's own image service) until i is pressed.
func (m *model) picture(doc *article) tea.Cmd {
	if doc == nil || doc.loading || doc.failed {
		return nil
	}
	if doc.picture != nil && (doc.picture.pending || doc.picture.img != nil) {
		m.showPicture = true
		return nil
	}
	path := content.FirstImage(doc.raw)
	if path == "" {
		m.hint = "此文没有可显示的站内插图"
		return nil
	}
	m.showPicture = true
	req := &picture{pending: true}
	doc.picture = req
	ctx, client := m.ctx, m.client
	return func() tea.Msg {
		img, err := client.Image(ctx, path)
		if err != nil {
			img = nil
		}
		return pictureResult{req, img}
	}
}

func (m *model) pictureView(pic *picture) tea.View {
	row, _ := m.selected(m.active())
	lines := make([]string, m.height)
	lines[0] = m.fg(lilac, fit(" "+row.Title, m.width))
	lines[m.height-1] = fit(m.badge(mint, " IMAGE ")+"   i / Esc 返回", m.width)
	w, h := m.width-2, m.height-4
	var v tea.View
	v.AltScreen = true
	switch {
	case pic == nil || pic.pending:
		lines[m.height/2] = center("正在读取插图…", m.width)
	case pic.img == nil:
		lines[m.height/2] = center("插图暂不可用", m.width)
	case m.color:
		// Bubble Tea chooses Kitty, iTerm2, Sixel or coloured half-blocks
		// after negotiating capabilities for this session on the first image.
		v.Images = []tea.Image{{Image: pic.img, X: 1, Y: 2, Width: w, Height: h}}
	default:
		for i, s := range monochrome(pic.img, w, h) {
			lines[2+i] = center(s, m.width)
		}
	}
	v.Content = strings.Join(lines, "\n")
	return v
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
