package content

import (
	"regexp"
	"strings"
	"testing"
	"unicode"

	"github.com/charmbracelet/x/ansi"
)

func TestMarkdownAndTerminalCells(t *testing.T) {
	md := "# 文章标题\n\n" + strings.Repeat("海上的月光", 28) + "\n\n```go\nvar x = 2\n```\n\n|甲|乙|\n|---|---|\n|一|二|"
	for _, width := range []int{14, 23, 38, 80, 126} {
		for _, color := range []bool{true, false} {
			out := Render(md, width, color)
			text := ansi.Strip(out)
			if !strings.Contains(text, "文章标题") || strings.Count(text, "光") != 28 {
				t.Fatalf("lost text at width %d: %q", width, text)
			}
			if !color && out != text {
				t.Fatal("ANSI in plain output")
			}
			if color && width >= 38 && !strings.Contains(out, "\x1b[") {
				t.Fatal("no styling")
			}
			for _, line := range strings.Split(out, "\n") {
				if ansi.StringWidth(line) > width {
					t.Fatalf("%d column limit exceeded by %q", width, line)
				}
			}
		}
	}
}

func TestRenderedLinksKeepTextWithoutOSCMarkers(t *testing.T) {
	const md = "[原文 link](https://example.org/post) 与 ![插图](/images/preview.png)"
	for _, color := range []bool{false, true} {
		for _, width := range []int{26, 92} {
			out := ansi.Strip(Render(md, width, color))
			if strings.Contains(out, "]8;") || !strings.Contains(out, "原文") || !strings.Contains(out, "link") {
				t.Fatalf("unexpected link rendering: %q", out)
			}
		}
	}
}

func TestTerminalControls(t *testing.T) {
	md := "正常\x1b[2J\x1b]52;c;eA==\a\x1b[8m\r危险\x1b[0m\u202e正文\n&#27;]52;h&#7; &#155;2J"
	colors := regexp.MustCompile(`\x1b\[[0-9;:]{0,64}m`)
	for _, text := range []string{cleanText(md), Render(md, 40, false), colors.ReplaceAllString(Render(md, 60, true), "")} {
		for _, r := range text {
			if r != '\n' && (unicode.IsControl(r) || unicode.Is(unicode.Bidi_Control, r)) {
				t.Fatalf("untrusted output %q", text)
			}
		}
		if !strings.Contains(text, "正常") || !strings.Contains(text, "正文") {
			t.Fatalf("missing content %q", text)
		}
	}
}

func TestReaderLongLinksBeforeWrapping(t *testing.T) {
	const link = "https://example.org/blog/计算机网络中出现的那些算法设计-01"
	md := "# 主标题\n\n#### 1. 停止等待\n\n> 我在写[上一篇博客](" + link + ")的时候。\n\n- [**强调**链接](" + link + ")\n\n|入口|类型|\n|---|---|\n|[文章](" + link + ")|测试|\n\n![插画](" + link + ".png)"
	for _, color := range []bool{true, false} {
		for _, width := range []int{16, 20, 27, 42, 72, 96} {
			out := ansi.Strip(Render(md, width, color))
			for _, bad := range []string{"id=", "]8;", "https:", "# 主标题", "####", "**"} {
				if strings.Contains(out, bad) {
					t.Fatalf("leaked %q at %d: %q", bad, width, out)
				}
			}
			flat := strings.NewReplacer("\n", "", "│", "", "|", "", " ", "").Replace(out)
			for _, want := range []string{"主标题", "停止等待", "上一篇博客", "强调链接", "文章", "插画"} {
				if strings.Count(flat, want) != 1 {
					t.Fatalf("missing or repeated %q at %d: %q", want, width, out)
				}
			}
			for _, input := range []string{link, "<" + link + ">"} {
				bare := ansi.Strip(Render(input, width, color))
				if strings.Join(strings.Fields(bare), "") != link {
					t.Fatalf("corrupted bare URL at %d: %q", width, bare)
				}
			}
		}
	}
}

func TestReadingLayoutKeepsCodeAndFigures(t *testing.T) {
	const title = "运输层"
	const md = "# 运输层\r\n\r\n> [上一章](/blog/a)\r\n\r\n$M_1,M_2,\\dots,M_n$\n\n![图一](/images/m.png)\n\n$$T_D=\\frac{1500\\times 8}{10^8}\\ \\mathrm{s}$$\n\n`$M_1$`\n\n~~~text\n#### 原样\n~~~"
	raw, refs := PrepareArticle(md, title)
	for _, width := range []int{26, 72, 96} {
		lines, figs := RenderArticle(raw, refs, width, 6, true)
		article := ansi.Strip(strings.Join(lines, "\n"))
		if len(figs) != 1 || !strings.Contains(article, "图一") || strings.Contains(article, title) {
			t.Fatalf("unexpected article layout: %q", article)
		}
		flat := strings.Join(strings.Fields(article), "")
		for _, part := range []string{"上一章", "M₁,M₂,…,Mₙ", "T_D=(1500×8)/10⁸s", "$M_1$", "####原样"} {
			if !strings.Contains(flat, part) {
				t.Errorf("missing %q at %d: %q", part, width, article)
			}
		}
	}
	for _, text := range []string{"# 其他标题\n正文", "    # 运输层\n", "## 运输层\n正文", "# 运输层"} {
		if s, _ := PrepareArticle(text, title); s != text {
			t.Fatalf("unexpectedly removed title from %q", text)
		}
	}
}
