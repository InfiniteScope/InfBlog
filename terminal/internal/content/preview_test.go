package content

import (
	"fmt"
	"net/http"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/charmbracelet/x/ansi"
)

// Set INFBLOG_PREVIEW_PORT to opt in to a read-only check of the local blog.
func TestPreview(t *testing.T) {
	port := os.Getenv("INFBLOG_PREVIEW_PORT")
	if port == "" {
		t.Skip("local preview not selected")
	}
	n, err := strconv.ParseUint(port, 10, 16)
	if err != nil || n == 0 {
		t.Fatal("invalid preview port")
	}
	dir := t.TempDir()
	origin := fmt.Sprintf("http://127.0.0.1:%d", n)
	client, err := New(origin, dir)
	if err != nil {
		t.Fatal(err)
	}
	disconnected, err := New(origin, dir)
	if err != nil {
		t.Fatal(err)
	}
	disconnected.http.Transport = transport(func(*http.Request) (*http.Response, error) { return response(503, ""), nil })
	for _, folder := range []string{"posts", "docs", "updates", "friends", "feed", "tech"} {
		entries, offline, err := client.Index(t.Context(), folder)
		if err != nil || offline {
			t.Errorf("%s: %v", folder, err)
			continue
		}
		if cached, off, err := disconnected.Index(t.Context(), folder); err != nil || !off || len(cached) != len(entries) {
			t.Fatalf("offline index %s: %v", folder, err)
		}
		var longest time.Duration
		var count int
		for _, entry := range entries {
			if !hasBody(folder) {
				break
			}
			md, offline, err := client.Body(t.Context(), folder, entry.ID)
			if err != nil || offline {
				t.Errorf("%s %s: %v", folder, entry.ID, err)
				continue
			}
			if cached, off, err := disconnected.Body(t.Context(), folder, entry.ID); err != nil || !off || cached != md {
				t.Fatalf("offline body %s %s: %v", folder, entry.ID, err)
			}
			if path := FirstImage(md); path != "" {
				img, err := client.Image(t.Context(), path)
				if err != nil {
					t.Logf("unavailable illustration %s: %v", path, err)
				} else {
					if bounds := img.Bounds(); max(bounds.Dx(), bounds.Dy()) > thumbnailSide {
						t.Fatal("oversized thumbnail")
					}
					count++
				}
			}
			before := time.Now()
			out := Render(md, 65, true)
			longest = max(longest, time.Since(before))
			for _, line := range strings.Split(out, "\n") {
				if ansi.StringWidth(line) > 65 {
					t.Fatalf("overflow %s %s", folder, entry.ID)
				}
			}
			if strings.TrimSpace(md) != "" && strings.TrimSpace(ansi.Strip(out)) == "" {
				t.Fatalf("empty render %s %s", folder, entry.ID)
			}
		}
		t.Logf("%s: %d, %d thumbnails, max render %s", folder, len(entries), count, longest)
	}
}
