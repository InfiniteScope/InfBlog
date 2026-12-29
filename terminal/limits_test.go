package main

import (
	"net"
	"net/netip"
	"sync"
	"testing"
	"time"
)

func TestReaderLimits(t *testing.T) {
	l := &readerLimits{}
	now := time.Now()
	source := func(s string) netip.Addr { return readerSource(&net.TCPAddr{IP: net.ParseIP(s)}) }
	ip := source("192.0.2.1")
	if ip != source("::ffff:192.0.2.1") || source("2001:db8::1") != source("2001:db8::3") || source("2001:db8::1") == source("2001:db8:0:1::1") {
		t.Fatal("source grouping")
	}
	for _, session := range []bool{false, true} {
		var releases []func()
		for i := 0; i < 3; i++ {
			release, ok := l.reserve(ip, session, now)
			if !ok {
				t.Fatal("reader rejected early")
			}
			releases = append(releases, release)
		}
		if _, ok := l.reserve(ip, session, now); ok {
			t.Fatal("accepted fourth reader")
		}
		for _, release := range releases {
			release()
		}
	}
	for i := 0; i < 8; i++ {
		release, ok := l.reserve(ip, false, now)
		if !ok {
			t.Fatal("new connection rejected early")
		}
		release()
	}
	if _, ok := l.reserve(ip, false, now); ok {
		t.Fatal("expected connection cooldown")
	}
	for _, addr := range []netip.Addr{source("192.0.2.2"), source("127.0.0.1"), source("::1")} {
		done, ok := l.reserve(addr, false, now)
		if !ok {
			t.Fatal("unrelated source blocked")
		}
		done()
	}
	done, ok := l.reserve(ip, false, now.Add(time.Minute))
	if !ok || len(l.sources) != 1 {
		t.Fatal("expired entries were not reclaimed")
	}
	a, b := net.Pipe()
	defer b.Close()
	c := &readerConn{a, sync.OnceFunc(done)}
	var wg sync.WaitGroup
	for range 4 {
		wg.Go(func() { c.Close() })
	}
	wg.Wait()
	if l.sources[ip].connections != 0 {
		t.Fatal("double-close corrupted active count")
	}
}
