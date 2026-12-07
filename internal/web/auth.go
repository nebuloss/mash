package web

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Login works without passwords. `mash` (run on the machine, by the
// same user) writes a one-time code into the data directory and prints a
// link and QR code carrying it. Opening the link exchanges the code for a
// signed, long-lived cookie. Machines that send files with curl use the
// API token instead.

const (
	cookieName   = "mash"
	cookieMaxAge = 365 * 24 * time.Hour
	codeTTL      = 15 * time.Minute
	csrfHeader   = "X-Mash"
)

// Store holds mash's secrets in its data directory.
type Store struct{ Dir string }

func (s Store) codesDir() string { return filepath.Join(s.Dir, "codes") }

// secretFile returns the hex secret in name, creating it on first use.
func (s Store) secretFile(name string) ([]byte, error) {
	p := filepath.Join(s.Dir, name)
	if b, err := os.ReadFile(p); err == nil {
		if v, err := hex.DecodeString(strings.TrimSpace(string(b))); err == nil && len(v) >= 16 {
			return v, nil
		}
	}
	return s.rotate(name)
}

func (s Store) rotate(name string) ([]byte, error) {
	if err := os.MkdirAll(s.Dir, 0o700); err != nil {
		return nil, err
	}
	v := make([]byte, 32)
	if _, err := rand.Read(v); err != nil {
		return nil, err
	}
	p := filepath.Join(s.Dir, name)
	tmp := p + ".tmp"
	if err := os.WriteFile(tmp, []byte(hex.EncodeToString(v)+"\n"), 0o600); err != nil {
		return nil, err
	}
	return v, os.Rename(tmp, p)
}

// CookieKey signs login cookies. Rotating it logs every device out.
func (s Store) CookieKey() ([]byte, error) { return s.secretFile("cookie.key") }

// RotateCookieKey logs every device out.
func (s Store) RotateCookieKey() error { _, err := s.rotate("cookie.key"); return err }

// Token is the API token for curl and scripts.
func (s Store) Token() (string, error) {
	v, err := s.secretFile("api.token")
	return "cw_" + hex.EncodeToString(v), err
}

// NewCode creates a one-time login code.
func (s Store) NewCode() (string, error) {
	if err := os.MkdirAll(s.codesDir(), 0o700); err != nil {
		return "", err
	}
	// 96 bits: unguessable for a single use within codeTTL, and short
	// enough to keep the QR code small.
	b := make([]byte, 12)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	code := hex.EncodeToString(b)
	return code, os.WriteFile(filepath.Join(s.codesDir(), code), nil, 0o600)
}

// UseCode consumes a login code. It is valid once, within codeTTL.
func (s Store) UseCode(code string) error {
	if len(code) != 24 || strings.Trim(code, "0123456789abcdef") != "" {
		return errors.New("invalid code")
	}
	p := filepath.Join(s.codesDir(), code)
	st, err := os.Stat(p)
	if err != nil {
		return errors.New("unknown or already used code")
	}
	if err := os.Remove(p); err != nil {
		return err
	}
	if time.Since(st.ModTime()) > codeTTL {
		return errors.New("expired code")
	}
	return nil
}

// PruneCodes removes expired codes.
func (s Store) PruneCodes() {
	es, _ := os.ReadDir(s.codesDir())
	for _, e := range es {
		if fi, err := e.Info(); err == nil && time.Since(fi.ModTime()) > codeTTL {
			_ = os.Remove(filepath.Join(s.codesDir(), e.Name()))
		}
	}
}

func sign(key []byte, id string) string {
	m := hmac.New(sha256.New, key)
	fmt.Fprintf(m, "mash login %s", id)
	return hex.EncodeToString(m.Sum(nil))
}

// setLoginCookie signs a new device in: it gets a record in the device
// list and a cookie naming it.
func (srv *Server) setLoginCookie(w http.ResponseWriter, r *http.Request) error {
	key, err := srv.store.CookieKey()
	if err != nil {
		return err
	}
	id, err := srv.logins.Add(r)
	if err != nil {
		return err
	}
	http.SetCookie(w, &http.Cookie{
		Name:     cookieName,
		Value:    id + "." + sign(key, id),
		Path:     "/",
		MaxAge:   int(cookieMaxAge / time.Second),
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   isHTTPS(r),
	})
	return nil
}

func isHTTPS(r *http.Request) bool {
	return r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https")
}

// authed reports how a request is authenticated: "cookie", "token" or "".
func (srv *Server) authed(r *http.Request) string {
	if h := r.Header.Get("Authorization"); strings.HasPrefix(h, "Bearer ") {
		tok, err := srv.store.Token()
		if err == nil && subtle.ConstantTimeCompare([]byte(strings.TrimPrefix(h, "Bearer ")), []byte(tok)) == 1 {
			return "token"
		}
		return ""
	}
	id := srv.loginID(r)
	if id == "" || !srv.logins.Touch(id, r) {
		return ""
	}
	return "cookie"
}

// loginID returns the device id in a correctly signed cookie, or "".
func (srv *Server) loginID(r *http.Request) string {
	c, err := r.Cookie(cookieName)
	if err != nil {
		return ""
	}
	id, mac, ok := strings.Cut(c.Value, ".")
	if !ok || id == "" {
		return ""
	}
	key, err := srv.store.CookieKey()
	if err != nil || !hmac.Equal([]byte(mac), []byte(sign(key, id))) {
		return ""
	}
	return id
}

// requireAuth guards the API. A cookie-authenticated request that changes
// something must also carry csrfHeader, which a cross-site form cannot set.
func (srv *Server) requireAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		how := srv.authed(r)
		if how == "" {
			httpError(w, http.StatusUnauthorized, "not logged in: run mash on the machine and open the link it prints")
			return
		}
		if how == "cookie" && r.Method != http.MethodGet && r.Method != http.MethodHead && r.Header.Get(csrfHeader) == "" {
			httpError(w, http.StatusForbidden, "missing "+csrfHeader+" header")
			return
		}
		next(w, r)
	}
}

func (srv *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	if err := srv.store.UseCode(r.URL.Query().Get("code")); err != nil {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(http.StatusUnauthorized)
		fmt.Fprintf(w, loginFailedHTML, err.Error())
		return
	}
	if err := srv.setLoginCookie(w, r); err != nil {
		httpError(w, http.StatusInternalServerError, err.Error())
		return
	}
	http.Redirect(w, r, "/", http.StatusSeeOther)
}

func (srv *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	if id := srv.loginID(r); id != "" {
		_, _ = srv.logins.Remove(id)
	}
	http.SetCookie(w, &http.Cookie{Name: cookieName, Value: "", Path: "/", MaxAge: -1, HttpOnly: true, SameSite: http.SameSiteLaxMode})
	w.WriteHeader(http.StatusNoContent)
}

const loginFailedHTML = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<title>mash</title><body style="font:16px system-ui;background:#141218;color:#e8e3f0;display:grid;place-items:center;min-height:90vh;text-align:center">
<div><h2>That login link did not work</h2><p style="opacity:.7">%s</p>
<p>Run <code>!mash</code> in crush (or <code>mash</code> in a terminal)<br>for a fresh link or QR code.</p></div>`
