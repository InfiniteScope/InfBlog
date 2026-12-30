package ui

import (
	"fmt"
	"image"
	"strings"

	tea "charm.land/bubbletea/v2"
	"github.com/charmbracelet/x/ansi"

	"infblog/terminal/internal/content"
)

func paperWidth(w int) int { return min(96, w-4) }
func textHeight(h int) int {
	if h >= 9 {
		return h - 3
	}
	return h - 1
}
func lastLine(p *pane, h int) int {
	end := len(p.lines) - textHeight(h)
	if p.dockRows == 0 || len(p.figures) == 0 {
		return max(0, end)
	}
	// Allow the final text to clear the preview, but never scroll through
	// the empty rows of a preview that's no longer in view.
	leave := p.figures[len(p.figures)-1].Row + min(p.dockRows, 6) + 1
	return max(0, end, min(end+p.dockRows, leave))
}

func (m *model) details(row content.Entry) string {
	var meta []string
	if row.Date != "" {
		meta = append(meta, m.fg(mint, row.Date))
	}
	if row.Detail != "" {
		meta = append(meta, m.fg(blue, row.Detail))
	}
	return strings.Join(meta, m.fg(edge, "  /  "))
}

func (m *model) illustrate(b box, lines []string, images *[]tea.Image, x, y int) {
	p := b.pane
	if p.focus != reading || p.doc == nil || m.mode == "?" || p.rendered != paperWidth(b.w) {
		return
	}
	if p.dockRows > 0 {
		m.dock(b, lines, images, x, y)
		return
	}
	top := b.h - textHeight(b.h)
	margin := (b.w - p.rendered) / 2
	viewport := image.Rect(margin, top, margin+p.rendered, b.h)
	scroll := bound(p.scroll, lastLine(p, b.h))
	for _, f := range p.figures {
		row := top + f.Row - scroll
		if row >= b.h || row+p.figureRows < top {
			continue
		}
		ref := p.doc.images[f.Index]
		m.drawPhoto(lines, images, ref.Path, x, y, b.w, p.doc.offline, viewport, row, p.figureRows, 1)
		if caption := row + p.figureRows; caption >= top && caption < b.h {
			label := fmt.Sprintf("图 %02d", f.Index+1)
			if ref.Alt != "" {
				label += "  " + ref.Alt
			}
			ink := muted
			if p.match == f.Row+p.figureRows && p.term != "" {
				ink = gold
			}
			lines[caption] = fit(spaces(margin)+m.fg(ink, center(ansi.Truncate(label, p.rendered, "…"), p.rendered)), b.w)
		}
	}
}

func (m *model) paper(b box) []string {
	lines := make([]string, b.h)
	p := b.pane
	row, _ := m.selected(p)
	d := p.doc
	width := paperWidth(b.w)
	margin := spaces((b.w - width) / 2)
	top := b.h - textHeight(b.h)
	if d != nil {
		state := ""
		switch {
		case d.failed:
			state = "暂时无法读取 · r 重试"
		case d.loading:
			state = "正在读取正文…"
		case p.rendered == 0:
			state = "正在排版…"
		case d.raw == "":
			state = "暂无正文"
		}
		prefix := ""
		if len(m.tab().panes) > 1 && p == m.active() {
			prefix = m.fg(mint, "› ")
		}
		if d.bulletinLabel != "" && top != 3 {
			prefix += m.fg(gold, d.bulletinLabel+" · ")
		}
		lines[0] = margin + fit(prefix+m.fg(lilac, row.Title), width)
		if top == 3 {
			note := "Esc 返回"
			if p.rendering != 0 {
				note = "重排中…"
			}
			meta := m.details(row)
			if d.bulletinLabel != "" {
				meta = m.fg(gold, d.bulletinLabel) + "  " + m.fg(blue, row.Detail) + "  " + m.fg(muted, row.Date)
			}
			lines[1] = margin + pair(meta, m.fg(muted, note), width)
		}
		if state != "" {
			lines[top] = margin + m.fg(muted, state)
		} else {
			start := bound(p.scroll, len(p.lines))
			room := b.h - top
			if p.dockIndex(b.h) >= 0 {
				room -= p.dockRows
			}
			for i, line := range p.lines[start:min(len(p.lines), start+room)] {
				if p.match == p.scroll+i && p.term != "" {
					// A match may straddle Markdown formatting escapes.
					lines[top+i] = spaces(len(margin)-2) + m.fg(gold, "› ") + m.badge(gold, fit(ansi.Strip(line), width))
				} else {
					lines[top+i] = margin + fit(line, width)
				}
			}
		}
	}
	for i, s := range lines {
		lines[i] = fit(s, b.w)
	}
	return lines
}

func (m *model) previewLines(p *pane, w, h int, expanded bool) []string {
	e, ok := m.selected(p)
	if !ok {
		return nil
	}
	var rows []string
	wrap := func(s string, c int) {
		if s == "" {
			return
		}
		for _, line := range strings.Split(ansi.Hardwrap(s, w, false), "\n") {
			if c > 0 {
				line = m.fg(c, line)
			}
			rows = append(rows, line)
		}
	}
	if p.focus != link && h >= 15 && w >= 25 {
		for i, line := range illustration(p.folder) {
			rows = append(rows, m.fg([]int{mint, mint, blue, blue, lilac, lilac}[i], center(line, w)))
		}
		rows = append(rows, "")
	} else if h >= 9 {
		rows = append(rows, "")
	}
	if meta := m.details(e); meta != "" {
		rows = append(rows, fit(meta, w))
	}
	if h >= 14 {
		rows = append(rows, "")
	}
	wrap(e.Title, lilac)
	if p.focus == link {
		rows = append(rows, "")
		wrap(e.URL, mint)
	}
	if e.Summary != "" && e.Summary != e.Title {
		rows = append(rows, "")
		wrap(e.Summary, 0)
	}
	if len(e.Tags) > 0 {
		var tags []string
		for i, tag := range e.Tags[:min(len(e.Tags), 3)] {
			tags = append(tags, m.fg([]int{blue, gold, mint}[i], "#"+tag))
		}
		rows = append(rows, "", fit(strings.Join(tags, "  "), w))
	}
	if p.focus != link {
		action := "↵ 阅读全文"
		if content.IsBulletin(p.folder) {
			action = "↵ 站内阅读"
		} else if !readable(p.folder) {
			action = "↵ 查看原文地址"
		}
		if !expanded && len(rows)+2 > h && h > 4 {
			rows = append(rows[:h-2], m.fg(muted, "…  → 完整预览"))
		} else {
			rows = append(rows, "")
		}
		rows = append(rows, m.fg(mint, action))
	}
	return rows
}

// Plain fixed-width glyphs stay aligned over SSH without a patched font.
func illustration(id string) []string {
	switch id {
	case "docs":
		return []string{
			"   .----.      .----.   ",
			"  / ____ \\    / ____ \\  ",
			" | | .--. \\__/ .--. | | ",
			" | | ---- |  | ---- | | ",
			" | |______|  |______| | ",
			"  '-------.__.-------'  ",
		}
	case "tech", "feed", "updates":
		return []string{
			"           .   +        ",
			"          :|:      .    ",
			"     .   :|||.    :|:   ",
			" .  :|: .|||||:  :|||.  ",
			" :::||||||||||||:|||||: ",
			" '   '   '|||''   '|'   ",
		}
	default:
		return []string{
			"       .-====-.    +    ",
			"  +  .%####*++:'.   _.- ",
			"    :###%***+::.-=~' .  ",
			"  .-+###*+:-=~'   .-'   ",
			" (____.-=~' .  .-'    + ",
			"        '----'   .      ",
		}
	}
}
