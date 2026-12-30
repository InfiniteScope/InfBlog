package main

import (
	"testing"

	tea "charm.land/bubbletea/v2"
	uv "github.com/charmbracelet/ultraviolet"
)

func TestReaderDisplay(t *testing.T) {
	readerDisplay := displayFilter(true)
	cell := uv.CellSizeEvent{Width: 9, Height: 18}
	if readerDisplay(nil, cell) != cell || readerDisplay(nil, uv.CellSizeEvent{Width: 30, Height: 60}) != nil || readerDisplay(nil, uv.PixelSizeEvent{Width: 1920, Height: 1080}) != nil {
		t.Fatal("unexpected remote cell dimensions")
	}
	size := readerDisplay(nil, tea.WindowSizeMsg{Width: 210, Height: 90}).(tea.WindowSizeMsg)
	if size.Width != 180 || size.Height != 60 {
		t.Fatal(size)
	}
	normal := displayFilter(false)
	for _, tc := range []tea.WindowSizeMsg{{Width: 180, Height: 60}, {Width: 108, Height: 36}, {Width: 74, Height: 19}} {
		got := normal(nil, tc).(tea.WindowSizeMsg)
		if got.Width != min(108, tc.Width) || got.Height != min(36, tc.Height) {
			t.Fatal(got)
		}
	}
}
