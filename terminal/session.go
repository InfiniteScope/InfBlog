package main

import (
	"time"

	"charm.land/ssh"
	gossh "golang.org/x/crypto/ssh"
)

type channelSlotsKey struct{}

// Reserve a slot before accepting a channel, including while the client has
// yet to request a PTY or start reading. Each channel gets its own deadline.
func handleReaderChannel(srv *ssh.Server, conn *gossh.ServerConn, ch gossh.NewChannel, ctx ssh.Context) {
	slots := ctx.Value(channelSlotsKey{}).(chan struct{})
	select {
	case slots <- struct{}{}:
		defer func() { <-slots }()
	default:
		_ = ch.Reject(gossh.ResourceShortage, "Too many reading channels")
		return
	}
	c := &readerChannel{ch, ctx, time.NewTimer(15 * time.Second), make(chan ssh.Window, 1)}
	defer c.setup.Stop()
	ssh.DefaultSessionHandler(srv, conn, c, c)
}

type readerChannel struct {
	gossh.NewChannel
	ssh.Context
	setup   *time.Timer
	windows chan ssh.Window
}

// Only pass the reader's setup requests to the generic SSH handler. In
// particular, the default handler otherwise acknowledges agent forwarding.
func (c *readerChannel) Accept() (gossh.Channel, <-chan *gossh.Request, error) {
	ch, in, err := c.NewChannel.Accept()
	if err != nil {
		return nil, nil, err
	}
	out := make(chan *gossh.Request)
	go func() {
		defer close(out)
		env := make(map[string]bool)
		for {
			select {
			case <-c.Done():
				return
			case <-c.setup.C:
				_ = ch.Close()
				return
			case req, ok := <-in:
				if !ok {
					return
				}
				if req.Type == "window-change" {
					_ = req.Reply(c.resize(req.Payload), nil)
				} else if allowedSetup(req, env) {
					select {
					case out <- req:
					case <-c.Done():
						return
					}
				} else {
					_ = req.Reply(false, nil)
				}
			}
		}
	}()
	return ch, out, nil
}

func allowedSetup(req *gossh.Request, env map[string]bool) bool {
	switch req.Type {
	case "pty-req":
		return len(req.Payload) <= 1152 // PTY syntax and dimensions checked by the handler and PtyCallback.
	case "shell":
		return len(req.Payload) == 0
	case "exec":
		var cmd struct{ Location string }
		return len(req.Payload) <= 804 && gossh.Unmarshal(req.Payload, &cmd) == nil
	case "env":
		var pair struct{ Name, Value string }
		if len(req.Payload) > 128 || gossh.Unmarshal(req.Payload, &pair) != nil || env[pair.Name] || !terminalValue(pair.Value) {
			return false
		}
		switch pair.Name {
		case "NO_COLOR", "COLORTERM", "TERM_PROGRAM":
			env[pair.Name] = true
			return true
		}
	}
	return false
}

func terminalValue(value string) bool {
	if len(value) > 96 {
		return false
	}
	for _, r := range value {
		if r < ' ' || r > '~' {
			return false
		}
	}
	return true
}

func validWindow(w ssh.Window) bool {
	return w.Width >= 0 && w.Width <= 600 && w.Height >= 0 && w.Height <= 320 &&
		w.WidthPixels >= 0 && w.WidthPixels <= 32768 && w.HeightPixels >= 0 && w.HeightPixels <= 32768
}

// Forward only the latest dimensions. The initial PTY stays immutable and
// a resize never blocks a channel waiting for the reader to start or exit.
func (c *readerChannel) resize(payload []byte) bool {
	var size struct{ Columns, Rows, Width, Height uint32 }
	if gossh.Unmarshal(payload, &size) != nil {
		return false
	}
	w := ssh.Window{Width: int(size.Columns), Height: int(size.Rows), WidthPixels: int(size.Width), HeightPixels: int(size.Height)}
	if !validWindow(w) {
		return false
	}
	select {
	case <-c.windows:
	default:
	}
	c.windows <- w
	return true
}

type readerSession struct {
	ssh.Session
	largeDisplay bool
}

func (s readerSession) Pty() (ssh.Pty, <-chan ssh.Window, bool) {
	p, _, ok := s.Session.Pty()
	return p, s.Context().(*readerChannel).windows, ok
}
