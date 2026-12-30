package main

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	tea "charm.land/bubbletea/v2"
	"charm.land/ssh"
	"charm.land/wish/v2"
	wishtea "charm.land/wish/v2/bubbletea"
	"github.com/charmbracelet/colorprofile"
	uv "github.com/charmbracelet/ultraviolet"
	gossh "golang.org/x/crypto/ssh"
	"golang.org/x/net/netutil"

	"infblog/terminal/internal/content"
	"infblog/terminal/internal/ui"
)

var badLocation = errors.New("请输入目录名或文章路径，使用 -h 查看帮助")

type location struct {
	folder, slug, filter string
	progress             float64
}

// The only accepted remote command is a reading location. Never pass it to
// a shell, filesystem, or process launcher. @ encodes a UTF-8 slug without
// relying on platform-specific shell quoting. ~ is permille through the post.
func parseLocation(s string) (location, error) {
	if s == "" {
		return location{folder: "posts"}, nil
	}
	if len(s) > 800 || strings.IndexFunc(s, unicode.IsControl) >= 0 {
		return location{}, badLocation
	}
	f, arg, has := strings.Cut(s, "/")
	if !content.IsFolder(f) {
		return location{}, badLocation
	}
	l := location{folder: f}
	if !has {
		return l, nil
	}
	if strings.HasPrefix(arg, "@") {
		token, offset, ok := strings.Cut(arg[1:], "~")
		if ok {
			n, err := strconv.Atoi(offset)
			if err != nil || n < 0 || n > 1000 || strconv.Itoa(n) != offset {
				return location{}, badLocation
			}
			l.progress = float64(n) / 1000
		}
		id, err := base64.RawURLEncoding.Strict().DecodeString(token)
		if err != nil {
			return location{}, badLocation
		}
		l.slug = string(id)
	} else {
		for _, r := range arg {
			if !unicode.IsLetter(r) && !unicode.IsDigit(r) && !strings.ContainsRune("-_.", r) {
				return location{}, badLocation
			}
		}
		l.slug = arg
	}
	if len(l.slug) == 0 || len(l.slug) > 512 || l.slug == "." || l.slug == ".." || !utf8.ValidString(l.slug) || strings.ContainsAny(l.slug, "/\\") || strings.IndexFunc(l.slug, unicode.IsControl) >= 0 {
		return location{}, badLocation
	}
	return l, nil
}

// Separate application host identity. No personal SSH keys or shell server
// settings are loaded. Empty forwarding, subsystem and global request maps.
func readerServer(c *content.Client, key string, color bool) (*ssh.Server, error) {
	return readerServerWithViews(c, key, "", color)
}

func readerServerWithViews(c *content.Client, key, viewKey string, color bool) (*ssh.Server, error) {
	if !filepath.IsAbs(key) {
		return nil, errors.New("请指定阅读服务专用主机密钥的绝对路径")
	}
	reader, err := c.ForSSH(viewKey)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Dir(key), 0700); err != nil {
		return nil, err
	}
	sessions := make(chan struct{}, 10)
	// Keep room for decoded pixels, in-flight encodes and split panes inside
	// the public reader's memory limit. Normal-size terminals use no slot.
	largeDisplays := make(chan struct{}, 2)
	limits := &readerLimits{}
	app := wishtea.MiddlewareWithProgramHandler(func(s ssh.Session) *tea.Program {
		p, _, ok := s.Pty()
		if !ok {
			wish.Errorln(s, "InfBlog requires an interactive terminal (ssh -t).")
			return nil
		}
		loc, err := parseLocation(s.RawCommand())
		if err != nil {
			wish.Errorln(s, "InfBlog: unknown reading location")
			return nil
		}
		useColor := color && p.Term != "dumb"
		for _, env := range s.Environ() {
			if strings.HasPrefix(env, "NO_COLOR=") {
				useColor = false
			}
		}
		// The SSH stream is not a host TTY. Select the client's capabilities
		// explicitly, including on Windows hosts where auto-detection strips ANSI.
		env := []string{"TERM=" + p.Term}
		for _, v := range s.Environ() {
			if strings.HasPrefix(v, "COLORTERM=") || strings.HasPrefix(v, "TERM_PROGRAM=") {
				env = append(env, v)
			}
		}
		profile := colorprofile.Env(env)
		if !useColor {
			profile = colorprofile.NoTTY
		}
		remote, _ := s.(readerSession)
		options := append(wishtea.MakeOptions(s),
			tea.WithEnvironment(env), tea.WithColorProfile(profile), tea.WithFilter(displayFilter(remote.largeDisplay)),
			tea.WithContext(s.Context()), tea.WithoutSignalHandler(), tea.WithFPS(30),
		)
		return tea.NewProgram(ui.NewAt(s.Context(), reader, loc.folder, loc.slug, "", useColor, loc.progress), options...)
	})
	limit := func(next ssh.Handler) ssh.Handler {
		return func(s ssh.Session) {
			select {
			case sessions <- struct{}{}:
				defer func() { <-sessions }()
			default:
				wish.Errorln(s, "InfBlog is busy. Please try again later.")
				return
			}
			release, ok := limits.reserve(readerSource(s.RemoteAddr()), true, time.Now())
			if !ok {
				wish.Errorln(s, "InfBlog is busy. Please try again later.")
				return
			}
			defer release()
			remote := readerSession{Session: s}
			if p, _, ok := s.Pty(); ok && (p.Window.Width > standardCols || p.Window.Height > standardRows) {
				select {
				case largeDisplays <- struct{}{}:
					remote.largeDisplay = true
					defer func() { <-largeDisplays }()
				default:
				}
			}
			next(remote)
		}
	}
	srv, err := wish.NewServer(wish.WithHostKeyPath(key), ssh.EmulatePty(), wish.WithVersion("InfBlog"), wish.WithMiddleware(app, limit), wish.WithIdleTimeout(12*time.Minute), wish.WithMaxTimeout(90*time.Minute))
	if err != nil {
		return nil, err
	}
	srv.ConnCallback = func(ctx ssh.Context, conn net.Conn) net.Conn {
		release, ok := limits.reserve(readerSource(conn.RemoteAddr()), false, time.Now())
		if !ok {
			return nil
		}
		ctx.SetValue(channelSlotsKey{}, make(chan struct{}, 3))
		return &readerConn{conn, sync.OnceFunc(release)}
	}
	// Allow time to compare the key during the first interactive connection.
	srv.HandshakeTimeout = 45 * time.Second
	srv.PtyCallback = func(_ ssh.Context, p ssh.Pty) bool {
		return terminalValue(p.Term) && validWindow(p.Window)
	}
	srv.SessionRequestCallback = func(s ssh.Session, t string) bool {
		// "read" names the anonymous application, never a system account.
		if s.User() != "read" || (t != "shell" && t != "exec") {
			return false
		}
		_, _, has := s.Pty()
		_, err := parseLocation(s.RawCommand())
		return has && err == nil && s.Context().(*readerChannel).setup.Stop()
	}
	srv.ChannelHandlers = map[string]ssh.ChannelHandler{"session": handleReaderChannel}
	srv.RequestHandlers = map[string]ssh.RequestHandler{}
	srv.SubsystemHandlers = map[string]ssh.SubsystemHandler{}
	return srv, nil
}

func checkListen(addr string, public bool) error {
	endpoint, err := netip.ParseAddrPort(addr)
	if err != nil || endpoint.Port() == 0 || endpoint.Port() == 22 {
		return errors.New("请指定明确的监听 IP 和 1–65535 之间的端口，不能使用 22")
	}
	if !public && !endpoint.Addr().IsLoopback() {
		return errors.New("默认只允许本机回环地址，向其他设备开放匿名阅读须明确指定 --public")
	}
	return nil
}

func serve(ctx context.Context, client *content.Client, addr, key, viewKey string, color, public, showHostKey bool) error {
	if err := checkListen(addr, public); err != nil {
		return err
	}
	srv, err := readerServerWithViews(client, key, viewKey, color)
	if err != nil {
		return err
	}
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		return err
	}
	defer ln.Close()
	if showHostKey {
		fmt.Fprintf(os.Stderr, "InfBlog public key %s", gossh.MarshalAuthorizedKey(srv.HostSigners[0].PublicKey()))
	}
	fmt.Fprintf(os.Stderr, "InfBlog · SSH %s · %s\n", ln.Addr(), gossh.FingerprintSHA256(srv.HostSigners[0].PublicKey()))
	done := make(chan struct{})
	defer close(done)
	go func() {
		select {
		case <-ctx.Done():
			srv.Close()
		case <-done:
		}
	}()
	err = srv.Serve(netutil.LimitListener(ln, 20))
	if ctx.Err() != nil {
		return nil
	}
	return err
}

// Bound the renderer as well as the decoded image cache. Graphics backends
// allocate a canvas in physical pixels. A remote window's pixel report has
// no reliable relationship to its character dimensions during a resize.
const standardCols, standardRows = 108, 36

func displayFilter(large bool) func(tea.Model, tea.Msg) tea.Msg {
	cols, rows := standardCols, standardRows
	if large {
		cols, rows = 180, 60
	}
	return func(_ tea.Model, msg tea.Msg) tea.Msg {
		switch v := msg.(type) {
		case tea.WindowSizeMsg:
			v.Width = min(cols, max(1, v.Width))
			v.Height = min(rows, max(1, v.Height))
			return v
		case uv.PixelSizeEvent:
			return nil // use explicit cell dimensions or the renderer's default
		case uv.CellSizeEvent:
			if v.Width < 1 || v.Height < 1 || v.Width > 10 || v.Height > 20 {
				return nil
			}
		}
		return msg
	}
}
