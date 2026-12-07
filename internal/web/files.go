package web

import (
	"bytes"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

// Agents show a picture by naming its file: a screenshot they took, a chart
// they drew. The page asks for it here. Only images are served, whatever
// the path: the page can already make an agent read any file, so this adds
// no reach, but it stays a viewer, not a way to download the machine.

// maxImage is the largest file served as a picture.
const maxImage = 64 << 20

var errNotImage = errors.New("not an image")

// resolveImage turns a path as an agent wrote it into an absolute one: "~/"
// is the home folder, and a relative path is the workspace's.
func resolveImage(base, p string) string {
	if p == "~" || strings.HasPrefix(p, "~/") {
		if home, err := os.UserHomeDir(); err == nil {
			p = filepath.Join(home, strings.TrimPrefix(p, "~"))
		}
	}
	if !filepath.IsAbs(p) {
		p = filepath.Join(base, p)
	}
	return filepath.Clean(p)
}

// openImage opens a regular file whose content is one of the image types
// the page shows inline, and returns it with that type.
func openImage(path string) (*os.File, string, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, "", err
	}
	st, err := f.Stat()
	if err != nil || !st.Mode().IsRegular() || st.Size() > maxImage {
		f.Close()
		return nil, "", errNotImage
	}
	head := make([]byte, 512)
	n, _ := io.ReadFull(f, head)
	head = head[:n]
	mt := http.DetectContentType(head)
	// Go does not know AVIF: an ISO media file whose brand says so.
	if len(head) >= 12 && bytes.Equal(head[4:8], []byte("ftyp")) && (bytes.Equal(head[8:12], []byte("avif")) || bytes.Equal(head[8:12], []byte("avis"))) {
		mt = "image/avif"
	}
	if !inlineSafe(mt) {
		f.Close()
		return nil, "", errNotImage
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		f.Close()
		return nil, "", err
	}
	return f, mt, nil
}

// handleFile serves the image at ?path=, relative to the workspace.
func (srv *Server) handleFile(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	p := r.URL.Query().Get("path")
	if p == "" {
		httpError(w, http.StatusBadRequest, "no path")
		return
	}
	f, mt, err := openImage(resolveImage(ws.Path, p))
	switch {
	case errors.Is(err, os.ErrNotExist):
		httpError(w, http.StatusNotFound, "no such file")
		return
	case errors.Is(err, errNotImage):
		httpError(w, http.StatusUnsupportedMediaType, "not an image mash shows")
		return
	case err != nil:
		httpError(w, http.StatusForbidden, "cannot read that file")
		return
	}
	defer f.Close()
	st, _ := f.Stat()
	w.Header().Set("Content-Type", mt)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	// The file can change under the same name: check each time, cheaply.
	w.Header().Set("Cache-Control", "private, no-cache")
	http.ServeContent(w, r, "", st.ModTime(), f)
}
