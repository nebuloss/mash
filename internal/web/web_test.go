package web

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"unicode/utf8"
)

func TestSafeName(t *testing.T) {
	t.Parallel()
	cases := map[string]string{
		"photo.jpg":           "photo.jpg",
		"../../etc/passwd":    "passwd",
		`C:\Users\me\log.txt`: "log.txt",
		".hidden":             "hidden",
		"":                    "file",
		"a\x00b:c?.log":       "a_b_c_.log",
		"..":                  "file",
	}
	for in, want := range cases {
		if got := safeName(in); got != want {
			t.Errorf("safeName(%q) = %q, want %q", in, got, want)
		}
	}
	long := strings.Repeat("x", 300) + ".tar.gz"
	if got := safeName(long); len(got) > 120 || !strings.HasSuffix(got, ".gz") {
		t.Errorf("long name not trimmed with extension kept: %q", got)
	}
}

func TestUniquePath(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	p := filepath.Join(dir, "a.log")
	if got := uniquePath(p); got != p {
		t.Fatalf("free path changed: %s", got)
	}
	if err := os.WriteFile(p, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if got := uniquePath(p); got != filepath.Join(dir, "a-2.log") {
		t.Fatalf("taken path: got %s", got)
	}
}

func TestDetectMime(t *testing.T) {
	t.Parallel()
	if got := detectMime("image/heic", "x.heic", nil); got != "image/heic" {
		t.Errorf("declared type ignored: %s", got)
	}
	// The system MIME table may name .log files; any text type will do.
	if got := detectMime("application/octet-stream", "boot.log", []byte("hello")); !isText(got) {
		t.Errorf("log file: %s", got)
	}
	if got := detectMime("", "noext", []byte("\x89PNG\r\n\x1a\n0000")); got != "image/png" {
		t.Errorf("sniffed png: %s", got)
	}
}

func TestBuildPrompt(t *testing.T) {
	t.Parallel()
	got := buildPrompt("look", []saved{
		{Path: "/p/.crush/uploads/x/a.png", Mime: "image/png", Size: 2048, Attached: "image"},
		{Path: "/p/.crush/uploads/x/b.zip", Mime: "application/zip", Size: 10},
	})
	for _, want := range []string{"look\n\n", "`/p/.crush/uploads/x/a.png` (image/png, 2.0 KiB, attached as an image)", "`/p/.crush/uploads/x/b.zip` (application/zip, 10 B)"} {
		if !strings.Contains(got, want) {
			t.Errorf("prompt missing %q:\n%s", want, got)
		}
	}
	if buildPrompt("only text", nil) != "only text" {
		t.Error("text-only prompt changed")
	}
}

func TestLoginCodeIsSingleUseAndExpires(t *testing.T) {
	t.Parallel()
	s := Store{Dir: t.TempDir()}
	code, err := s.NewCode()
	if err != nil {
		t.Fatal(err)
	}
	if err := s.UseCode(code); err != nil {
		t.Fatalf("fresh code refused: %v", err)
	}
	if err := s.UseCode(code); err == nil {
		t.Fatal("code worked twice")
	}
	old, _ := s.NewCode()
	past := time.Now().Add(-codeTTL - time.Minute)
	if err := os.Chtimes(filepath.Join(s.codesDir(), old), past, past); err != nil {
		t.Fatal(err)
	}
	if err := s.UseCode(old); err == nil {
		t.Fatal("expired code accepted")
	}
	if err := s.UseCode("../../etc/passwd"); err == nil {
		t.Fatal("path-like code accepted")
	}
}

func testServer(t *testing.T) *Server {
	t.Helper()
	dir := t.TempDir()
	l, err := OpenLogins(dir)
	if err != nil {
		t.Fatal(err)
	}
	return &Server{store: Store{Dir: dir}, logins: l}
}

func TestCookieAndToken(t *testing.T) {
	t.Parallel()
	srv := testServer(t)
	w := httptest.NewRecorder()
	r := httptest.NewRequest(http.MethodGet, "/", nil)
	if err := srv.setLoginCookie(w, r); err != nil {
		t.Fatal(err)
	}
	cookie := w.Result().Cookies()[0]

	ok := httptest.NewRequest(http.MethodGet, "/api/me", nil)
	ok.AddCookie(cookie)
	if srv.authed(ok) != "cookie" {
		t.Fatal("valid cookie refused")
	}
	forged := httptest.NewRequest(http.MethodGet, "/api/me", nil)
	forged.AddCookie(&http.Cookie{Name: cookieName, Value: "99999999999.deadbeef"})
	if srv.authed(forged) != "" {
		t.Fatal("forged cookie accepted")
	}
	if err := srv.store.RotateCookieKey(); err != nil {
		t.Fatal(err)
	}
	if srv.authed(ok) != "" {
		t.Fatal("cookie survived a key rotation")
	}

	tok, _ := srv.store.Token()
	tr := httptest.NewRequest(http.MethodPost, "/x", nil)
	tr.Header.Set("Authorization", "Bearer "+tok)
	if srv.authed(tr) != "token" {
		t.Fatal("token refused")
	}
	tr.Header.Set("Authorization", "Bearer wrong")
	if srv.authed(tr) != "" {
		t.Fatal("wrong token accepted")
	}
}

func TestCookieWritesNeedCSRFHeader(t *testing.T) {
	t.Parallel()
	srv := testServer(t)
	w := httptest.NewRecorder()
	_ = srv.setLoginCookie(w, httptest.NewRequest(http.MethodGet, "/", nil))
	cookie := w.Result().Cookies()[0]
	h := srv.requireAuth(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) })

	r := httptest.NewRequest(http.MethodPost, "/api/x", nil)
	r.AddCookie(cookie)
	rec := httptest.NewRecorder()
	h(rec, r)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("POST without header: %d", rec.Code)
	}
	r.Header.Set(csrfHeader, "1")
	rec = httptest.NewRecorder()
	h(rec, r)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("POST with header: %d", rec.Code)
	}
}

func TestAttachmentFor(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	write := func(name, body string) saved {
		p := filepath.Join(dir, name)
		_ = os.WriteFile(p, []byte(body), 0o644)
		return saved{Name: name, Path: p, Size: int64(len(body)), Mime: detectMime("", name, []byte(body))}
	}
	logf := write("x.log", "line\n")
	if a, kind := attachmentFor(&logf, nil); a == nil || kind != "text" {
		t.Errorf("small log not attached as text: %v %q", a, kind)
	}
	zip := saved{Name: "a.zip", Path: filepath.Join(dir, "a.zip"), Mime: "application/zip", Size: 10}
	if a, _ := attachmentFor(&zip, nil); a != nil {
		t.Error("zip attached")
	}
	heic := saved{Name: "p.heic", Path: filepath.Join(dir, "p.heic"), Mime: "image/heic", Size: 9_000_000}
	if a, kind := attachmentFor(&heic, []byte("jpegbytes")); a == nil || kind != "image" || a.MimeType != "image/jpeg" {
		t.Errorf("vision copy not used: %v %q", a, kind)
	}
}

func TestDeviceSignOut(t *testing.T) {
	t.Parallel()
	srv := testServer(t)
	login := func(ua string) *http.Cookie {
		w := httptest.NewRecorder()
		r := httptest.NewRequest(http.MethodGet, "/login", nil)
		r.Header.Set("User-Agent", ua)
		if err := srv.setLoginCookie(w, r); err != nil {
			t.Fatal(err)
		}
		return w.Result().Cookies()[0]
	}
	phone := login("Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/140 Mobile Safari/537.36")
	laptop := login("Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0")
	req := func(c *http.Cookie) *http.Request {
		r := httptest.NewRequest(http.MethodGet, "/api/me", nil)
		r.AddCookie(c)
		return r
	}

	list := srv.logins.List()
	if len(list) != 2 || list[0].Device != "Chrome on Android" || list[1].Device != "Firefox on Linux" {
		t.Fatalf("devices: %+v", list)
	}
	if _, err := srv.logins.Remove(list[0].ID[:8]); err != nil {
		t.Fatal(err)
	}
	if srv.authed(req(phone)) != "" {
		t.Fatal("removed device still signed in")
	}
	if srv.authed(req(laptop)) != "cookie" {
		t.Fatal("other device signed out too")
	}

	// The list survives a restart.
	again, err := OpenLogins(srv.store.Dir)
	if err != nil || len(again.List()) != 1 {
		t.Fatalf("reloaded list: %v %v", again.List(), err)
	}

	if _, err := srv.logins.RemoveAll(); err != nil {
		t.Fatal(err)
	}
	if srv.authed(req(laptop)) != "" {
		t.Fatal("device survived logout-all")
	}
}

func TestDeviceName(t *testing.T) {
	t.Parallel()
	cases := map[string]string{
		"Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1": "Safari on iPhone",
		"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36 Edg/140.0":                   "Edge on Windows",
		"curl/8.14.1": "curl",
		"":            "Browser",
	}
	for ua, want := range cases {
		if got := deviceName(ua); got != want {
			t.Errorf("deviceName(%q) = %q, want %q", ua, got, want)
		}
	}
}

func TestFillArgs(t *testing.T) {
	t.Parallel()
	got := fillArgs("$A and $AB, $B, $C", map[string]string{"A": "x $B", "AB": "y", "B": "z"})
	if want := "x $B and y, z, $C"; got != want {
		t.Fatalf("got %q, want %q", got, want)
	}
}

func TestSafeNameKeepsUTF8(t *testing.T) {
	t.Parallel()
	name := safeName(strings.Repeat("é", 100) + ".png")
	if !utf8.ValidString(name) || !strings.HasSuffix(name, ".png") || len(name) > 120 {
		t.Fatalf("bad name %q (%d bytes)", name, len(name))
	}
}

func TestLoginLinkSurvivesPreview(t *testing.T) {
	t.Parallel()
	srv := testServer(t)
	code, err := srv.store.NewCode()
	if err != nil {
		t.Fatal(err)
	}
	// A link previewer fetches the page: the code must still work after.
	w := httptest.NewRecorder()
	srv.handleLoginPage(w, httptest.NewRequest(http.MethodGet, "/login?code="+code, nil))
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), code) || len(w.Result().Cookies()) != 0 {
		t.Fatalf("page: %d, cookies %v", w.Code, w.Result().Cookies())
	}
	post := func() *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodPost, "/login", strings.NewReader("code="+code))
		r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		w := httptest.NewRecorder()
		srv.handleLogin(w, r)
		return w
	}
	if w := post(); w.Code != http.StatusSeeOther || len(w.Result().Cookies()) != 1 {
		t.Fatalf("post: %d", w.Code)
	}
	if w := post(); w.Code != http.StatusUnauthorized {
		t.Fatalf("code used twice: %d", w.Code)
	}
}

func TestForwardedHeadersOnlyFromLocalProxy(t *testing.T) {
	t.Parallel()
	r := httptest.NewRequest(http.MethodGet, "/", nil)
	r.RemoteAddr = "203.0.113.9:4000"
	r.Header.Set("X-Forwarded-For", "10.9.9.9")
	r.Header.Set("X-Forwarded-Proto", "https")
	if clientIP(r) != "203.0.113.9" || isHTTPS(r) {
		t.Fatal("trusted headers from a remote client")
	}
	r.RemoteAddr = "127.0.0.1:4000"
	r.Header.Set("X-Forwarded-For", "6.6.6.6, 198.51.100.7")
	if clientIP(r) != "198.51.100.7" || !isHTTPS(r) {
		t.Fatalf("ignored the local proxy: %s", clientIP(r))
	}
}

func TestJSONField(t *testing.T) {
	t.Parallel()
	b := []byte(`{"permission":{"id":"p1"},"request_id":"r"}`)
	if jsonField(b, "permission.id") != "p1" || jsonField(b, "request_id") != "r" || jsonField(b, "x.y") != "" {
		t.Fatal("bad field lookup")
	}
}

func TestPageURLs(t *testing.T) {
	t.Parallel()
	srv := New(nil, nil, Store{Dir: t.TempDir()}, nil, 1<<20)
	for path, page := range map[string]bool{
		"/": true, "/mash-probe.zTPu": true, "/proj/abc": true, "/proj/abc/call_1": true,
		"/proj/abc/call/x": false, "/api/nothing": false, "/assets/x.js": false, "/favicon.ico": false,
	} {
		w := httptest.NewRecorder()
		srv.ServeHTTP(w, httptest.NewRequest(http.MethodGet, path, nil))
		got := w.Code == http.StatusOK && bytes.Equal(w.Body.Bytes(), indexHTML)
		if got != page {
			t.Errorf("%s: page=%v, want %v (%d)", path, got, page, w.Code)
		}
	}
}

func TestPausesPersist(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	p := newPauses(dir)
	p.update(func(m map[string]pause) {
		m["a"] = pause{SID: "a", Path: "/p", At: 1}
		m["k"] = pause{SID: "k", Parent: "a", Name: "betty-x", At: 2}
	})
	q := newPauses(dir)
	if q.len() != 2 {
		t.Fatalf("got %d paused after reload", q.len())
	}
	if x, ok := q.get("k"); !ok || x.Parent != "a" || x.Name != "betty-x" {
		t.Fatalf("subagent pause lost: %+v", x)
	}
}

func TestResumeTexts(t *testing.T) {
	t.Parallel()
	s := resumeText([]pause{{Name: "Subagent: betty-x (label x)"}}, "also fix the tests")
	for _, want := range []string{"Continue your task", "agent_send", "betty-x", "also fix the tests"} {
		if !strings.Contains(s, want) {
			t.Errorf("resume text lacks %q:\n%s", want, s)
		}
	}
	if c := resumeChildText("betty-x", ""); !strings.Contains(c, "agent_send") || !strings.Contains(c, "Do nothing else") {
		t.Errorf("child resume text: %s", c)
	}
}
