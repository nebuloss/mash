package web

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

// Login is one signed-in device. Its cookie carries the id, signed with the
// cookie key; removing the record signs the device out.
type Login struct {
	ID       string    `json:"id"`
	Device   string    `json:"device"`
	IP       string    `json:"ip"`
	Created  time.Time `json:"created"`
	LastSeen time.Time `json:"last_seen"`
	Current  bool      `json:"current,omitempty"` // Set in API answers only.
}

const lastSeenEvery = 5 * time.Minute // How often last-seen times are saved.

// Logins is the list of signed-in devices, kept in memory and saved to
// logins.json in the data directory. The server owns it; the command line
// changes it through the API.
type Logins struct {
	path string

	mu    sync.Mutex
	m     map[string]*Login
	saved time.Time
}

// OpenLogins loads the device list from dir.
func OpenLogins(dir string) (*Logins, error) {
	l := &Logins{path: filepath.Join(dir, "logins.json"), m: map[string]*Login{}}
	b, err := os.ReadFile(l.path)
	if errors.Is(err, os.ErrNotExist) {
		return l, nil
	}
	if err != nil {
		return nil, err
	}
	var list []*Login
	if err := json.Unmarshal(b, &list); err != nil {
		return nil, err
	}
	for _, x := range list {
		if time.Since(x.LastSeen) < cookieMaxAge {
			l.m[x.ID] = x
		}
	}
	return l, nil
}

// saveLocked writes the list. The caller holds mu.
func (l *Logins) saveLocked() error {
	list := make([]*Login, 0, len(l.m))
	for _, x := range l.m {
		list = append(list, x)
	}
	slices.SortFunc(list, func(a, b *Login) int { return a.Created.Compare(b.Created) })
	b, err := json.MarshalIndent(list, "", "  ")
	if err != nil {
		return err
	}
	tmp := l.path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	l.saved = time.Now()
	return os.Rename(tmp, l.path)
}

// Add records a new signed-in device and returns its id.
func (l *Logins) Add(r *http.Request) (string, error) {
	b := make([]byte, 12)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	now := time.Now()
	x := &Login{ID: hex.EncodeToString(b), Device: deviceName(r.UserAgent()), IP: clientIP(r), Created: now, LastSeen: now}
	l.mu.Lock()
	defer l.mu.Unlock()
	l.m[x.ID] = x
	return x.ID, l.saveLocked()
}

// Touch reports whether id is signed in, and notes that it was seen.
func (l *Logins) Touch(id string, r *http.Request) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	x, ok := l.m[id]
	if !ok {
		return false
	}
	x.LastSeen = time.Now()
	if ip := clientIP(r); ip != "" {
		x.IP = ip
	}
	if time.Since(l.saved) > lastSeenEvery {
		_ = l.saveLocked()
	}
	return true
}

// List returns the devices, oldest first.
func (l *Logins) List() []Login {
	l.mu.Lock()
	defer l.mu.Unlock()
	out := make([]Login, 0, len(l.m))
	for _, x := range l.m {
		out = append(out, *x)
	}
	slices.SortFunc(out, func(a, b Login) int { return a.Created.Compare(b.Created) })
	return out
}

// Remove signs out the devices whose id starts with prefix. It refuses an
// ambiguous prefix and reports how many it removed.
func (l *Logins) Remove(prefix string) (int, error) {
	prefix = strings.ToLower(strings.TrimSpace(prefix))
	if prefix == "" {
		return 0, errors.New("empty id")
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	var hits []string
	for id := range l.m {
		if strings.HasPrefix(id, prefix) {
			hits = append(hits, id)
		}
	}
	switch len(hits) {
	case 0:
		return 0, errors.New("no signed-in device with that id")
	case 1:
		delete(l.m, hits[0])
		return 1, l.saveLocked()
	default:
		return 0, errors.New("that id prefix matches several devices; give more of it")
	}
}

// RemoveAll signs every device out.
func (l *Logins) RemoveAll() (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	n := len(l.m)
	l.m = map[string]*Login{}
	return n, l.saveLocked()
}

func clientIP(r *http.Request) string {
	// The proxy appends the address it saw: the last entry, not the first,
	// which the client may have written itself.
	if f := r.Header.Get("X-Forwarded-For"); f != "" && fromProxy(r) {
		parts := strings.Split(f, ",")
		return strings.TrimSpace(parts[len(parts)-1])
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// deviceName turns a User-Agent into something like "Chrome on Android".
func deviceName(ua string) string {
	browser := "Browser"
	switch {
	case strings.Contains(ua, "Edg/"):
		browser = "Edge"
	case strings.Contains(ua, "Firefox/"), strings.Contains(ua, "FxiOS/"):
		browser = "Firefox"
	case strings.Contains(ua, "Chrome/"), strings.Contains(ua, "CriOS/"):
		browser = "Chrome"
	case strings.Contains(ua, "Safari/"):
		browser = "Safari"
	case strings.HasPrefix(ua, "curl/"):
		return "curl"
	}
	osName := ""
	switch {
	case strings.Contains(ua, "iPhone"):
		osName = "iPhone"
	case strings.Contains(ua, "iPad"):
		osName = "iPad"
	case strings.Contains(ua, "Android"):
		osName = "Android"
	case strings.Contains(ua, "Windows"):
		osName = "Windows"
	case strings.Contains(ua, "Mac OS X"), strings.Contains(ua, "Macintosh"):
		osName = "macOS"
	case strings.Contains(ua, "CrOS"):
		osName = "ChromeOS"
	case strings.Contains(ua, "Linux"):
		osName = "Linux"
	}
	if osName == "" {
		return browser
	}
	return browser + " on " + osName
}
