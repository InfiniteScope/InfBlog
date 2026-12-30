package content

import (
	"bytes"
	"regexp"
	"strings"

	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/extension"
	"github.com/yuin/goldmark/parser"
	"github.com/yuin/goldmark/text"
	"github.com/yuin/goldmark/util"
)

// PrepareMath converts the article's TeX spans to linear notation once, before
// word wrapping. Let Goldmark handle escapes, fenced and inline code, link
// destinations, HTML and bare URLs; never search and replace the whole article.
func PrepareMath(markdown string) string {
	if !strings.Contains(markdown, "$") || len(markdown) > 512<<10 || strings.Count(markdown, "\n") >= 16000 {
		return markdown
	}
	spans := &mathSpans{source: markdown}
	inline := append(parser.DefaultInlineParsers(),
		util.Prioritized(spans, 150),
		util.Prioritized(extension.NewLinkifyParser(), 999),
	)
	p := parser.NewParser(parser.WithBlockParsers(parser.DefaultBlockParsers()...),
		parser.WithInlineParsers(inline...),
		parser.WithParagraphTransformers(parser.DefaultParagraphTransformers()...))
	p.Parse(text.NewReader([]byte(markdown)))
	if spans.cursor == 0 {
		return markdown
	}
	spans.out.WriteString(markdown[spans.cursor:])
	return spans.out.String()
}

// In "$19.99 到 $29.99，$x$" the third dollar opens the formula. The
// preceding amount and punctuation must stay in the surrounding prose.
// Comma-separated numeric or symbolic lists do not match this suffix.
var amountBeforeMath = regexp.MustCompile(`^[0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?[\p{Han} \t，、。！？；：…,.!?;:]+$`)

type mathSpans struct {
	source string
	out    strings.Builder
	cursor int
}

func (*mathSpans) Trigger() []byte { return []byte{'$'} }

func (m *mathSpans) Parse(_ ast.Node, r text.Reader, _ parser.Context) ast.Node {
	line, seg := r.PeekLine()
	start := seg.Start
	if len(line) < 2 || start < m.cursor {
		return nil
	}
	display := line[1] == '$'
	n := 1
	if display {
		n = 2
	}
	// Do not start inside a run of dollars, or treat "$5 and $10" as math.
	if (start > 0 && m.source[start-1] == '$' && start != m.cursor) || (len(line) > n && line[n] == '$') ||
		(!display && util.IsSpace(line[1])) {
		return nil
	}
	var formula strings.Builder
	for from := n; line != nil; from = 0 {
		for i := from; i < len(line); i++ {
			if formula.Len()+i-from > 8192 {
				return nil
			}
			switch line[i] {
			case '\\':
				i++
			case '`':
				return nil
			case '$':
				if display && (i+1 >= len(line) || line[i+1] != '$') {
					return nil
				}
				if !display && (i == from || util.IsSpace(line[i-1]) || (i+1 < len(line) && line[i+1] >= '0' && line[i+1] <= '9')) {
					return nil
				}
				formula.Write(line[from:i])
				src := strings.TrimSpace(formula.String())
				if src == "" || strings.Contains(src, "](") || strings.Contains(src, "://") {
					return nil
				}
				if !display && src[0] >= '0' && src[0] <= '9' && amountBeforeMath.MatchString(src) && bytes.IndexByte(line[i+1:], '$') >= 0 {
					return nil
				}
				value, ok := linearMath(src)
				if !ok {
					return nil
				}
				m.out.WriteString(m.source[m.cursor:start])
				m.out.WriteString(escapeMath.Replace(value))
				m.cursor = seg.Start + i + n
				r.Advance(i + n)
				return ast.NewString([]byte(value))
			}
		}
		if !display {
			return nil
		}
		formula.Write(bytes.TrimRight(line[from:], "\r\n"))
		formula.WriteByte(' ')
		r.AdvanceLine()
		line, seg = r.PeekLine()
	}
	return nil
}

// A generated comparison or array must not turn into an HTML tag, link,
// emphasis, table separator or quote on the subsequent Markdown pass.
var escapeMath = strings.NewReplacer(
	"\\", "\\\\", "*", "\\*", "<", "\\<", ">", "\\>", "[", "\\[", "]", "\\]", "|", "\\|",
	"#", "\\#", "&", "\\&", "~", "\\~", "`", "\\`",
)
