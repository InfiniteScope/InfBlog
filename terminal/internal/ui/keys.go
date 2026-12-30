package ui

import (
	"math/rand"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	tea "charm.land/bubbletea/v2"
	"github.com/charmbracelet/x/ansi"
)

var help = []string{
	"InfBlog    /    键盘与命令",
	"",
	"1…6         切换目录",
	"↑ ↓  j k    选择条目 / 滚动正文",
	"← →  h l    目录 · 列表 · 预览",
	"Enter       阅读 / 展开外链",
	"/           筛选列表 / 文内搜索",
	"n  N        下一处 / 上一处",
	"g  G        开头 / 末尾",
	"PgUp PgDn   翻页",
	"u           打开或隐藏原文地址",
	"i           放大附近插图 / 返回正文",
	"← →         上一张 / 下一张",
	"+ -  0      放大、缩小、复原（支持滚轮）",
	"h j k l     平移放大的插图",
	"r           重试加载插图",
	"r           更新目录 / 重读",
	"Esc         返回 / 清除筛选",
	"q           返回或退出",
	"Ctrl+C      退出终端",
	"",
	"v  Ctrl+W   左右分屏",
	"s           上下分屏",
	"w           切换窗格",
	"z           放大或还原当前窗格",
	"t           新标签",
	"Tab  ⇧Tab   切换标签",
	"x           关闭窗格或标签",
	"",
	":           输入命令",
	"Tab         命令补全",
	"↑ ↓         历史命令",
	"",
	"cd posts    cd updates    cd tech",
	"cd docs     cd feed       cd friends",
	"cat 2       find Java     random",
	"tab docs    split         vsplit",
	"zoom        close         exit",
}

func (m *model) change(id string) tea.Cmd {
	if id == "" {
		m.hint = "目录不存在 · ? 查看用法"
		return nil
	}
	*m.active() = pane{folder: id}
	return m.load(id, false)
}

func (m *model) add(id string) tea.Cmd {
	if len(m.tabs) >= maxTabs {
		m.hint = "最多打开 6 个标签"
		return nil
	}
	if id == "" {
		id = m.active().folder
	}
	m.tabs = append(m.tabs, &tab{panes: []*pane{{folder: id}}})
	m.current = len(m.tabs) - 1
	return m.load(id, false)
}

func (m *model) split(horizontal bool) {
	t := m.tab()
	if len(t.panes) == 1 {
		dup := *m.active()
		// The original pane owns any formatting command still in flight.
		dup.rendering = 0
		t.panes = append(t.panes, &dup)
	}
	t.zoom = false
	t.horizontal = horizontal
	t.active = 1 - t.active
}

func (m *model) close() {
	t := m.tab()
	if len(t.panes) > 1 {
		t.panes = []*pane{t.panes[1-t.active]}
		t.active, t.zoom = 0, false
	} else if len(m.tabs) > 1 {
		m.tabs = slices.Delete(m.tabs, m.current, m.current+1)
		m.current = max(0, m.current-1)
	} else {
		m.hint = "按 q 退出"
	}
}

func (m *model) zoom() {
	t := m.tab()
	if len(t.panes) < 2 {
		m.hint = "v 左右分屏 · s 上下分屏"
		return
	}
	t.zoom = !t.zoom
}

func (m *model) box() box {
	for _, b := range m.layout() {
		if b.pane == m.active() {
			return b
		}
	}
	return box{m.active(), m.width, max(1, m.height-4)}
}

func (m *model) move(delta int) tea.Cmd {
	p := m.active()
	b := m.box()
	switch {
	case m.mode == "?":
		m.helpOffset = bound(m.helpOffset+delta, len(help)-b.h)
	case p.focus == directories:
		idx := bound(folderIndex(p.folder)+delta, len(folders)-1)
		if p.folder == folders[idx].id {
			return nil
		}
		cmd := m.change(folders[idx].id)
		p.focus = directories
		return cmd
	case p.focus == reading:
		p.scroll = bound(p.scroll+delta, lastLine(p, b.h))
		p.match = -1
	case p.focus == preview || p.focus == link:
		lines := m.previewLines(p, b.w-4, b.h-1, true)
		p.previewScroll = bound(p.previewScroll+delta, len(lines)-b.h+1)
	default:
		p.index = bound(p.index+delta, len(m.rows(p))-1)
	}
	return nil
}

func bound(v, limit int) int { return max(0, min(v, limit)) }

func (m *model) nextMatch(direction int, include bool) {
	p := m.active()
	if p.term == "" || len(p.lines) == 0 {
		return
	}
	start := 1
	if include {
		start = 0
	}
	count := len(p.lines)
	from := p.scroll
	if !include && p.match >= 0 {
		from = p.match
	}
	p.match = -1
	term := strings.ToLower(p.term)
	for i := start; i < count+start; i++ {
		pos := (from + direction*i + count) % count
		if strings.Contains(strings.ToLower(ansi.Strip(p.lines[pos])), term) {
			p.match = pos
			p.scroll = min(pos, lastLine(p, m.box().h))
			m.hint = "匹配于第 " + strconv.Itoa(pos+1) + " 行 · n / N"
			return
		}
	}
	m.hint = "未找到匹配内容"
}

func (m *model) back(quit bool) tea.Cmd {
	p := m.active()
	switch {
	case p.focus == link:
		p.focus = p.previous
		p.previewScroll = 0
	case p.focus != files:
		p.leave()
	case p.filter != "":
		p.filter = ""
		p.index = 0
	case m.tab().zoom:
		m.tab().zoom = false
	case quit:
		return tea.Quit
	}
	return nil
}

func (m *model) key(k tea.KeyPressMsg) tea.Cmd {
	key := k.String()
	m.hint = ""
	if key == "ctrl+c" {
		return tea.Quit
	}
	if m.showPicture {
		m.pictureKey(key)
		return nil
	}
	if m.mode == "?" {
		switch key {
		case "j", "down":
			return m.move(1)
		case "k", "up":
			return m.move(-1)
		case "pgdown", "space":
			return m.move(m.box().h - 1)
		case "pgup":
			return m.move(1 - m.box().h)
		case "esc", "q", "?", "enter":
			m.mode = ""
		}
		return nil
	}
	if m.mode != "" {
		return m.edit(k)
	}
	t, p := m.tab(), m.active()
	switch key {
	case "q", "esc":
		return m.back(key == "q")
	case "?":
		m.mode = "?"
		m.helpOffset = 0
	case "/", "：", ":":
		m.mode = ":"
		if key == "/" {
			m.mode = "/"
		}
		m.input = ""
		m.cursor = len(m.history)
	case "1", "2", "3", "4", "5", "6":
		return m.change(folders[int(key[0]-'1')].id)
	case "down", "j":
		return m.move(1)
	case "up", "k":
		return m.move(-1)
	case "home", "g":
		return m.move(-1 << 29)
	case "end", "G":
		return m.move(1 << 29)
	case "pgdown", "space", "ctrl+f":
		return m.move(max(1, m.box().h-3))
	case "pgup", "ctrl+b":
		return m.move(-max(1, m.box().h-3))
	case "h", "left":
		if p.focus == files {
			p.focus = directories
		} else if p.focus != directories {
			return m.back(false)
		}
	case "l", "right", "enter":
		switch p.focus {
		case directories:
			p.focus = files
		case files:
			if key == "enter" {
				return m.open(p)
			}
			if _, ok := m.selected(p); ok {
				p.focus = preview
			}
		case preview:
			return m.open(p)
		case link:
			return m.back(false)
		}
	case "r":
		if p.focus == reading {
			if p.doc != nil && p.doc.loading {
				return nil
			}
			return m.open(p)
		}
		return m.load(p.folder, true)
	case "i":
		if p.focus == reading {
			m.picture(p)
		}
	case "u":
		if p.focus == link {
			return m.back(false)
		}
		if _, ok := m.selected(p); ok {
			p.previous, p.focus = p.focus, link
			p.previewScroll = 0
		}
	case "n", "N":
		if p.focus == reading {
			step := 1
			if key == "N" {
				step = -1
			}
			m.nextMatch(step, false)
		}
	case "t":
		return m.add("")
	case "tab", "shift+tab":
		step := 1
		if key == "shift+tab" {
			step = -1
		}
		m.current = (m.current + step + len(m.tabs)) % len(m.tabs)
	case "x":
		m.close()
	case "v", "s", "ctrl+w":
		m.split(key == "s")
	case "w":
		if len(t.panes) > 1 {
			t.active = 1 - t.active
		}
	case "z":
		m.zoom()
	}
	return nil
}

func (m *model) edit(k tea.KeyPressMsg) tea.Cmd {
	switch k.String() {
	case "esc":
		m.mode, m.input = "", ""
	case "ctrl+u":
		m.input = ""
	case "backspace", "ctrl+h":
		_, size := utf8.DecodeLastRuneInString(m.input)
		m.input = m.input[:len(m.input)-size]
	case "up", "down":
		if m.mode != ":" {
			return nil
		}
		delta := 1
		if k.String() == "up" {
			delta = -1
		}
		m.cursor = bound(m.cursor+delta, len(m.history))
		m.input = ""
		if m.cursor < len(m.history) {
			m.input = m.history[m.cursor]
		}
	case "tab":
		if m.mode == ":" {
			m.input = complete(m.input)
		}
	case "enter":
		value, mode := strings.TrimSpace(m.input), m.mode
		m.input, m.mode = "", ""
		if mode == "/" {
			if m.active().focus == reading {
				m.active().term = value
				m.active().match = -1
				m.nextMatch(1, true)
			} else {
				m.filter(value)
			}
			return nil
		}
		if value == "" {
			return nil
		}
		m.history = append(m.history, value)
		if len(m.history) > 40 {
			m.history = m.history[1:]
		}
		return m.execute(value)
	default:
		if k.Text != "" {
			m.input = bounded(m.input + k.Text)
		}
	}
	return nil
}

func complete(line string) string {
	options := []string{"cd ", "find ", "cat ", "open ", "ls", "split", "vsplit", "zoom", "tab ", "random", "close", "exit", "help"}
	prefix := ""
	for _, verb := range []string{"cd ", "ls ", "tab "} {
		if strings.HasPrefix(line, verb) {
			prefix = verb
			options = nil
			break
		}
	}
	for _, f := range folders {
		options = append(options, prefix+f.id)
	}
	match := ""
	for _, candidate := range options {
		if strings.HasPrefix(candidate, line) {
			if match != "" {
				return line
			}
			match = candidate
		}
	}
	if match != "" {
		return match
	}
	return line
}

func (m *model) filter(text string) {
	p := m.active()
	p.leave()
	p.filter = text
	p.index = 0
}

func (m *model) execute(value string) tea.Cmd {
	fields := strings.Fields(value)
	if len(fields) == 0 {
		return nil
	}
	verb, arg := fields[0], strings.Join(fields[1:], " ")
	id := folderName(arg)
	p := m.active()
	if folder := folderName(verb); folder != "" {
		return m.change(folder)
	}
	if _, err := strconv.Atoi(verb); err == nil {
		verb, arg = "open", verb
	}
	switch verb {
	case "cd", "ls", "dir":
		if arg == "" || arg == ".." || arg == "~" || arg == "/" {
			m.filter("")
			if verb == "cd" {
				p.focus = directories
			}
			return nil
		}
		return m.change(id)
	case "find", "search":
		m.filter(arg)
	case "cat", "read", "open", "random":
		if id != "" {
			return m.change(id)
		}
		rows := m.rows(p)
		idx := p.index
		if verb == "random" && len(rows) > 0 {
			idx = rand.Intn(len(rows))
		} else if arg != "" {
			if n, err := strconv.Atoi(arg); err == nil {
				idx = n - 1
			} else {
				idx = -1
				for i, row := range rows {
					if row.ID == arg || strings.Contains(strings.ToLower(row.Title), strings.ToLower(arg)) {
						idx = i
						break
					}
				}
			}
		}
		if idx < 0 || idx >= len(rows) {
			m.hint = "未找到条目"
			return nil
		}
		p.index = idx
		return m.open(p)
	case "split", "vsplit":
		m.split(verb == "split")
	case "tab":
		if id == "" && arg != "" {
			m.hint = "目录不存在"
			return nil
		}
		return m.add(id)
	case "zoom":
		m.zoom()
	case "close", "q":
		m.close()
	case "exit":
		return tea.Quit
	case "help", "?":
		m.mode = "?"
		m.helpOffset = 0
	default:
		m.hint = "未识别命令 · ? 查看用法"
	}
	return nil
}
