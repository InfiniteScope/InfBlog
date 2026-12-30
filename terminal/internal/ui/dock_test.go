package ui

import (
	"fmt"
	"image"
	"io"
	"strings"
	"testing"

	tea "charm.land/bubbletea/v2"
	uv "github.com/charmbracelet/ultraviolet"
	"github.com/charmbracelet/x/ansi"
)

// Bubble Tea's Unix renderer enables hard scrolls even when the client
// is Windows Terminal. Unchanged placement alone is insufficient: the
// renderer will resend a Sixel if a scroll marked its rectangle painted.
func TestScrollLeavesSixelCellsUntouched(t *testing.T) {
	for _, size := range [][2]int{{108, 14}, {108, 35}, {42, 16}, {170, 65}} {
		w, h := size[0], size[1]
		t.Run(fmt.Sprintf("%dx%d", w, h), func(t *testing.T) {
			var text strings.Builder
			text.WriteString("开头一行\n\n![River](/images/one.png)\n\n")
			for i := 0; i < 70; i++ {
				fmt.Fprintf(&text, "Paragraph %02d 正文内容。\n\n", i)
			}
			s := &illustratedSite{article: text.String()}
			m := newModel(t.Context(), s, "posts", "", "", true)
			run(m, m.Init())
			send(m, tea.WindowSizeMsg{Width: w, Height: h})
			send(m, tea.ImageSupportMsg{Protocol: tea.ImageProtocolSixel, CellWidth: 8, CellHeight: 16})
			press(m, tea.KeyEnter)
			r := uv.NewTerminalRenderer(io.Discard, []string{"TERM=xterm-256color"})
			r.SetFullscreen(true)
			r.SetScrollOptim(true)
			var box image.Rectangle
			for i, key := range " jkjkjk" {
				if i > 0 {
					old := m.active().scroll
					typeText(m, string(key))
					if m.active().scroll == old {
						t.Fatal("expected motion")
					}
				}
				v := m.View()
				if len(v.Images) != 1 {
					t.Fatalf("step %d, no active Sixel", i)
				}
				im := v.Images[0]
				area := image.Rect(im.X, im.Y, im.X+im.Width, im.Y+im.Height)
				if i == 0 {
					box = area
				}
				buf := uv.NewScreenBuffer(w, h)
				uv.NewStyledString(v.Content).Draw(buf, buf.Bounds())
				r.Render(buf.RenderBuffer)
				if i > 0 && (box != area || r.Painted(area)) {
					t.Fatalf("step %d repainted %v", i, area)
				}
				if err := r.Flush(); err != nil {
					t.Fatal(err)
				}
			}
		})
	}
}

func TestFixedRowPadding(t *testing.T) {
	seen := map[string]bool{}
	for i := 0; i < 120; i++ {
		row := fixedRow("正文  ", i)
		if seen[row] || ansi.StringWidth(row) != 6 || strings.TrimSpace(row) != "正文" {
			t.Fatalf("bad padding at row %d", i)
		}
		seen[row] = true
	}
}
