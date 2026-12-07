package web

import (
	"os"
	"path/filepath"
	"testing"
)

func TestOpenImage(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	png := []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00")
	write := func(name string, b []byte) string {
		p := filepath.Join(dir, name)
		if err := os.WriteFile(p, b, 0o644); err != nil {
			t.Fatal(err)
		}
		return p
	}
	ok := write("shot.png", png)
	// A picture's name does not make it one.
	fake := write("secret.png", []byte("password=hunter2\n"))
	svg := write("draw.svg", []byte(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`))

	f, mt, err := openImage(ok)
	if err != nil || mt != "image/png" {
		t.Fatalf("png: %v %q", err, mt)
	}
	f.Close()
	for _, p := range []string{fake, svg, dir} {
		if f, _, err := openImage(p); err == nil {
			f.Close()
			t.Errorf("%s was served as an image", p)
		}
	}
	if _, _, err := openImage(filepath.Join(dir, "none.png")); !os.IsNotExist(err) {
		t.Errorf("missing file: %v", err)
	}
}

func TestResolveImage(t *testing.T) {
	t.Parallel()
	home, _ := os.UserHomeDir()
	for in, want := range map[string]string{
		"/tmp/a.png":        "/tmp/a.png",
		"out/b.png":         "/work/out/b.png",
		"./c.png":           "/work/c.png",
		"../d.png":          "/d.png",
		"~/e.png":           filepath.Join(home, "e.png"),
		"/tmp/../etc/x.png": "/etc/x.png",
	} {
		if got := resolveImage("/work", in); got != want {
			t.Errorf("%s: got %s, want %s", in, got, want)
		}
	}
}
