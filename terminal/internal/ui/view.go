package ui

import (
	"fmt"
	"strings"

	tea "charm.land/bubbletea/v2"
	"github.com/charmbracelet/x/ansi"

	"infblog/terminal/internal/content"
)

// The same palette must work on an SSH session with no TTY on the server.
// Use the 256-colour cube and leave paragraph text in the user's own colours.
const (
	ink   = 234
	muted = 146
	edge  = 60
	mint  = 116
	blue  = 111
	lilac = 147
	gold  = 222
	sage  = 151
	coral = 210
)

func (m *model) fg(c int, s string) string {
	if !m.color || s == "" {
		return s
	}
	return fmt.Sprintf("\x1b[38;5;%dm%s\x1b[0m", c, s)
}

func (m *model) badge(c int, s string) string {
	if !m.color {
		return s
	}
	return fmt.Sprintf("\x1b[1;38;5;%d;48;5;%dm%s\x1b[0m", ink, c, s)
}

func fit(s string, w int) string {
	if w <= 0 {
		return ""
	}
	text := ansi.Truncate(s, w, "…")
	return text + spaces(w-ansi.StringWidth(text))
}
func spaces(n int) string           { return strings.Repeat(" ", max(n, 0)) }
func center(s string, w int) string { return spaces((w-ansi.StringWidth(s))/2) + s }
func pair(left, right string, w int) string {
	avail := w - ansi.StringWidth(right)
	if avail < 5 || right == "" {
		return fit(left, w)
	}
	return fit(left, avail-1) + " " + right
}
func window[T any](lines []T, start, h int) []T {
	start = bound(start, len(lines)-h)
	return lines[start:min(len(lines), start+h)]
}

type box struct {
	pane *pane
	w, h int
}

// Collapse a split to its active pane when neither orientation fits. Both
// selections and the user's preferred direction survive a terminal resize.
func (m *model) layout() []box {
	t := m.tab()
	w, h := m.width, m.height-2
	if m.height >= 11 {
		h -= 3
	}
	h = max(1, h)
	if len(t.panes) == 2 && !t.zoom && m.mode != "?" {
		if w >= 69 && (!t.horizontal || h < 15) {
			a := (w - 1) / 2
			return []box{{t.panes[0], a, h}, {t.panes[1], w - a - 1, h}}
		}
		if h >= 15 {
			a := (h - 1) / 2
			return []box{{t.panes[0], w, a}, {t.panes[1], w, h - a - 1}}
		}
	}
	return []box{{m.active(), w, h}}
}

func (m *model) tabsLine() string {
	p := m.active()
	name := "InfBlog"
	if m.width >= 34 {
		name = ">_ InfBlog"
	}
	left := m.fg(mint, " "+name) + "  "
	var labels []string
	for i, t := range m.tabs {
		title := fmt.Sprintf("%d ~/%s", i+1, t.panes[t.active].folder)
		if i == m.current {
			if !m.color {
				title = "[" + title + "]"
			}
			title = m.badge(lilac, " "+title+" ")
		} else {
			title = m.fg(muted, " "+title+" ")
		}
		labels = append(labels, title)
	}
	bar := strings.Join(labels, " ")
	if ansi.StringWidth(left+bar) > m.width-2 {
		bar = labels[m.current]
	}
	left += bar
	right := m.fg(muted, "infsh ")
	switch {
	case m.offline(p):
		right = m.fg(gold, "离线缓存 ")
	case len(m.tab().panes) > 1:
		label := "pane"
		if m.tab().zoom {
			label = "zoom"
		}
		right = m.fg(mint, fmt.Sprintf("%s %d/2 ", label, m.tab().active+1))
	case len(m.tabs) > 1:
		right = m.fg(muted, fmt.Sprintf("%d/%d ", m.current+1, len(m.tabs)))
	}
	if ansi.StringWidth(left+right)+1 > m.width {
		if len(m.tab().panes) > 1 || m.offline(p) {
			left = m.fg(blue, " ~/"+p.folder)
		} else {
			return left
		}
	}
	return pair(left, right, m.width)
}
func (m *model) offline(p *pane) bool {
	if p.doc != nil {
		return p.doc.offline
	}
	l := m.lists[p.folder]
	return l != nil && l.offline
}

func (m *model) prompt() string {
	p := m.active()
	if m.mode == "?" {
		return m.fg(mint, " ?  ") + m.fg(muted, "↑ ↓ 滚动   Esc 返回")
	}
	if m.mode != "" {
		s := m.input
		if excess := ansi.StringWidth(s) - m.width + 6; excess > 0 {
			s = ansi.TruncateLeft(s, excess, "")
		}
		return " " + m.fg(mint, m.mode) + " " + s + m.fg(lilac, "▌")
	}
	if m.hint != "" {
		return m.fg(gold, " "+m.hint)
	}
	if m.width < 54 {
		switch p.focus {
		case reading:
			if content.IsBulletin(p.folder) {
				return m.fg(muted, " u 原文  Esc 返回")
			}
			return m.fg(muted, " i 插图  u 地址  Esc 返回")
		case link:
			return m.fg(muted, " 复制地址  Esc 返回")
		}
		if m.width < 34 {
			return m.fg(muted, " : 命令   / 筛选")
		}
		return m.fg(blue, " ~/"+p.folder) + m.fg(muted, "   : 命令   / 筛选")
	}
	msg := ": 输入命令   / 筛选   v 分屏"
	if p.focus == reading {
		msg = "/ 搜索   i 插图   u 原文   ? 帮助"
		if content.IsBulletin(p.folder) {
			msg = "/ 搜索   u 原文   Esc 返回"
		}
	}
	if p.focus == link {
		msg = "选择地址复制   Esc 返回"
	}
	return m.fg(mint, " guest") + m.fg(muted, "@") + "infblog   " + m.fg(blue, "~/"+p.folder) + "  " + m.fg(lilac, "›") + "  " + m.fg(muted, msg)
}

func (m *model) status() string {
	p := m.active()
	b := m.box()
	name, color, keys := "NORMAL", mint, "h 目录   j/k 选择   ↵ 打开   l 预览   ? 帮助   q 退出 "
	count := len(m.rows(p))
	pos := min(count, p.index+1)
	progress := fmt.Sprintf("%d / %d", pos, count)
	switch {
	case m.mode == "?":
		name, color, keys = "HELP", blue, "↑ ↓ 滚动   Esc 返回 "
		progress = fmt.Sprintf("%d / %d", min(len(help), m.helpOffset+b.h), len(help))
	case m.mode != "" || m.hint != "" && m.height < 11:
		if m.height < 11 {
			return m.prompt()
		}
		name, color, keys, progress = "COMMAND", gold, "Tab 补全   ↑ ↓ 历史   Esc 取消 ", ""
		if m.mode == "/" {
			name, keys = "FIND", "↵ 搜索   Esc 取消 "
		}
	case p.focus == reading:
		name, color, keys = "READ", lilac, "j/k 滚动   / 搜索   u 原文   Esc 返回 "
		// Match the web reader's scrollTop / scrollable height, including
		// SSH handoff and terminal resizes. A one-screen document is complete.
		progress = "100%"
		if end := lastLine(p, b.h); end > 0 {
			progress = fmt.Sprintf("%d%%", min(100, (p.scroll*100+end/2)/end))
		}
		if len(p.lines) == 0 {
			progress = "…"
		}
	case p.focus == link || p.focus == preview:
		name, color, keys = "VIEW", blue, "↑ ↓ 滚动   Esc 返回 "
	case p.focus == directories:
		name, color, keys = "DIR", gold, "↑ ↓ 切换目录   → 列表   ? 帮助 "
	}
	left := m.badge(color, " "+name+" ") + "  " + progress
	if m.width < ansi.StringWidth(left+keys)+3 {
		keys = "? 帮助  q 退出 "
		if p.focus == reading {
			keys = "? 帮助  / 搜索 "
		}
		if m.width < ansi.StringWidth(left+keys)+1 {
			keys = "? 帮助 "
		}
	}
	if m.width < ansi.StringWidth(left+keys)+1 {
		return left
	}
	return pair(left, m.fg(muted, keys), m.width)
}

func (m *model) View() tea.View {
	if m.showPicture && m.width >= 20 && m.height >= 6 && m.active().doc != nil {
		return m.pictureView()
	}
	v := tea.View{AltScreen: true}
	v.Content = m.screen(&v.Images)
	// Preserve native mouse selection on pages with links to copy.
	if m.active().focus == reading {
		v.MouseMode = tea.MouseModeCellMotion
	}
	return v
}

func (m *model) screen(images *[]tea.Image) string {
	if m.width < 20 || m.height < 6 {
		return fit("InfBlog · q 退出", m.width)
	}
	lines := []string{m.tabsLine()}
	wide := m.height >= 11
	rule := m.fg(edge, strings.Repeat("─", m.width))
	if wide {
		lines = append(lines, rule)
	}
	boxes := m.layout()
	body := m.paneView(boxes[0])
	m.illustrate(boxes[0], body, images, 0, len(lines))
	if len(boxes) == 2 {
		other := m.paneView(boxes[1])
		if boxes[0].w == m.width {
			m.illustrate(boxes[1], other, images, 0, len(lines)+len(body)+1)
			body = append(body, rule)
			body = append(body, other...)
		} else {
			m.illustrate(boxes[1], other, images, boxes[0].w+1, len(lines))
			separator := m.fg(edge, "│")
			for i, line := range other {
				body[i] += separator + line
			}
		}
	}
	lines = append(lines, body...)
	if wide {
		lines = append(lines, rule, m.prompt())
	}
	lines = append(lines, m.status())
	for i, s := range lines {
		lines[i] = fit(s, m.width)
	}
	return strings.Join(lines, "\n")
}

func (m *model) mintFor(p *pane) int {
	if p != m.active() {
		return muted
	}
	return mint
}

func (m *model) paneView(b box) []string {
	p, w, h := b.pane, b.w, b.h
	switch {
	case m.mode == "?":
		lines := make([]string, h)
		for i, text := range window(help, m.helpOffset, h) {
			if i+m.helpOffset == 0 {
				text = m.fg(mint, text)
			}
			lines[i] = fit(spaces(max(1, (w-48)/2))+text, w)
		}
		return lines
	case p.focus == reading:
		return m.paper(b)
	case p.focus == link || p.focus == preview:
		title := "预览"
		if p.focus == link {
			title = "原文地址"
		}
		lines := make([]string, h)
		lines[0] = fit(m.heading(p, title, "Esc 返回", w), w)
		text := m.previewLines(p, w-4, h-1, true)
		block := window(text, p.previewScroll, h-1)
		for i := 1; i < h; i++ {
			if i <= len(block) {
				lines[i] = "  " + block[i-1]
			}
			lines[i] = fit(lines[i], w)
		}
		return lines
	}
	cols := []column{}
	if w >= 100 || p.focus == directories {
		n := 17
		if w < 46 {
			n = w
		}
		cols = append(cols, column{n, m.tree(p, n, h)})
		w -= n + 1
	}
	if w > 0 {
		extra := 0
		if w >= 64 {
			extra = min(64, w*46/100)
		}
		n := w
		if extra > 0 {
			n -= extra + 1
		}
		cols = append(cols, column{n, m.files(p, n, h)})
		if extra > 0 {
			lines := []string{m.heading(p, "预览", "", extra)}
			for _, s := range m.previewLines(p, extra-4, h-1, false) {
				lines = append(lines, "  "+s)
			}
			cols = append(cols, column{extra, lines})
		}
	}
	return m.columns(cols, h)
}

type column struct {
	width int
	lines []string
}

func (m *model) columns(cols []column, h int) []string {
	lines := make([]string, h)
	for row := 0; row < h; row++ {
		for col, c := range cols {
			if col > 0 {
				lines[row] += m.fg(edge, "│")
			}
			s := ""
			if row < len(c.lines) {
				s = c.lines[row]
			}
			lines[row] += fit(s, c.width)
		}
	}
	return lines
}

func (m *model) heading(p *pane, title, right string, w int) string {
	lead := "  "
	if len(m.tab().panes) > 1 && p == m.active() {
		lead = "› "
	}
	return pair(m.fg(m.mintFor(p), lead+title), m.fg(muted, right+"  "), w)
}

func (m *model) tree(p *pane, w, h int) []string {
	rows := []string{m.heading(p, "目录", "", w)}
	selected := folderIndex(p.folder)
	if h >= 10 {
		rows = append(rows, "")
	}
	room := h - len(rows)
	start := bound(selected-room/2, len(folders)-room)
	for i := start; i < min(start+room, len(folders)); i++ {
		if i == 4 && h >= 10 {
			rows = append(rows, "")
		}
		f := folders[i]
		num := fmt.Sprintf("%d", i+1)
		title := "  " + num + "  " + f.name
		if selected == i {
			title = "› " + num + "  " + f.name
			if p.focus == directories && p == m.active() {
				title = m.badge(f.color, fit(title, w))
			} else {
				title = m.fg(f.color, title)
			}
		} else {
			title = "  " + m.fg(f.color, num) + "  " + f.name
		}
		rows = append(rows, title)
	}
	return rows
}

func (m *model) files(p *pane, w, h int) []string {
	rows := m.rows(p)
	title := folders[folderIndex(p.folder)].name
	if p.filter != "" {
		title += "  /" + p.filter
	}
	right := fmt.Sprintf("%02d", len(rows))
	if m.offline(p) {
		right = "离线"
	}
	lines := []string{m.heading(p, title, right, w)}
	if h >= 10 {
		lines = append(lines, "")
	}
	if len(rows) == 0 {
		msg := "这里还没有内容"
		l := m.lists[p.folder]
		switch {
		case l == nil || l.loading:
			msg = "正在读取目录…"
		case l.err == content.ErrRSSUnavailable:
			msg = "线上仅开放 1/3/5"
		case l.err != nil:
			msg = "暂不可用 · r 重试"
		case p.filter != "":
			msg = "无匹配 · Esc 清除"
		}
		return append(lines, " "+m.fg(muted, msg))
	}
	room := h - len(lines)
	start := bound(p.index-room/2, len(rows)-room)
	for i, row := range window(rows, start, room) {
		idx := i + start
		label := fmt.Sprintf("%02d", idx+1)
		left := "  " + label + "  "
		date := ""
		if w >= 38 && len(row.Date) >= 10 && row.Date[4] == '-' && row.Date[7] == '-' && digits(row.Date[5:7]) && digits(row.Date[8:10]) {
			date = row.Date[5:10] + " "
		}
		if idx == p.index {
			left = "› " + label + "  "
			title := pair(left+row.Title, date, w-2)
			if p.focus == files && p == m.active() {
				lines = append(lines, " "+m.badge(lilac, title))
			} else {
				lines = append(lines, " "+m.fg(blue, title))
			}
		} else {
			title := pair(m.fg(muted, left)+row.Title, m.fg(muted, date), w-2)
			lines = append(lines, " "+title)
		}
	}
	return lines
}

func digits(s string) bool {
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}
