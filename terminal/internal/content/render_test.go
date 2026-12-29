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
