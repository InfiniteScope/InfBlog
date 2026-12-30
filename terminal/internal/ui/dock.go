package ui

import (
	"fmt"
	"image"
	"strings"

	tea "charm.land/bubbletea/v2"
	"github.com/charmbracelet/x/ansi"
)

// Sixel and iTerm2 overlays have no cheap "move this placement" operation.
// Keep one picture stationary while its caption scrolls through the text.
// The visible picture, load plan and gallery shortcut share one selection.
func (p *pane) dockIndex(h int) int {
	if p.dockRows <= 0 || p.doc == nil {
		return -1
	}
	height := textHeight(h)
	next := -1
	for _, f := range p.figures {
		if f.Row >= p.scroll+height {
			break
		}
		if f.Row < p.scroll {
			if f.Row >= p.scroll-min(p.dockRows, 6) {
				next = f.Index
			}
			continue
		}
		// Start with the first caption: dense galleries must not skip an image.
		if f.Row < p.scroll+height-p.dockRows || next < 0 {
			return f.Index
		}
		break
	}
	return next
}

func (p *pane) dockHeight() int {
	if p.dockRows >= 6 {
		return p.dockRows - 1
	}
	return p.dockRows
}

func (m *model) dock(b box, lines []string, images *[]tea.Image, x, y int) {
	p := b.pane
	index := p.dockIndex(b.h)
	if index < 0 {
		return
	}
	margin := (b.w - p.rendered) / 2
	width := p.rendered
	top := b.h - textHeight(b.h)
	end := b.h - p.dockRows
	// Captions in the document still occupy one searchable line each.
	for _, fig := range p.figures {
		i := top + fig.Row - p.scroll
		if i < top || i >= end {
			continue
		}
		label := fmt.Sprintf("图 %02d", fig.Index+1)
		if ref := p.doc.images[fig.Index]; ref.Alt != "" {
			label += "  " + ref.Alt
		}
		ink := muted
		if fig.Index == index {
			ink = blue
		}
		if p.match == fig.Row && p.term != "" {
			ink = gold
		}
		lines[i] = fit(spaces(margin)+m.fg(ink, center(ansi.Truncate(label, width, "…"), width)), b.w)
	}
	// Bubble Tea enables hardware scrolling on Unix, even over SSH to
	// Windows. Ultraviolet hashes cell contents (not styles) to detect
	// shifted rows. A hardware scroll invalidates every overlay below it.
	// Distinguish the text rows in the two existing blank margin cells
	// so these panes use cell diffs. Do not alter the article or its width.
	for i := top; i < end; i++ {
		lines[i] = fixedRow(lines[i], y+i)
	}
	// No text may be painted behind the graphics region, even for one
	// refresh. That would make Bubble Tea erase and resend the entire image.
	for i := end; i < b.h; i++ {
		lines[i] = spaces(b.w)
	}
	ref := p.doc.images[index]
	if p.dockHeight() != p.dockRows {
		label := fmt.Sprintf(" 图 %02d  %s", index+1, ref.Alt)
		label = ansi.Truncate(strings.TrimRight(label, " "), max(1, width-11), "…")
		lines[end] = fit(spaces(margin)+pair(m.fg(blue, label), m.fg(muted, "i 放大 "), width), b.w)
		end++
	}
	viewport := image.Rect(margin, end, margin+width, b.h)
	m.drawPhoto(lines, images, ref.Path, x, y, b.w, p.doc.offline, viewport, end, p.dockHeight(), 1)
}

func (m *model) pageStep() int {
	b := m.box()
	p := b.pane
	if p.focus == reading && p.dockRows > 0 {
		// A page must not skip paragraphs between two consecutive figures.
		return max(1, textHeight(b.h)-p.dockRows-1)
	}
	return max(1, b.h-3)
}

// The eleven single-cell typographic spaces U+2000..U+200A encode
// 121 distinct screen rows. The UI caps terminal height at 120.
func fixedRow(line string, row int) string {
	if !strings.HasSuffix(line, "  ") {
		return line
	}
	return line[:len(line)-2] + string([]rune{0x2000 + rune(row/11), 0x2000 + rune(row%11)})
}
