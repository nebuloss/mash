package web

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/nebuloss/mash/internal/crush"
)

// Limits on what is handed to the model directly. Every file is saved to
// disk whatever its size; these only decide whether it is also attached.
const (
	maxImageAttach = 4_500_000 // Bytes; providers refuse larger images.
	maxTextAttach  = 200_000   // Bytes; bigger text is read from disk.
	maxTextField   = 1 << 20
	maxVisionCopy  = 8 << 20
)

// saved is one uploaded file, as written to disk.
type saved struct {
	Name     string `json:"name"`
	Path     string `json:"path"`
	Mime     string `json:"mime"`
	Size     int64  `json:"size"`
	Attached string `json:"attached,omitempty"` // "image", "text" or "".
}

// handleSend gives a prompt and files to a session's agent.
//
// The form has a "text" field and any number of "file" parts. For an image
// the page may add a "vision-N" part: a copy resized in the browser, which
// is what the model is shown, since phone photos exceed what providers
// accept. Every original is saved under the workspace's data directory, and
// the prompt lists where, so the agent can open, unpack or grep any of them
// with its own tools.
func (srv *Server) handleSend(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	sid := r.PathValue("sid")
	r.Body = http.MaxBytesReader(w, r.Body, srv.maxUpload)
	mr, err := r.MultipartReader()
	if err != nil {
		httpError(w, http.StatusBadRequest, "expected a multipart form")
		return
	}

	dir := uploadDir(ws)
	var (
		text   string
		skills []string
		files  []saved
		vision = map[int][]byte{}
	)
	// Whatever stops the send removes what it saved, folder included.
	sent := false
	cleanup := func() {
		for _, f := range files {
			_ = os.Remove(f.Path)
		}
		files = nil
		_ = os.Remove(dir) // Only if empty.
	}
	defer func() {
		if !sent {
			cleanup()
		}
	}()
	for {
		part, err := mr.NextPart()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			cleanup()
			httpError(w, http.StatusBadRequest, uploadError(err))
			return
		}
		name := part.FormName()
		switch {
		case name == "text":
			b, err := io.ReadAll(io.LimitReader(part, maxTextField))
			if err != nil {
				cleanup()
				httpError(w, http.StatusBadRequest, uploadError(err))
				return
			}
			text = string(b)
		case name == "skill":
			b, err := io.ReadAll(io.LimitReader(part, 1024))
			if err == nil && len(b) > 0 {
				skills = append(skills, string(b))
			}
		case name == "file":
			if err := os.MkdirAll(dir, 0o755); err != nil {
				cleanup()
				httpError(w, http.StatusInternalServerError, "cannot create upload folder: "+err.Error())
				return
			}
			f, err := saveFile(dir, part)
			if err != nil {
				cleanup()
				httpError(w, http.StatusBadRequest, uploadError(err))
				return
			}
			files = append(files, f)
		case strings.HasPrefix(name, "vision-"):
			i, err := strconv.Atoi(strings.TrimPrefix(name, "vision-"))
			if err != nil {
				continue
			}
			b, err := io.ReadAll(io.LimitReader(part, maxVisionCopy+1))
			if err == nil && len(b) <= maxVisionCopy {
				vision[i] = b
			}
		}
		_ = part.Close()
	}
	text = strings.TrimSpace(text)
	if text == "" && len(files) == 0 && len(skills) == 0 {
		httpError(w, http.StatusBadRequest, "nothing to send")
		return
	}

	var atts []crush.Attachment
	for i := range files {
		a, kind := attachmentFor(&files[i], vision[i])
		if a != nil {
			files[i].Attached = kind
			atts = append(atts, *a)
		}
	}
	for _, id := range skills {
		content, name, err := srv.crush.ReadSkill(r.Context(), ws.ID, id)
		if err != nil {
			crushError(w, err)
			return
		}
		atts = append(atts, crush.Attachment{FilePath: name, FileName: name, MimeType: "text/markdown", Content: content})
	}
	prompt := buildPrompt(text, files)
	p := crush.Prompt{SessionID: sid, Prompt: prompt, Attachments: atts}
	busy := false
	if s, err := srv.crush.AgentSession(r.Context(), ws.ID, sid); err == nil {
		busy, _ = s["is_busy"].(bool)
	}
	if err := srv.sendPrompt(r.Context(), ws.ID, p); err != nil {
		crushError(w, err)
		return
	}
	sent = true
	if busy {
		srv.queued.add(ws.ID, sid, p) // So "Send now" can send its files too.
	}
	writeJSONStatus(w, http.StatusAccepted, map[string]any{"files": files})
}

func uploadError(err error) string {
	var mbe *http.MaxBytesError
	if errors.As(err, &mbe) {
		return fmt.Sprintf("upload too large (limit %s)", humanSize(mbe.Limit))
	}
	return "upload failed: " + err.Error()
}

// uploadDir is where one send's files go: a timestamped folder under the
// workspace's data directory (usually <project>/.crush/uploads).
func uploadDir(ws crush.Workspace) string {
	base := ws.DataDir
	if base == "" || !filepath.IsAbs(base) {
		base = filepath.Join(ws.Path, ".crush")
	}
	return filepath.Join(base, "uploads", time.Now().Format("20060102-150405.000"))
}

func saveFile(dir string, part *multipart.Part) (saved, error) {
	name := safeName(part.FileName())
	path := uniquePath(filepath.Join(dir, name))
	f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
	if err != nil {
		return saved{}, err
	}
	// Sniff the start while copying, for files the browser could not type.
	var head bytes.Buffer
	n, err := io.Copy(f, io.TeeReader(part, &limitedWriter{w: &head, n: 512}))
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		_ = os.Remove(path)
		return saved{}, err
	}
	return saved{Name: filepath.Base(path), Path: path, Size: n, Mime: detectMime(part.Header.Get("Content-Type"), name, head.Bytes())}, nil
}

type limitedWriter struct {
	w io.Writer
	n int
}

func (l *limitedWriter) Write(p []byte) (int, error) {
	if l.n > 0 {
		k := min(len(p), l.n)
		_, _ = l.w.Write(p[:k])
		l.n -= k
	}
	return len(p), nil
}

// detectMime trusts a specific browser type, then the extension, then the
// content itself.
func detectMime(declared, name string, head []byte) string {
	if mt, _, err := mime.ParseMediaType(declared); err == nil && mt != "application/octet-stream" && mt != "" {
		return mt
	}
	if mt := mime.TypeByExtension(strings.ToLower(filepath.Ext(name))); mt != "" {
		if base, _, err := mime.ParseMediaType(mt); err == nil {
			return base
		}
	}
	if isTextName(name) {
		return "text/plain"
	}
	mt, _, _ := mime.ParseMediaType(http.DetectContentType(head))
	return mt
}

// isTextName catches the usual log and config files that have no
// registered MIME type.
func isTextName(name string) bool {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".log", ".txt", ".md", ".conf", ".cfg", ".ini", ".toml", ".yaml", ".yml", ".json",
		".csv", ".tsv", ".sh", ".py", ".go", ".rs", ".c", ".h", ".cpp", ".js", ".ts", ".dts",
		".diff", ".patch", ".xml", ".html", ".css", ".sql", ".env", ".service", ".dmesg", ".out", ".err":
		return true
	}
	return false
}

func isText(mt string) bool {
	if strings.HasPrefix(mt, "text/") {
		return true
	}
	switch mt {
	case "application/json", "application/xml", "application/x-yaml", "application/yaml",
		"application/toml", "application/x-sh", "application/javascript":
		return true
	}
	return false
}

// attachmentFor decides whether the model sees a file directly. Images go
// as images (the resized copy when the browser made one); small text files
// go as text; everything else is only on disk.
func attachmentFor(f *saved, visionCopy []byte) (*crush.Attachment, string) {
	switch {
	case len(visionCopy) > 0 && len(visionCopy) <= maxImageAttach:
		// The browser decoded the image (HEIC included on iPhones) and made a
		// JPEG copy the provider accepts.
		return &crush.Attachment{FilePath: f.Path, FileName: f.Name, MimeType: "image/jpeg", Content: visionCopy}, "image"
	case inlineSafe(f.Mime):
		if f.Size > maxImageAttach {
			return nil, ""
		}
		b, err := os.ReadFile(f.Path)
		if err != nil {
			return nil, ""
		}
		return &crush.Attachment{FilePath: f.Path, FileName: f.Name, MimeType: f.Mime, Content: b}, "image"
	case isText(f.Mime) && f.Size <= maxTextAttach:
		b, err := os.ReadFile(f.Path)
		if err != nil || !utf8Text(b) {
			return nil, ""
		}
		return &crush.Attachment{FilePath: f.Path, FileName: f.Name, MimeType: "text/plain", Content: b}, "text"
	}
	return nil, ""
}

func utf8Text(b []byte) bool {
	return bytes.IndexByte(b, 0) < 0 && strings.ToValidUTF8(string(b), "") == string(b)
}

// buildPrompt appends where the files were saved, so the agent can reach
// every one of them, attached or not.
func buildPrompt(text string, files []saved) string {
	if len(files) == 0 {
		return text
	}
	var b strings.Builder
	b.WriteString(text)
	if text != "" {
		b.WriteString("\n\n")
	}
	b.WriteString("Files sent from mash, saved on this machine:\n")
	for _, f := range files {
		fmt.Fprintf(&b, "- `%s` (%s, %s", f.Path, f.Mime, humanSize(f.Size))
		switch f.Attached {
		case "image":
			b.WriteString(", attached as an image")
		case "text":
			b.WriteString(", attached as text")
		}
		b.WriteString(")\n")
	}
	return strings.TrimRight(b.String(), "\n")
}

// safeName keeps a browser-supplied file name to one harmless path element.
func safeName(name string) string {
	name = baseName(name)
	name = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || strings.ContainsRune(`/\:*?"<>|`, r) {
			return '_'
		}
		return r
	}, name)
	name = strings.TrimSpace(strings.TrimLeft(name, "."))
	if name == "" {
		name = "file"
	}
	if len(name) > 120 {
		ext := filepath.Ext(name)
		if len(ext) > 20 {
			ext = ""
		}
		name = cutUTF8(name, 120-len(ext)) + ext
	}
	return name
}

// cutUTF8 shortens s to at most n bytes without splitting a character.
func cutUTF8(s string, n int) string {
	if len(s) <= n {
		return s
	}
	for n > 0 && !utf8.RuneStart(s[n]) {
		n--
	}
	return s[:n]
}

func uniquePath(p string) string {
	if _, err := os.Lstat(p); errors.Is(err, os.ErrNotExist) {
		return p
	}
	ext := filepath.Ext(p)
	stem := strings.TrimSuffix(p, ext)
	for i := 2; ; i++ {
		c := fmt.Sprintf("%s-%d%s", stem, i, ext)
		if _, err := os.Lstat(c); errors.Is(err, os.ErrNotExist) {
			return c
		}
	}
}

func humanSize(n int64) string {
	const unit = 1024
	if n < unit {
		return fmt.Sprintf("%d B", n)
	}
	div, exp := int64(unit), 0
	for m := n / unit; m >= unit; m /= unit {
		div *= unit
		exp++
	}
	return fmt.Sprintf("%.1f %ciB", float64(n)/float64(div), "KMGTPE"[exp])
}
