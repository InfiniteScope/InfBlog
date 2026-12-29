// Package ui is the session-local InfBlog reader shared by CLI and SSH.
package ui

import (
	"context"
	"image"
	"strings"
	"unicode"

	tea "charm.land/bubbletea/v2"
	"github.com/charmbracelet/x/ansi"

	"infblog/terminal/internal/content"
)

const maxTabs = 6

var folders = []struct {
	id, name string
	color    int
}{
	{"posts", "博客文章", blue},
	{"updates", "网站动态", mint},
	{"tech", "科技快报", gold},
	{"docs", "文库档案", lilac},
	{"feed", "友链动态", coral},
	{"friends", "友链名录", sage},
}

func folderIndex(id string) int {
	for i, f := range folders {
		if f.id == id {
			return i
		}
	}
	return 0
}

func folderName(s string) string {
	s = strings.Trim(strings.TrimPrefix(s, "~"), "/")
	switch s {
	case "blog":
		return "posts"
	case "digest":
		return "tech"
	}
	for _, f := range folders {
		if f.id == s || f.name == s {
			return f.id
		}
	}
	return ""
}

func readable(id string) bool { return id == "posts" || id == "docs" || id == "updates" }

// Even input pasted at a prompt must not introduce terminal control sequences.
func plain(s string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsSpace(r) {
			return ' '
		}
		if unicode.IsControl(r) || unicode.Is(unicode.Bidi_Control, r) {
			return -1
		}
		return r
	}, s)
}

func bounded(s string) string {
	if len(s) > 1024 {
		s = s[:1024]
	}
	return ansi.Truncate(plain(s), 240, "")
}

type source interface {
	Index(context.Context, string) ([]content.Entry, bool, error)
	Body(context.Context, string, string) (string, bool, error)
	Image(context.Context, string) (image.Image, error)
}

type listing struct {
	entries          []content.Entry
	loading, offline bool
	err              error
}

type article struct {
	raw                      string
	picture                  *picture
	loading, offline, failed bool
}

type focus int

const (
	files focus = iota
	directories
	preview
	reading
	link
)

type pane struct {
	seek                  float64
	folder, filter, slug  string
	index                 int
	focus                 focus
	previous              focus
	doc                   *article
	lines                 []string
	rendered, rendering   int
	scroll, previewScroll int
	term                  string
	match                 int
}

type tab struct {
	panes            []*pane
	active           int
	horizontal, zoom bool
}

type model struct {
	ctx                context.Context
	client             source
	color              bool
	showPicture        bool
	width, height      int
	lists              map[string]*listing
	tabs               []*tab
	current            int
	mode, input, hint  string
	history            []string
	cursor, helpOffset int
}

func New(ctx context.Context, client *content.Client, folder, slug, filter string, color bool) tea.Model {
	return NewAt(ctx, client, folder, slug, filter, color, 0)
}

// NewAt transfers the first article's relative reading position from the web.
func NewAt(ctx context.Context, client *content.Client, folder, slug, filter string, color bool, fraction float64) tea.Model {
	m := newModel(ctx, client, folder, slug, filter, color)
	if slug != "" && fraction > 0 {
		m.active().seek = min(1, fraction)
	}
	return m
}

func newModel(ctx context.Context, client source, folder, slug, filter string, color bool) *model {
	id := folderName(folder)
	if id == "" {
		id = "posts"
	}
	first := &pane{folder: id, slug: slug, filter: bounded(filter)}
	return &model{ctx: ctx, client: client, color: color, width: 80, height: 24,
		lists: make(map[string]*listing), tabs: []*tab{{panes: []*pane{first}}}}
}
func (m *model) tab() *tab     { return m.tabs[m.current] }
func (m *model) active() *pane { t := m.tab(); return t.panes[t.active] }

func (m *model) rows(p *pane) []content.Entry {
	l := m.lists[p.folder]
	if l == nil {
		return nil
	}
	if p.filter == "" {
		return l.entries
	}
	q := strings.ToLower(p.filter)
	var matches []content.Entry
	for _, e := range l.entries {
		if strings.Contains(strings.ToLower(e.Title+" "+e.Detail+" "+strings.Join(e.Tags, " ")), q) {
			matches = append(matches, e)
		}
	}
	return matches
}

func (m *model) selected(p *pane) (content.Entry, bool) {
	rows := m.rows(p)
	if p.index < 0 || p.index >= len(rows) {
		return content.Entry{}, false
	}
	return rows[p.index], true
}

// Results carry the original request pointer. No goroutine mutates the model,
// and late responses cannot replace a different article or a newer request.
type indexResult struct {
	id      string
	request *listing
	entries []content.Entry
	offline bool
	err     error
}
type bodyResult struct {
	request *article
	text    string
	offline bool
	err     error
}
type formatted struct {
	pane  *pane
	doc   *article
	width int
	lines []string
}

func (m *model) load(id string, refresh bool) tea.Cmd {
	old := m.lists[id]
	if old != nil && (old.loading || !refresh && old.err == nil) {
		return nil
	}
	req := &listing{loading: true}
	// Keep the old selection usable during a refresh.
	if old != nil {
		req.entries = old.entries
		req.offline = old.offline
	}
	m.lists[id] = req
	ctx, client := m.ctx, m.client
	return func() tea.Msg {
		rows, offline, err := client.Index(ctx, id)
		return indexResult{id, req, rows, offline, err}
	}
}

func (m *model) done(result indexResult) tea.Cmd {
	l := m.lists[result.id]
	if l != result.request {
		return nil
	}
	l.loading = false
	l.err = result.err
	if l.err != nil {
		if len(l.entries) > 0 {
			l.offline = true
		}
		return nil
	}
	previous := make(map[*pane]string)
	for _, t := range m.tabs {
		for _, p := range t.panes {
			if p.folder != result.id {
				continue
			}
			if row, ok := m.selected(p); ok {
				previous[p] = row.ID
			}
		}
	}
	l.entries = result.entries
	l.offline = result.offline
	var cmds []tea.Cmd
	for _, t := range m.tabs {
		for _, p := range t.panes {
			if p.folder != result.id {
				continue
			}
			wanted := previous[p]
			jump := p.slug != ""
			if jump {
				wanted = p.slug
				p.slug = ""
			}
			p.index = 0
			if wanted == "" {
				continue
			}
			found := false
			for i, row := range m.rows(p) {
				if row.ID != wanted {
					continue
				}
				p.index = i
				found = true
				if jump {
					seek := p.seek
					cmds = append(cmds, m.open(p))
					p.seek = seek
				}
				break
			}
			if !found {
				p.leave()
				if jump && p == m.active() {
					m.hint = "未找到指定条目，已返回目录"
				}
			}
		}
	}
	return tea.Batch(cmds...)
}

func (p *pane) leave() {
	p.seek = 0
	p.focus = files
	p.slug = ""
	p.doc = nil
	p.lines = nil
	p.rendered, p.rendering = 0, 0
	p.scroll, p.previewScroll = 0, 0
	p.term = ""
	p.match = -1
}

func (m *model) open(p *pane) tea.Cmd {
	e, ok := m.selected(p)
	if !ok {
		return nil
	}
	p.leave()
	if !readable(p.folder) {
		p.focus = link
		p.previous = files
		return nil
	}
	p.focus = reading
	a := &article{loading: true}
	p.doc = a
	ctx, client, id := m.ctx, m.client, p.folder
	return func() tea.Msg {
		text, offline, err := client.Body(ctx, id, e.ID)
		return bodyResult{a, text, offline, err}
	}
}

func (m *model) Init() tea.Cmd { return m.load(m.active().folder, false) }

func (m *model) Update(msg tea.Msg) (tea.Model, tea.Cmd) {
	var cmd tea.Cmd
	switch v := msg.(type) {
	case tea.WindowSizeMsg:
		m.width = min(max(1, v.Width), 260)
		m.height = min(max(1, v.Height), 120)
	case indexResult:
		cmd = m.done(v)
	case bodyResult:
		a := v.request
		a.loading, a.offline, a.failed, a.raw = false, v.offline, v.err != nil, v.text
	case pictureResult:
		v.request.pending = false
		v.request.img = v.img
	case formatted:
		p := v.pane
		if p.doc == v.doc && p.rendering == v.width {
			// Keep the position relative to the article on a line-width change.
			if len(p.lines) > 0 {
				p.scroll = p.scroll * len(v.lines) / len(p.lines)
			}
			p.lines, p.rendered, p.rendering = v.lines, v.width, 0
			p.match = -1
		}
	case tea.KeyPressMsg:
		cmd = m.key(v)
	case tea.PasteMsg:
		if m.mode == "/" || m.mode == ":" {
			m.input = bounded(m.input + v.Content)
		}
	case tea.MouseWheelMsg:
		if m.showPicture {
			break
		}
		switch v.Button {
		case tea.MouseWheelDown:
			cmd = m.move(3)
		case tea.MouseWheelUp:
			cmd = m.move(-3)
		}
	}
	if m.showPicture && m.active().doc == nil {
		m.showPicture = false
	}
	return m, tea.Batch(cmd, m.reflow())
}

// Each pane owns its wrapped layout. A split can share a response while using
// a different width or scroll position. Do not format hidden workspaces.
func (m *model) reflow() tea.Cmd {
	if m.width < 20 || m.height < 6 || m.mode == "?" || m.showPicture {
		return nil
	}
	var cmds []tea.Cmd
	ctx, color := m.ctx, m.color
	for _, b := range m.layout() {
		p := b.pane
		a := p.doc
		if a == nil || a.loading || a.failed {
			continue
		}
		w := paperWidth(b.w)
		if p.rendered == w || p.rendering != 0 {
			if p.rendered == w && p.seek > 0 && p.rendering == 0 {
				p.scroll = int(float64(lastLine(p, b.h))*p.seek + .5)
				p.seek = 0
			}
			p.scroll = min(p.scroll, lastLine(p, b.h))
			continue
		}
		p.rendering = w
		raw := a.raw
		cmds = append(cmds, func() tea.Msg {
			if ctx.Err() != nil {
				return nil
			}
			rendered := content.Render(raw, w, color)
			if !color {
				rendered = ansi.Strip(rendered)
			}
			lines := strings.Split(strings.Trim(rendered, "\r\n"), "\n")
			return formatted{p, a, w, lines}
		})
	}
	return tea.Batch(cmds...)
}
