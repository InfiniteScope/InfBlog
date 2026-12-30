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

func readable(id string) bool { return content.IsFolder(id) && id != "friends" }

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
	Bulletin(context.Context, string, content.Entry) (content.Bulletin, error)
	ImageVariant(context.Context, string, int) (image.Image, bool, error)
}

type listing struct {
	entries          []content.Entry
	loading, offline bool
	err              error
}

type article struct {
	raw, slug                string
	bulletinLabel            string
	images                   []content.ImageRef
	reported                 bool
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
	seek                           float64
	folder, filter, slug           string
	index                          int
	focus                          focus
	previous                       focus
	doc                            *article
	lines                          []string
	figures                        []content.Figure
	figureRows, pageRows, dockRows int
	rendered, rendering            int
	scroll, previewScroll          int
	term                           string
	match                          int
}

type tab struct {
	panes            []*pane
	active           int
	horizontal, zoom bool
}

type model struct {
	ctx                context.Context
	client             source
	reads              *content.ReadSession
	photos             gallery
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
	m.reads = client.NewReadSession()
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
	request       *article
	text          string
	bulletinLabel string
	images        []content.ImageRef
	offline       bool
	err           error
}
type formatted struct {
	pane    *pane
	doc     *article
	width   int
	lines   []string
	figures []content.Figure
	rows    int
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
	p.figures = nil
	p.figureRows, p.pageRows, p.dockRows = 0, 0, 0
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
	a := &article{loading: true, slug: e.ID}
	p.doc = a
	ctx, client, id := m.ctx, m.client, p.folder
	if content.IsBulletin(id) {
		offline := m.lists[id].offline
		return func() tea.Msg {
			item, err := client.Bulletin(ctx, id, e)
			return bodyResult{request: a, text: item.Text, bulletinLabel: item.Label, offline: offline, err: err}
		}
	}
	return func() tea.Msg {
		text, offline, err := client.Body(ctx, id, e.ID)
		raw, images := content.PrepareArticle(text, e.Title)
		return bodyResult{request: a, text: raw, images: images, offline: offline, err: err}
	}
}

func (m *model) Init() tea.Cmd {
	index := m.load(m.active().folder, false)
	if !m.color {
		return index
	}
	// Ask once while the catalog is loading. A terminal that doesn't answer
	// can take a second to fall back to half blocks, even for cached images.
	m.photos.probing = true
	return tea.Batch(index, tea.RequestImageSupport)
}

func (m *model) Update(msg tea.Msg) (tea.Model, tea.Cmd) {
	var cmd tea.Cmd
	switch v := msg.(type) {
	case tea.WindowSizeMsg:
		m.width = min(max(1, v.Width), 260)
		m.height = min(max(1, v.Height), 120)
	case tea.ImageSupportMsg:
		m.photos.support = v
	case indexResult:
		cmd = m.done(v)
	case bodyResult:
		a := v.request
		a.loading, a.offline, a.failed, a.raw = false, v.offline, v.err != nil, v.text
		a.images = v.images
		a.bulletinLabel = v.bulletinLabel
	case pictureResult:
		m.photos.finish(v)
	case formatted:
		p := v.pane
		if p.doc == v.doc && p.rendering == v.width {
			p.relayout(v.lines, v.figures, v.rows)
			p.rendered, p.rendering = v.width, 0
		}
	case tea.KeyPressMsg:
		cmd = m.key(v)
	case tea.PasteMsg:
		if m.mode == "/" || m.mode == ":" {
			m.input = bounded(m.input + v.Content)
		}
	case tea.MouseWheelMsg:
		if m.showPicture {
			if v.Button == tea.MouseWheelUp {
				m.pictureKey("+")
			} else if v.Button == tea.MouseWheelDown {
				m.pictureKey("-")
			}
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
	return m, tea.Batch(cmd, m.reflow(), m.loadVisibleImages())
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
		if p.focus != reading || a == nil || a.loading || a.failed {
			continue
		}
		w := paperWidth(b.w)
		rows := 0
		p.dockRows = 0
		if len(a.images) != 0 {
			height := textHeight(b.h)
			rows = inlineRows(w, height)
			protocol := m.photos.support.Protocol
			if height >= 4 && (protocol == tea.ImageProtocolSixel || protocol == tea.ImageProtocolITerm2) {
				p.dockRows = min(rows, height/2)
				rows = 0
			}
		}
		if p.rendering != 0 {
			continue
		}
		if p.rendered == w {
			if p.figureRows != rows {
				p.resizeFigures(rows)
			}
			if p.pageRows > 0 && p.scroll > 0 && p.scroll == len(p.lines)-p.pageRows {
				p.scroll = lastLine(p, b.h)
			}
			p.pageRows = textHeight(b.h)
			if end := lastLine(p, b.h); end > 0 {
				p.pageRows = len(p.lines) - end
			}
			if p.seek > 0 {
				p.scroll = int(float64(lastLine(p, b.h))*p.seek + .5)
				p.seek = 0
			}
			p.scroll = min(p.scroll, lastLine(p, b.h))
			if !a.reported && !a.offline && (p.folder == "posts" || p.folder == "docs") {
				a.reported = true
				if text := strings.TrimSpace(a.raw); text != "" && text != "请在原页面查看此内容。" {
					m.reads.Record(m.ctx, p.folder, a.slug)
				}
			}
			continue
		}
		p.rendering = w
		raw := a.raw
		plainText := content.IsBulletin(p.folder)
		cmds = append(cmds, func() tea.Msg {
			if ctx.Err() != nil {
				return nil
			}
			if plainText {
				// External text must not activate Markdown, images or math.
				lines := strings.Split(ansi.Hardwrap(strings.ReplaceAll(raw, "\t", "    "), w, true), "\n")
				return formatted{pane: p, doc: a, width: w, lines: lines}
			}
			lines, figs := content.RenderArticle(raw, a.images, w, rows, color)
			return formatted{p, a, w, lines, figs, rows}
		})
	}
	return tea.Batch(cmds...)
}

// A height-only resize changes the reserved rows, not the Markdown. Splits
// can share old slices, so construct fresh rows and offsets for this pane.
func (p *pane) resizeFigures(rows int) {
	if len(p.figures) == 0 {
		p.figureRows = rows
		return
	}
	lines := make([]string, 0, len(p.lines)+len(p.figures)*(rows-p.figureRows))
	figs := make([]content.Figure, len(p.figures))
	prev := 0
	for i, fig := range p.figures {
		lines = append(lines, p.lines[prev:fig.Row]...)
		prev = fig.Row + p.figureRows
		fig.Row = len(lines)
		figs[i] = fig
		lines = append(lines, make([]string, rows)...)
	}
	p.relayout(append(lines, p.lines[prev:]...), figs, rows)
}

// Anchor to the same image, or the paragraph range between two images.
// Scaling the entire article by one percentage loses the place on long
// pages where figures and text grow at different rates.
func (p *pane) relayout(lines []string, figures []content.Figure, rows int) {
	oldLo, oldHi, newLo, newHi := 0, len(p.lines), 0, len(lines)
	for i, old := range p.figures {
		if i >= len(figures) || old.Index != figures[i].Index {
			break
		}
		if p.scroll < old.Row {
			oldHi, newHi = old.Row, figures[i].Row
			break
		}
		oldLo, newLo = old.Row, figures[i].Row
		if p.scroll <= old.Row+p.figureRows {
			oldHi, newHi = oldLo+p.figureRows, newLo+rows
			break
		}
		oldLo, newLo = oldLo+p.figureRows, newLo+rows
	}
	if p.scroll > 0 && p.pageRows > 0 && p.scroll == len(p.lines)-p.pageRows {
		p.scroll = max(0, len(lines)-p.pageRows)
	} else if oldHi > oldLo {
		p.scroll = newLo + int(int64(p.scroll-oldLo)*int64(newHi-newLo)/int64(oldHi-oldLo))
	}
	p.lines, p.figures, p.figureRows = lines, figures, rows
	p.match = -1
}
