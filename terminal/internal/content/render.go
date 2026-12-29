package content

import (
	"regexp"
	"strings"
	"unicode"

	"charm.land/glamour/v2"
	"charm.land/glamour/v2/styles"
	"github.com/charmbracelet/x/ansi"
)

func cleanText(s string) string {
	// Keep ordinary line breaks, tabs, CJK and joined emoji. Drop control
	// strings and labels that could reorder neighboring terminal columns.
	s = strings.ReplaceAll(s, "\r\n", "\n")
	if strings.ContainsRune(s, '\x1b') {
		s = ansi.Strip(s)
	}
	return strings.Map(func(r rune) rune {
		switch {
		case r == '\n' || r == '\t':
			return r
		case unicode.IsControl(r), unicode.Is(unicode.Bidi_Control, r), r == 0x2028, r == 0x2029:
			return -1
		default:
			return r
		}
	}, s)
}

func singleLine(s string) string {
	return strings.Join(strings.Fields(cleanText(s)), " ")
}

// After entity decoding and highlighting permit SGR colors and emphasis
// only. Consume Glamour's entire OSC 8 wrapper before removing individual
// controls, otherwise each hyperlink leaves visible "]8;id=…" in the article.
var control = regexp.MustCompile(`\x1b\]8;[^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;:]{0,64}m|[\x00-\x08\x0b-\x1f\x7f-\x{9f}\x{061c}\x{200e}\x{200f}\x{2028}-\x{202e}\x{2066}-\x{2069}]`)

func safeOutput(s string, color bool) string {
	return control.ReplaceAllStringFunc(s, func(code string) string {
		if color && len(code) > 2 && code[0] == 27 && code[1] == '[' && code[len(code)-1] == 'm' {
			return code
		}
		return ""
	})
}

// Render uses display columns, not bytes. Glamour handles normal word boundaries
// and tables, Hardwrap also handles CJK paragraphs, URLs and long code lines.
func Render(markdown string, width int, color bool) string {
	width = max(1, min(width, 512))
	md := cleanText(markdown)
	result := md
	// On extremely narrow panes, or unusually large inputs, use the plain
	// representation instead of attempting to fit a syntax tree and tables.
	if width >= 20 && len(md) <= 512<<10 && strings.Count(md, "\n") < 16000 {
		result = formatMarkdown(md, width, color)
	}
	result = safeOutput(result, color)
	result = strings.ReplaceAll(result, "\t", "    ")
	lines := strings.Split(ansi.Hardwrap(result, width, true), "\n")
	for i, line := range lines {
		lines[i] = strings.TrimRight(line, " ")
		if color && strings.Contains(line, "\x1b") && !strings.HasSuffix(lines[i], "\x1b[0m") {
			lines[i] += "\x1b[0m"
		}
	}
	return strings.Trim(strings.Join(lines, "\n"), "\n")
}

func formatMarkdown(md string, width int, color bool) (result string) {
	// A malformed article or unsupported lexer must not end an SSH session.
	defer func() {
		if recover() != nil {
			result = md
		}
	}()
	style := styles.TokyoNightStyleConfig
	if !color {
		style = styles.NoTTYStyleConfig
	}
	zero := uint(0)
	style.Document.Margin = &zero
	style.Document.Color = nil
	style.CodeBlock.Margin = &zero
	renderer, err := glamour.NewTermRenderer(glamour.WithStyles(style), glamour.WithWordWrap(width), glamour.WithTableWrap(true))
	if err != nil {
		return md
	}
	result, err = renderer.Render(md)
	if err != nil || strings.TrimSpace(ansi.Strip(result)) == "" {
		return md
	}
	return result
}
