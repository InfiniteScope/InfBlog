package content

import (
	"regexp"
	"strings"
	"unicode"

	glow "charm.land/glamour/v2/ansi"
	"charm.land/glamour/v2/styles"
	"github.com/charmbracelet/x/ansi"
	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/extension"
	"github.com/yuin/goldmark/renderer"
	"github.com/yuin/goldmark/text"
	"github.com/yuin/goldmark/util"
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
	return renderPrepared(PrepareMath(cleanText(markdown)), width, color)
}

// PrepareArticle parses the original text once per response. A resize or a
// split only needs to wrap the prepared content for its new column count.
func PrepareArticle(markdown, title string) (string, []ImageRef) {
	md := cleanText(markdown)
	// The interactive pane already has a sticky article title. Keep distinct
	// headings, title-only bodies and indented code, even when titles match.
	head, tail, _ := strings.Cut(strings.TrimLeft(md, "\n"), "\n")
	if strings.TrimSpace(tail) != "" && strings.HasPrefix(head, "# ") && strings.TrimSpace(head[2:]) == title {
		md = tail
	}
	md, refs := PrepareImages(md)
	return PrepareMath(md), refs
}

func renderPrepared(md string, width int, color bool) string {
	width = max(1, min(width, 512))
	result := md
	// Give table layout a minimum working width. Hardwrap fits the final
	// cells in narrower split panes without reverting to Markdown source.
	if len(md) <= 512<<10 && strings.Count(md, "\n") < 16000 {
		result = formatMarkdown(md, max(20, width), color)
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
		style.Strong, style.Emph = glow.StylePrimitive{}, glow.StylePrimitive{}
		style.Code.BlockPrefix, style.Code.BlockSuffix = "", ""
	}
	zero := uint(0)
	style.Document.Margin = &zero
	style.Document.Color = nil
	style.CodeBlock.Margin = &zero
	// Glamour normally prints literal Markdown prefixes even in colour.
	// Keep levels distinguishable without consuming columns in narrow panes.
	blue, cyan := "#89b4fa", "#89dceb"
	for level, h := range []*glow.StyleBlock{&style.H1, &style.H2, &style.H3, &style.H4, &style.H5, &style.H6} {
		h.Prefix = ""
		if color && level == 1 {
			h.Color = &blue
		}
		if color && level > 1 {
			h.Color = &cyan
		}
	}

	src := []byte(md)
	parser := goldmark.New(goldmark.WithExtensions(extension.Table, extension.Strikethrough,
		extension.TaskList, extension.DefinitionList)).Parser()
	doc := parser.Parse(text.NewReader(src))
	src = readerLinks(doc, src)
	wrap := true
	term := glow.NewRenderer(glow.Options{Styles: style, WordWrap: width, TableWrap: &wrap, InlineTableLinks: true})
	r := renderer.NewRenderer(renderer.WithNodeRenderers(util.Prioritized(term, 100)))
	var out strings.Builder
	if err := r.Render(&out, src, doc); err != nil || strings.TrimSpace(ansi.Strip(out.String())) == "" {
		return md
	}
	return out.String()
}

// Glamour emits OSC 8 even in inline-link mode. Word wrapping can split that
// sequence inside a long CJK URL before safeOutput ever sees it. Resolve
// labels in the syntax tree instead, leaving code and literal URLs alone.
func readerLinks(doc ast.Node, src []byte) []byte {
	var replace []ast.Node
	_ = ast.Walk(doc, func(node ast.Node, entering bool) (ast.WalkStatus, error) {
		if !entering {
			return ast.WalkContinue, nil
		}
		switch n := node.(type) {
		case *ast.Link:
			// Glamour treats an in-page anchor as label-only, without OSC.
			n.Destination = []byte("#")
		case *ast.AutoLink, *ast.Image:
			replace = append(replace, node)
			return ast.WalkSkipChildren, nil
		}
		return ast.WalkContinue, nil
	})
	// Replace after the walk so adjacent links are not skipped. The appended
	// labels are text nodes and never get parsed a second time as Markdown.
	for _, node := range replace {
		start := len(src)
		switch n := node.(type) {
		case *ast.AutoLink:
			src = append(src, n.Label(src)...)
		case *ast.Image:
			// Valid local figures already have separate, lazy-loaded slots.
			src = append(src, "〔图"...)
			if alt := singleLine(string(n.Text(src))); alt != "" {
				src = append(src, " · "...)
				src = append(src, alt...)
			}
			src = append(src, "〕"...)
		}
		parent := node.Parent()
		parent.ReplaceChild(parent, node, ast.NewTextSegment(text.NewSegment(start, len(src))))
	}
	return src
}
