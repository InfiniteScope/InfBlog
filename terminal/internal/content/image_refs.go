package content

import (
	"strings"

	"github.com/charmbracelet/x/ansi"
	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/parser"
	"github.com/yuin/goldmark/text"
)

type ImageRef struct {
	Path, Alt string
}

const (
	maxFigures = 128
	imageMark  = '\U000F0000'
)

// Keep the end offsets that Goldmark's normal image nodes omit. In
// particular, never scan lines of source for what might be Markdown: code,
// escaped syntax and link definitions must not make network requests.
type imageParser struct {
	parser.InlineParser
	parser.CloseBlocker
}

func (p imageParser) Parse(parent ast.Node, reader text.Reader, ctx parser.Context) ast.Node {
	node := p.InlineParser.Parse(parent, reader, ctx)
	if img, ok := node.(*ast.Image); ok {
		_, end := reader.Position()
		img.SetAttributeString("end", end.Start)
	}
	return node
}

// PrepareImages runs once on receipt of the article, without I/O. Single
// character markers survive wrapping, narrow columns and ANSI styling.
func PrepareImages(md string) (string, []ImageRef) {
	if len(md) > maxResponse || !strings.Contains(md, "![") {
		return md, nil
	}
	parsers := parser.DefaultInlineParsers()
	for i, v := range parsers {
		if link := parser.NewLinkParser(); v.Value == link {
			parsers[i].Value = imageParser{link, link.(parser.CloseBlocker)}
		}
	}
	p := parser.NewParser(parser.WithBlockParsers(parser.DefaultBlockParsers()...),
		parser.WithInlineParsers(parsers...),
		parser.WithParagraphTransformers(parser.DefaultParagraphTransformers()...))
	src := []byte(md)
	doc := p.Parse(text.NewReader(src))
	var out strings.Builder
	var refs []ImageRef
	cursor := 0
	_ = ast.Walk(doc, func(n ast.Node, entering bool) (ast.WalkStatus, error) {
		img, ok := n.(*ast.Image)
		if !ok || !entering {
			return ast.WalkContinue, nil
		}
		path, _ := imagePath(string(img.Destination))
		end, _ := img.AttributeString("end")
		stop, _ := end.(int)
		start := img.Pos()
		if path == "" || start < cursor || stop <= start || stop > len(md) {
			return ast.WalkSkipChildren, nil
		}
		out.WriteString(md[cursor:start])
		out.WriteRune(imageMark + rune(len(refs)))
		cursor = stop
		alt := singleLine(string(img.Text(src)))
		refs = append(refs, ImageRef{Path: path, Alt: ansi.Truncate(alt, 96, "…")})
		if len(refs) == maxFigures {
			return ast.WalkStop, nil
		}
		return ast.WalkSkipChildren, nil
	})
	if len(refs) == 0 {
		return md, nil
	}
	out.WriteString(md[cursor:])
	return out.String(), refs
}

type Figure struct {
	Index, Row int
}

// RenderArticle lays out the result of PrepareArticle before image bytes arrive.
// Only figure indices from the original, validated list can become requests.
func RenderArticle(md string, refs []ImageRef, width, rows int, color bool) ([]string, []Figure) {
	rendered := renderPrepared(md, width, color)
	lines := strings.Split(strings.Trim(rendered, "\n"), "\n")
	if len(refs) == 0 {
		return lines, nil
	}
	var figures []Figure
	seen := make([]bool, len(refs))
	var result []string
	for _, line := range lines {
		start := 0
		for at, r := range line {
			idx := int(r - imageMark)
			if idx < 0 || idx >= len(refs) || seen[idx] {
				continue
			}
			seen[idx] = true
			if before := line[start:at]; strings.TrimSpace(ansi.Strip(before)) != "" {
				result = append(result, before)
			}
			figures = append(figures, Figure{Index: idx, Row: len(result)})
			result = append(result, make([]string, rows)...)
			result = append(result, refs[idx].Alt)
			start = at + len(string(r))
		}
		if start == 0 || strings.TrimSpace(ansi.Strip(line[start:])) != "" {
			result = append(result, line[start:])
		}
	}
	return result, figures
}
