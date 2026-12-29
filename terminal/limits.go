package main

import (
	"net"
	"net/netip"
	"sync"
	"time"
)

// Keep state bounded even when a public reader sees a new address on every connection.
// IPv4-mapped addresses share the IPv4 quota, IPv6 addresses share their /64.
type readerLimits struct {
	mu      sync.Mutex
	sources map[netip.Addr]*sourceUsage
	sweep   time.Time
}

type sourceUsage struct {
	start                           time.Time
	attempts, connections, sessions int
}

func readerSource(peer net.Addr) netip.Addr {
	tcp, ok := peer.(*net.TCPAddr)
	if !ok {
		return netip.Addr{}
	}
	ip := tcp.AddrPort().Addr().Unmap().WithZone("")
	if ip.Is6() && !ip.IsLoopback() {
		ip = netip.PrefixFrom(ip, 64).Masked().Addr()
	}
	return ip
}

// Reserve separately for handshakes and for reading. One SSH connection can
// carry multiple sessions. Local preview still has the same global ceilings.
func (l *readerLimits) reserve(ip netip.Addr, session bool, now time.Time) (func(), bool) {
	if !ip.IsValid() {
		return nil, false
	}
	if ip.IsLoopback() {
		return func() {}, true
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.sources == nil {
		l.sources = make(map[netip.Addr]*sourceUsage)
	}
	if !now.Before(l.sweep) {
		for key, source := range l.sources {
			if source.connections == 0 && source.sessions == 0 && now.Sub(source.start) >= time.Minute {
				delete(l.sources, key)
			}
		}
		l.sweep = now.Add(10 * time.Second)
	}
	source := l.sources[ip]
	if source == nil {
		if len(l.sources) >= 2048 {
			return nil, false
		}
		source = &sourceUsage{start: now}
		l.sources[ip] = source
	}
	counter := &source.sessions
	if !session {
		if now.Sub(source.start) >= time.Minute {
			source.start, source.attempts = now, 0
		}
		if source.attempts >= 12 {
			return nil, false
		}
		source.attempts++
		counter = &source.connections
	}
	if *counter >= 3 {
		return nil, false
	}
	*counter++
	return func() { l.mu.Lock(); *counter--; l.mu.Unlock() }, true
}

type readerConn struct {
	net.Conn
	release func()
}

func (c *readerConn) Close() error {
	defer c.release()
	return c.Conn.Close()
}
