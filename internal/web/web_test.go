package web

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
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

func TestCookieAndToken(t *testing.T) {
	t.Parallel()
	srv := &Server{store: Store{Dir: t.TempDir()}}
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
		t.Fatal("cookie survived logout-all")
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
	srv := &Server{store: Store{Dir: t.TempDir()}}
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
