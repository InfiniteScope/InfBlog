package main

import (
	"context"
	"encoding/base64"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	gossh "golang.org/x/crypto/ssh"
	"infblog/terminal/internal/content"
)

func TestLocation(t *testing.T) {
	for _, bad := range []string{"other", "posts/", "posts/..", "docs/@AA", "docs/first/second", "posts/@YXJ0~1001", "posts/@YXJ0~-1", "posts/@YXJ0~01", "help --version"} {
		if _, err := parseLocation(bad); err == nil {
			t.Errorf("accepted %q", bad)
		}
	}
	u := "读书 笔记' · 02"
	route := "posts/@" + base64.RawURLEncoding.EncodeToString([]byte(u)) + "~347"
	got, err := parseLocation(route)
	if err != nil || got.folder != "posts" || got.slug != u || got.progress != .347 {
		t.Fatalf("reading link = %+v, %v", got, err)
	}
}

func TestCheckListen(t *testing.T) {
	for _, addr := range []string{"127.0.0.1:2333", "[::1]:2333"} {
		if err := checkListen(addr, false); err != nil {
			t.Errorf("%s: %v", addr, err)
		}
	}
	for _, addr := range []string{"0.0.0.0:2333", "[::]:2333", "192.0.2.1:2333"} {
		if checkListen(addr, false) == nil || checkListen(addr, true) != nil {
			t.Errorf("%s should require --public", addr)
		}
	}
	for _, addr := range []string{":2333", "localhost:2333", "127.0.0.1:22", "[::1]:22", "0.0.0.0:22", "127.0.0.1:0", "127.0.0.1:65536"} {
		if checkListen(addr, true) == nil || checkListen(addr, false) == nil {
			t.Errorf("accepted %q", addr)
		}
	}
}

func checkReadingChannelPolicy(t *testing.T, client *gossh.Client) {
	t.Helper()
	defer client.Close()
	var pending []*gossh.Session
	for range 3 {
		s, err := client.NewSession()
		if err != nil {
			t.Fatal(err)
		}
		defer s.Close()
		pending = append(pending, s)
	}
	if _, err := client.NewSession(); err == nil {
		t.Fatal("accepted fourth pending channel")
	}
	s := pending[0]
	for _, name := range []string{"auth-agent-req@openssh.com", "x11-req", "subsystem", "signal", "exec"} {
		if ok, err := s.SendRequest(name, true, nil); err != nil || ok {
			t.Fatalf("unexpected %s result: %v %v", name, ok, err)
		}
	}
	for _, pair := range [][2]string{{"LANG", "en_US.UTF-8"}, {"NO_COLOR", "a\nb"}, {"TERM_PROGRAM", strings.Repeat("x", 97)}} {
		if s.Setenv(pair[0], pair[1]) == nil {
			t.Fatalf("accepted invalid environment %q", pair[0])
		}
	}
	for _, name := range []string{"NO_COLOR", "COLORTERM", "TERM_PROGRAM"} {
		if err := s.Setenv(name, "1"); err != nil || s.Setenv(name, "2") == nil {
			t.Fatalf("expected exactly one %s: %v", name, err)
		}
	}
	if s.RequestPty("xterm", 28, 601, nil) == nil || s.RequestPty("xterm\n", 28, 120, nil) == nil {
		t.Fatal("accepted invalid terminal")
	}
	if err := s.RequestPty("xterm-256color", 28, 120, nil); err != nil {
		t.Fatal(err)
	}
	for _, width := range []uint32{601, 100, 90} {
		payload := gossh.Marshal(&struct{ Columns, Rows, Width, Height uint32 }{width, 24, 0, 0})
		if ok, err := s.SendRequest("window-change", true, payload); err != nil || ok != (width <= 600) {
			t.Fatalf("resize %d: %v %v", width, ok, err)
		}
	}
}

func TestSSHReader(t *testing.T) {
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Query().Get("slug") == "one" {
			fmt.Fprint(w, `{"content":"# ReadingRoom\n\nHello\n"}`)
			return
		}
		fmt.Fprint(w, `[{"id":"one","title":"First","url":"/blog/one"}]`)
	}))
	defer api.Close()
	c, err := content.New(api.URL, "")
	if err != nil {
		t.Fatal(err)
	}
	srv, err := readerServer(c, filepath.Join(t.TempDir(), "host"), true)
	if err != nil {
		t.Fatal(err)
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	defer srv.Close()
	go srv.Serve(listener)
	addr := listener.Addr().String()
	connect := func(user string) *gossh.Client {
		t.Helper()
		transport, err := net.DialTimeout("tcp", addr, 3*time.Second)
		if err != nil {
			t.Fatal(err)
		}
		transport.SetDeadline(time.Now().Add(10 * time.Second))
		conn, channels, requests, err := gossh.NewClientConn(transport, addr, &gossh.ClientConfig{
			User:            user,
			HostKeyCallback: gossh.FixedHostKey(srv.HostSigners[0].PublicKey()),
		})
		if err != nil {
			transport.Close()
			t.Fatal(err)
		}
		return gossh.NewClient(conn, channels, requests)
	}
	checkReadingChannelPolicy(t, connect("read"))
	other := connect("visitor")
	defer other.Close()
	for _, route := range []string{"", "posts"} {
		s, err := other.NewSession()
		if err != nil {
			t.Fatal(err)
		}
		if err = s.RequestPty("xterm-256color", 28, 98, gossh.TerminalModes{}); err != nil {
			t.Fatal(err)
		}
		if route == "" {
			err = s.Shell()
		} else {
			err = s.Start(route)
		}
		s.Close()
		if err == nil {
			t.Fatalf("non-reader opened %q", route)
		}
	}
	client := connect("read")
	defer client.Close()
	for _, route := range []string{"not-a-folder", "posts/@b25l"} {
		s, err := client.NewSession()
		if err != nil {
			t.Fatal(err)
		}
		if err = s.RequestPty("xterm-256color", 28, 98, gossh.TerminalModes{}); err != nil {
			t.Fatal(err)
		}
		stdout, err := s.StdoutPipe()
		if err != nil {
			t.Fatal(err)
		}
		stdin, err := s.StdinPipe()
		if err != nil {
			t.Fatal(err)
		}
		err = s.Start(route)
		if route == "not-a-folder" {
			if err == nil {
				t.Error("unsupported route accepted")
			}
			s.Close()
			continue
		}
		if err != nil {
			t.Fatal(err)
		}
		var data strings.Builder
		buf := make([]byte, 4096)
		for !strings.Contains(data.String(), "ReadingRoom") && data.Len() < 256*1024 {
			n, err := stdout.Read(buf)
			data.Write(buf[:n])
			if err != nil {
				t.Fatalf("read %v: %q", err, data.String())
			}
		}
		if !strings.Contains(data.String(), "ReadingRoom") {
			t.Fatal("body missing")
		}
		if !strings.Contains(data.String(), "\033[38;") && !strings.Contains(data.String(), ";38;") {
			t.Errorf("no terminal color, start %q", data.String()[:min(data.Len(), 280)])
		}
		if err = s.WindowChange(20, 42); err != nil {
			t.Fatal(err)
		}
		if _, err = io.WriteString(stdin, "\x03"); err != nil {
			t.Fatal(err)
		}
		if err = s.Wait(); err != nil {
			t.Fatal(err)
		}
		s.Close()
	}
	var text strings.Builder
	if err = textView(context.Background(), &text, c, location{folder: "posts", slug: "one"}); err != nil || !strings.Contains(text.String(), "ReadingRoom") {
		t.Fatal("text output", err, text.String())
	}
}
