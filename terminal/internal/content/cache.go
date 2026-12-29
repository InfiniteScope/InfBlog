package content

import (
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
)

const (
	maxCacheBytes = 32 << 20
	maxCacheFiles = 256
)

// Keep cache files separate from credentials and other application state.
// Neither the host name nor the slug is interpolated into a file path.
type diskCache struct {
	dir     string
	mu      sync.Mutex
	pending map[string]*ticket
}

type ticket struct {
	cache *diskCache
	name  string
}

func newCache(dir string) *diskCache {
	if dir == "" {
		return nil
	}
	return &diskCache{dir: filepath.Join(dir, "reader-v1"), pending: make(map[string]*ticket)}
}

// Only the most recently started request may modify a cache entry. This also
// handles a slow old request completing after another session got a 404.
func (c *diskCache) begin(endpoint string) *ticket {
	if c == nil {
		return nil
	}
	digest := sha256.Sum256([]byte(endpoint))
	t := &ticket{cache: c, name: hex.EncodeToString(digest[:]) + ".json"}
	c.mu.Lock()
	c.pending[t.name] = t
	c.mu.Unlock()
	return t
}

func (t *ticket) finish() {
	if t == nil {
		return
	}
	c := t.cache
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.pending[t.name] == t {
		delete(c.pending, t.name)
	}
}

func (t *ticket) load() []byte {
	if t == nil {
		return nil
	}
	c := t.cache
	c.mu.Lock()
	defer c.mu.Unlock()
	file := filepath.Join(c.dir, t.name)
	info, err := os.Lstat(file)
	if err != nil || !info.Mode().IsRegular() || info.Size() > maxResponse {
		return nil
	}
	f, err := os.Open(file)
	if err != nil {
		return nil
	}
	defer f.Close()
	data, _ := readLimited(f)
	return data
}

func (t *ticket) purge() {
	if t == nil {
		return
	}
	c := t.cache
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.pending[t.name] == t {
		_ = os.Remove(filepath.Join(c.dir, t.name))
	}
}

// Disk writes are best-effort. A read-only home directory must not prevent
// live reading. Publish only a complete file, even if the client is killed.
func (t *ticket) save(data []byte) {
	if t == nil {
		return
	}
	c := t.cache
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.pending[t.name] != t || os.MkdirAll(c.dir, 0700) != nil {
		return
	}
	f, err := os.CreateTemp(c.dir, ".pending-*")
	if err != nil {
		return
	}
	defer os.Remove(f.Name())
	_, err = f.Write(data)
	if closeErr := f.Close(); err != nil || closeErr != nil {
		return
	}
	if os.Rename(f.Name(), filepath.Join(c.dir, t.name)) == nil {
		c.trim()
	}
}

func (c *diskCache) trim() {
	entries, err := os.ReadDir(c.dir)
	if err != nil {
		return
	}
	var files []os.FileInfo
	var size int64
	for _, entry := range entries {
		key, ok := strings.CutSuffix(entry.Name(), ".json")
		if !ok || len(key) != sha256.Size*2 {
			continue
		}
		if _, err := hex.DecodeString(key); err != nil {
			continue
		}
		file, err := entry.Info()
		if err != nil || !file.Mode().IsRegular() {
			continue
		}
		files = append(files, file)
		size += file.Size()
	}
	if size <= maxCacheBytes && len(files) <= maxCacheFiles {
		return
	}
	sort.Slice(files, func(i, j int) bool { return files[i].ModTime().Before(files[j].ModTime()) })
	count := len(files)
	for _, f := range files {
		if size <= maxCacheBytes && count <= maxCacheFiles {
			break
		}
		if os.Remove(filepath.Join(c.dir, f.Name())) == nil {
			size -= f.Size()
			count--
		}
	}
}
