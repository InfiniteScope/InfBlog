package ui

import (
	"context"
	"encoding/json"
	"errors"
	"image"
	"image/color"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"unicode/utf8"

	tea "charm.land/bubbletea/v2"
	"github.com/charmbracelet/x/ansi"

	"infblog/terminal/internal/content"
)

func TestBulletinReadingSourceAndResume(t *testing.T) {
	for _, folder := range []string{"feed", "tech"} {
		t.Run(folder, func(t *testing.T) {
			var bodies atomic.Int32
			const sourceURL = "https://original.example/one"
			api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != "GET" || r.URL.Path != "/api/terminal/"+folder {
					t.Errorf("unexpected image or telemetry %s %s", r.Method, r.URL)
					http.NotFound(w, r)
					return
				}
				w.Header().Set("Content-Type", "application/json")
				if r.URL.Query().Get("slug") == "" {
					json.NewEncoder(w).Encode([]content.Entry{{ID: "slug", URL: sourceURL, Title: "标题", Detail: "测试站点"}})
					return
				}
				bodies.Add(1)
				first := "\x1b[31m普通文字\x1b[0m\n\n![图](/uploads/a.png)\n$x^2$\n\n"
				json.NewEncoder(w).Encode(map[string]string{"kind": "article", "content": first + strings.Repeat("换行段落\n\n", 40) + "搜索目标"})
			}))
			defer api.Close()
			client, err := content.New(api.URL, "")
			if err != nil {
				t.Fatal(err)
			}
			m := NewAt(t.Context(), client, folder, "slug", "", false, .5).(*model)
			run(m, m.Init())
			if p := m.active(); p.focus != reading || p.scroll == 0 || len(p.figures) != 0 || len(p.doc.images) != 0 || p.doc.reported {
				t.Fatalf("wrong initial reader status: %+v", p)
			}
			typeText(m, "g")
			v := m.View().Content
			for _, s := range []string{"测试站点", "正文", "普通文字", "![图](/uploads/a.png)", "$x^2$"} {
				if !strings.Contains(v, s) {
					t.Fatalf("missing %s in %s", s, v)
				}
			}
			if strings.Contains(v, sourceURL) || strings.Contains(v, "\x1b") {
				t.Fatal("unsafe control or automatic external link")
			}
			typeText(m, "/搜索目标")
			press(m, tea.KeyEnter)
			if m.active().scroll == 0 {
				t.Fatal("missing search")
			}
			typeText(m, "u")
			if !strings.Contains(m.View().Content, sourceURL) {
				t.Fatal("explicit link missing")
			}
			press(m, tea.KeyEsc)
			if m.active().focus != reading || m.active().scroll == 0 {
				t.Fatal("lost position")
			}
			press(m, tea.KeyEsc)
			if m.active().focus != files || m.active().doc != nil || bodies.Load() != 1 {
				t.Fatal("wrong close behaviour")
			}
			press(m, tea.KeyEnter)
			if bodies.Load() != 2 || m.active().focus != reading {
				t.Fatal("did not revalidate on open")
			}
			for _, width := range []int{80, 40, 20} {
				send(m, tea.WindowSizeMsg{Width: width, Height: 15})
				screenFits(t, m)
			}
		})
	}
}

type fakeSite struct {
	listCalls, bodyCalls, pictures int
	offline, failed, reorder       bool
}

func (s *fakeSite) Index(ctx context.Context, id string) ([]content.Entry, bool, error) {
	s.listCalls++
	if s.failed {
		return nil, false, errors.New("no data")
	}
	rows := []content.Entry{
		{ID: "first", Title: "浪漫主义最好的时代", Date: "2026-12-27", Detail: "14 分钟", Summary: "我们总会再次抵达银河的边缘。", Tags: []string{"随笔", "思考", "技术"}, URL: "https://example.org/posts/first"},
		{ID: "two", Title: "太空非伊甸", Date: "2026-11-18", Detail: "9 分钟", Tags: []string{"宇宙"}, URL: "https://example.org/posts/two"},
		{ID: "emoji", Title: "Sample 👨‍👩‍👧‍👦 + é 与一段很长的中文标题 · 让窄终端也能自然阅读", Date: "2026-10-02", Summary: strings.Repeat("你好，世界", 60), URL: "https://example.org/" + strings.Repeat("abc", 50)},
	}
	if s.reorder {
		rows[0], rows[1] = rows[1], rows[0]
	}
	return rows, s.offline, nil
}
func (s *fakeSite) Body(ctx context.Context, id, slug string) (string, bool, error) {
	s.bodyCalls++
	if s.failed {
		return "", false, errors.New("no data")
	}
	return "## " + slug + "\n\n" + strings.Repeat("正文段落\n\n", 40) + "文内匹配\n\n![图](/images/preview.jpg)", s.offline, nil
}
func (s *fakeSite) Bulletin(ctx context.Context, id string, entry content.Entry) (content.Bulletin, error) {
	s.bodyCalls++
	return content.Bulletin{Label: "摘要", Text: "只读动态"}, nil
}
func (s *fakeSite) ImageVariant(ctx context.Context, path string, longest int) (image.Image, bool, error) {
	s.pictures++
	img := image.NewRGBA(image.Rect(0, 0, 4, 4))
	img.Set(0, 0, color.White)
	return img, false, nil
}

func run(m *model, cmd tea.Cmd) {
	if cmd == nil {
		return
	}
	msg := cmd()
	if group, ok := msg.(tea.BatchMsg); ok {
		for _, sub := range group {
			run(m, sub)
		}
		return
	}
	_, next := m.Update(msg)
	run(m, next)
}
func send(m *model, msg tea.Msg) { _, cmd := m.Update(msg); run(m, cmd) }
func typeText(m *model, s string) {
	for _, r := range s {
		send(m, tea.KeyPressMsg{Text: string(r), Code: r})
	}
}
func press(m *model, key rune) { send(m, tea.KeyPressMsg{Code: key}) }
func start(color bool) (*model, *fakeSite) {
	site := &fakeSite{}
	m := newModel(context.Background(), site, "posts", "", "", color)
	run(m, m.Init())
	return m, site
}
func screenFits(t *testing.T, m *model) {
	t.Helper()
	v := m.View()
	if !v.AltScreen || !utf8.ValidString(v.Content) {
		t.Fatal("invalid screen")
	}
	if !m.color && strings.Contains(v.Content, "\x1b") {
		t.Fatal("unexpected colour")
	}
	rows := strings.Split(v.Content, "\n")
	if len(rows) > m.height {
		t.Fatalf("%dx%d got %d lines", m.width, m.height, len(rows))
	}
	for i, row := range rows {
		if w := ansi.StringWidth(row); w > m.width {
			t.Fatalf("row %d overflows %d at %d×%d, %q", i, w, m.width, m.height, ansi.Strip(row))
		}
	}
}
func TestResizeAndFocus(t *testing.T) {
	for _, color := range []bool{false, true} {
		for _, size := range [][2]int{{140, 36}, {98, 25}, {80, 24}, {69, 19}, {42, 16}, {30, 11}, {20, 6}, {1, 1}, {1 << 30, 1 << 30}} {
			m, _ := start(color)
			send(m, tea.WindowSizeMsg{Width: size[0], Height: size[1]})
			if m.width > 260 || m.height > 120 {
				t.Fatal("unbounded size")
			}
			screenFits(t, m)
			for _, r := range "hjjlk3Gluhh241?t" {
				typeText(m, string(r))
				screenFits(t, m)
			}
			press(m, tea.KeyEsc)
			for _, r := range "vzswtwxx" {
				typeText(m, string(r))
				screenFits(t, m)
			}
		}
	}
}

func TestDeepLinkOfflineAndLazyImage(t *testing.T) {
	for _, color := range []bool{false, true} {
		m := NewAt(context.Background(), nil, "posts", "two", "", color, .5).(*model)
		s := &fakeSite{offline: true}
		m.client = s
		run(m, m.Init())
		p := m.active()
		if p.index != 1 || p.focus != reading || s.bodyCalls != 1 || s.pictures != 0 {
			t.Fatal("deep link")
		}
		if !strings.Contains(m.View().Content, "离线") || !strings.Contains(m.View().Content, "太空非伊甸") {
			t.Fatal("reader metadata")
		}
		if p.scroll != (lastLine(p, m.box().h)+1)/2 || p.scroll < 1 {
			t.Fatal("fraction not restored")
		}
		previous := p.scroll
		typeText(m, "i")
		v := m.View()
		if !m.showPicture || s.pictures != 1 || len(v.Images) != map[bool]int{true: 1}[color] {
			t.Fatal("image mode")
		}
		if !color && !strings.Contains(v.Content, "@") {
			t.Fatal("no ASCII fallback")
		}
		screenFits(t, m)
		typeText(m, "iii")
		if m.showPicture || s.pictures != 1 || previous != p.scroll {
			t.Fatal("image cache or reading position")
		}
		typeText(m, "/文内匹配")
		press(m, tea.KeyEnter)
		if p.scroll <= previous || !strings.Contains(m.hint, "匹配") {
			t.Fatal("reading search")
		}
		typeText(m, "g")
		if p.scroll != 0 {
			t.Fatal("go to start")
		}
		typeText(m, " ")
		if p.scroll == 0 {
			t.Fatal("page down")
		}
		typeText(m, "u")
		if !strings.Contains(m.View().Content, "https://example.org/posts/two") {
			t.Fatal("original URL not shown")
		}
		press(m, tea.KeyEsc)
		if p.focus != reading {
			t.Fatal("did not return to reader")
		}
	}
}

func TestPanesAndTabs(t *testing.T) {
	m, s := start(true)
	send(m, tea.WindowSizeMsg{Width: 140, Height: 30})
	press(m, tea.KeyEnter)
	typeText(m, "jjjv")
	if s.bodyCalls != 1 || len(m.layout()) != 2 {
		t.Fatal("split repeated network request")
	}
	typeText(m, "4")
	if m.active().folder != "docs" {
		t.Fatal("second pane")
	}
	typeText(m, "w")
	if m.active().focus != reading || m.active().scroll == 0 {
		t.Fatal("first pane")
	}
	typeText(m, "z")
	if len(m.layout()) != 1 || !m.tab().zoom {
		t.Fatal("zoom")
	}
	y := m.active().scroll
	typeText(m, "t")
	press(m, tea.KeyTab)
	if m.active().scroll != y || s.bodyCalls != 1 {
		t.Fatal("reading state lost")
	}
	typeText(m, "zx")
	if len(m.tab().panes) != 1 || m.active().folder != "docs" {
		t.Fatal("close pane")
	}
	typeText(m, strings.Repeat("t", maxTabs+2))
	if len(m.tabs) != maxTabs {
		t.Fatal("tabs unbounded")
	}
}

func TestUnavailableFolderExplainsRSSChoices(t *testing.T) {
	m, _ := start(false)
	send(m, tea.WindowSizeMsg{Width: 20, Height: 6})
	m.change("updates")
	send(m, indexResult{id: "updates", request: m.lists["updates"], err: content.ErrRSSUnavailable})
	if !strings.Contains(m.View().Content, "线上仅开放 1/3/5") {
		t.Fatal(m.View().Content)
	}
	screenFits(t, m)
	typeText(m, "r")
	if strings.Contains(m.View().Content, "线上仅开放") || len(m.rows(m.active())) == 0 {
		t.Fatal("a successful retry should restore the list")
	}
}

func TestCommandsAndOfflineRecovery(t *testing.T) {
	m, s := start(false)
	typeText(m, "/宇宙")
	press(m, tea.KeyEnter)
	if len(m.rows(m.active())) != 1 {
		t.Fatal("tag search")
	}
	press(m, tea.KeyEsc)
	typeText(m, ":cd fr")
	press(m, tea.KeyTab)
	if m.input != "cd friends" {
		t.Fatal(m.input)
	}
	press(m, tea.KeyEnter)
	press(m, tea.KeyEnter)
	if s.bodyCalls != 0 || m.active().focus != link {
		t.Fatal("external link must open locally")
	}
	press(m, tea.KeyEsc)
	typeText(m, "1j")
	s.failed = true
	typeText(m, "r")
	if !m.offline(m.active()) || len(m.rows(m.active())) == 0 {
		t.Fatal("failed refresh cleared list")
	}
	s.failed = false
	s.reorder = true
	typeText(m, "r")
	e, _ := m.selected(m.active())
	if e.ID != "two" || m.offline(m.active()) {
		t.Fatal("selection after reorder")
	}
	typeText(m, ":")
	send(m, tea.PasteMsg{Content: "find 你好\x1b[2J\u202e\r\n" + strings.Repeat("好", 300)})
	if strings.ContainsAny(m.input, "\x1b\r\n\u202e") || ansi.StringWidth(m.input) > 240 {
		t.Fatal("unclean prompt")
	}
	screenFits(t, m)
}
func TestStaleResponses(t *testing.T) {
	m, _ := start(false)
	_, first := m.Update(tea.KeyPressMsg{Code: tea.KeyEnter})
	press(m, tea.KeyEsc)
	typeText(m, "j")
	press(m, tea.KeyEnter)
	run(m, first)
	if !strings.Contains(m.active().doc.raw, "two") {
		t.Fatal("stale body replaced current document")
	}
	_, reflow := m.Update(tea.WindowSizeMsg{Width: 120, Height: 23})
	send(m, tea.WindowSizeMsg{Width: 64, Height: 23})
	run(m, reflow)
	if m.active().rendered != paperWidth(64) {
		t.Fatal("wrong width after rapid resize")
	}
	screenFits(t, m)
}

func TestResponsiveColumnsAndPreview(t *testing.T) {
	m, site := start(false)
	for _, size := range []struct{ width, columns int }{{111, 3}, {80, 2}, {40, 1}} {
		send(m, tea.WindowSizeMsg{Width: size.width, Height: 25})
		heading := strings.Split(m.View().Content, "\n")[2]
		if strings.Count(heading, "│")+1 != size.columns {
			t.Fatalf("unexpected columns at %d: %s", size.width, heading)
		}
	}
	press(m, tea.KeyRight)
	if !strings.Contains(m.View().Content, "我们总会再次抵达") || site.bodyCalls != 0 {
		t.Fatal("narrow preview incorrectly fetched body")
	}
	press(m, tea.KeyEnter)
	typeText(m, "/正文")
	press(m, tea.KeyEnter)
	first := m.active().match
	typeText(m, "n")
	if first < 0 || m.active().match <= first {
		t.Fatal("forward search")
	}
	typeText(m, "N")
	if first != m.active().match {
		t.Fatal("backward search")
	}
}

func TestSessionIsolationAndAbort(t *testing.T) {
	a, _ := start(true)
	b, _ := start(true)
	send(a, tea.KeyPressMsg{Code: 'w', Mod: tea.ModCtrl})
	if len(a.tab().panes) != 2 || len(b.tab().panes) != 1 {
		t.Fatal("unexpected shared pane state")
	}
	typeText(a, "t:find Java")
	press(a, tea.KeyEnter)
	if len(b.tabs) != 1 || b.active().filter != "" || len(b.history) != 0 {
		t.Fatal("session leak")
	}
	typeText(a, ":")
	send(a, tea.PasteMsg{Content: "unrecognized"})
	press(a, tea.KeyEnter)
	if !strings.Contains(a.hint, "未识别") {
		t.Fatal("invalid command not rejected")
	}
	typeText(a, "/")
	_, quit := a.Update(tea.KeyPressMsg{Code: 'c', Mod: tea.ModCtrl})
	if quit == nil {
		t.Fatal("ctrl+c ignored in input mode")
	}
	if _, ok := quit().(tea.QuitMsg); !ok {
		t.Fatal("ctrl+c did not quit")
	}
}
