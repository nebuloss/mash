// Package web serves mash's page and its API.
package web

import (
	"context"
	"embed"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"mime"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/nebuloss/mash/internal/crush"
	"github.com/nebuloss/mash/internal/hub"
	"github.com/nebuloss/mash/internal/procs"
	"github.com/nebuloss/mash/internal/term"
)

// The page is built from web/ by `make web` (Vite) into internal/web/dist,
// which git holds empty: a binary built without it says so instead of
// serving a blank page.
//
//go:embed all:dist
var distFS embed.FS

// indexHTML is the built page, or a note that it was not built.
var indexHTML = func() []byte {
	page, err := distFS.ReadFile("dist/index.html")
	if err != nil {
		return []byte("<!doctype html><title>mash</title><p>This mash was built without its web page: run <code>make build</code>.</p>")
	}
	return page
}()

// Version is the running build, reported by /healthz so a deploy can tell
// the new binary is the one answering.
var Version = "dev"

// Server is mash's HTTP handler.
type Server struct {
	crush     *crush.Client
	hub       *hub.Hub
	store     Store
	logins    *Logins
	queued    queueMemory
	parts     *partCache
	maxUpload int64
	mux       *http.ServeMux
	sampler   procs.Sampler
	paused    *pauses
	terms     *term.Host // The agent's terminals; nil without a hub.
}

// New returns the HTTP handler.
func New(c *crush.Client, h *hub.Hub, store Store, logins *Logins, maxUpload int64) *Server {
	srv := &Server{crush: c, hub: h, store: store, logins: logins, maxUpload: maxUpload, mux: http.NewServeMux(), parts: newPartCache(64 << 20), paused: newPauses(store.Dir)}
	if h != nil {
		srv.terms = term.NewHost(c, func(ws string) string {
			w, _ := h.Workspace(ws)
			return w.Path
		}, c.ServerEnv, func(ws string, info term.Info) { h.Publish(ws, "terminal", info) })
		h.Observe(srv.terms.Observe)
		h.AlsoOwn(srv.terms.IsOwn)
		h.Observe(srv.holdPaused)
		h.SetPaused(func() json.RawMessage {
			b, _ := json.Marshal(srv.paused.list())
			return b
		})
		h.Hold("paused", srv.paused.len() > 0)
		// A chat at work may open a terminal with no browser open: the
		// agent then waits for the user, who must hear of it.
		h.Hold("terminals", true)
	}
	dist, _ := fs.Sub(distFS, "dist")
	files := http.FileServerFS(dist)

	srv.mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("ok " + Version + "\n")) })
	srv.mux.HandleFunc("GET /login", srv.handleLoginPage)
	srv.mux.HandleFunc("POST /login", srv.handleLogin)
	srv.mux.HandleFunc("POST /api/logout", srv.handleLogout)
	srv.mux.HandleFunc("GET /api/me", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, map[string]bool{"logged_in": srv.authed(r) != ""})
	})
	// Vite names the scripts and styles after their content, so they never
	// change under a name and can be kept for good.
	srv.mux.Handle("GET /assets/", immutable(files))
	for _, name := range []string{"/icon.svg", "/theme.js", "/sw.js"} {
		srv.mux.Handle("GET "+name, revalidate(files))
	}
	// Shares from other apps go to the service worker, which only runs over
	// HTTPS; without it the browser posts here, and the page just opens.
	srv.mux.HandleFunc("POST /share", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/", http.StatusSeeOther)
	})
	srv.mux.HandleFunc("GET /manifest.webmanifest", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/manifest+json")
		w.Header().Set("Cache-Control", "no-cache")
		http.ServeFileFS(w, r, dist, "manifest.webmanifest")
	})
	// The page answers its own URLs: / and /<project>[/<chat>[/<call>]].
	// Project folders may hold dots, so any such path is the page, but
	// for what the API and the assets own; a longer one is not found.
	srv.mux.HandleFunc("GET /", func(w http.ResponseWriter, r *http.Request) {
		if !isPagePath(r.URL.Path) {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write(indexHTML)
	})

	srv.mux.HandleFunc("GET /api/events", srv.requireAuth(srv.handleEvents))
	srv.mux.HandleFunc("GET /api/ws/{ws}/sessions", srv.requireAuth(srv.handleSessions))
	srv.mux.HandleFunc("POST /api/ws/{ws}/sessions", srv.requireAuth(srv.handleNewSession))
	srv.mux.HandleFunc("GET /api/ws/{ws}/sessions/{sid}/messages", srv.requireAuth(srv.handleMessages))
	srv.mux.HandleFunc("GET /api/ws/{ws}/file", srv.requireAuth(srv.handleFile))
	srv.mux.HandleFunc("POST /api/ws/{ws}/sessions/{sid}/compact", srv.requireAuth(srv.handleCompact))
	srv.mux.HandleFunc("POST /api/ws/{ws}/sessions/{sid}/compact/accept", srv.requireAuth(srv.handleCompactAccept))
	srv.mux.HandleFunc("DELETE /api/ws/{ws}/sessions/{sid}/compact/preview/{cid}", srv.requireAuth(srv.handleCompactDiscard))
	srv.mux.HandleFunc("DELETE /api/ws/{ws}/sessions/{sid}/compact", srv.requireAuth(srv.handleCompactUndo))
	srv.mux.HandleFunc("GET /api/ws/{ws}/plans", srv.requireAuth(srv.handlePlans))
	srv.mux.HandleFunc("GET /api/terms", srv.requireAuth(srv.handleTerms))
	srv.mux.HandleFunc("GET /api/terms/{id}/stream", srv.requireAuth(srv.handleTermStream))
	srv.mux.HandleFunc("POST /api/terms/{id}/input", srv.requireAuth(srv.handleTermInput))
	srv.mux.HandleFunc("POST /api/terms/{id}/keyboard", srv.requireAuth(srv.handleTermKeyboard))
	srv.mux.HandleFunc("DELETE /api/terms/{id}", srv.requireAuth(srv.handleTermClose))
	srv.mux.HandleFunc("GET /api/ws/{ws}/plans/{name}", srv.requireAuth(srv.handlePlan))
	srv.mux.HandleFunc("GET /api/ws/{ws}/sessions/{sid}/messages/{mid}/parts/{i}", srv.requireAuth(srv.handlePart))
	srv.mux.HandleFunc("POST /api/ws/{ws}/sessions/{sid}/send", srv.requireAuth(srv.handleSend))
	srv.mux.HandleFunc("POST /api/ws/{ws}/sessions/{sid}/cancel", srv.requireAuth(srv.handleCancel))
	srv.mux.HandleFunc("PATCH /api/ws/{ws}/sessions/{sid}", srv.requireAuth(srv.handleRename))
	srv.mux.HandleFunc("GET /api/ws/{ws}/sessions/{sid}", srv.requireAuth(srv.handleSession))
	srv.mux.HandleFunc("DELETE /api/ws/{ws}/sessions/{sid}", srv.requireAuth(srv.handleDeleteSession))
	srv.mux.HandleFunc("GET /api/ws/{ws}/commands", srv.requireAuth(srv.handleCommands))
	srv.mux.HandleFunc("GET /api/ws/{ws}/procs", srv.requireAuth(srv.handleProcs))
	srv.mux.HandleFunc("GET /api/system", srv.requireAuth(srv.handleSystem))
	srv.mux.HandleFunc("POST /api/procs/{pid}", srv.requireAuth(srv.handleAnyProcAction))
	srv.mux.HandleFunc("POST /api/ws/{ws}/procs/{pid}", srv.requireAuth(srv.handleProcAction))
	srv.mux.HandleFunc("GET /api/ws/{ws}/sessions/{sid}/queue", srv.requireAuth(srv.handleQueue))
	srv.mux.HandleFunc("POST /api/ws/{ws}/sessions/{sid}/queue/clear", srv.requireAuth(srv.handleClearQueue))
	srv.mux.HandleFunc("POST /api/ws/{ws}/sessions/{sid}/queue/send-now", srv.requireAuth(srv.handleSendNow))
	srv.mux.HandleFunc("POST /api/ws/{ws}/sessions/{sid}/command", srv.requireAuth(srv.handleRunCommand))
	srv.mux.HandleFunc("POST /api/ws/{ws}/sessions/{sid}/shell", srv.requireAuth(srv.handleShell))
	srv.mux.HandleFunc("GET /api/ws/{ws}/models", srv.requireAuth(srv.handleModels))
	srv.mux.HandleFunc("GET /api/ws/{ws}/sessions/{sid}/model", srv.requireAuth(srv.handleSessionModel))
	srv.mux.HandleFunc("POST /api/ws/{ws}/sessions/{sid}/model", srv.requireAuth(srv.handleSetSessionModel))

	srv.routeRelays()
	srv.mux.HandleFunc("GET /api/paused", srv.requireAuth(srv.handlePaused))
	srv.mux.HandleFunc("POST /api/ws/{ws}/sessions/{sid}/pause", srv.requireAuth(srv.handlePause))
	srv.mux.HandleFunc("POST /api/ws/{ws}/sessions/{sid}/resume", srv.requireAuth(srv.handleResume))

	srv.mux.HandleFunc("GET /api/logins", srv.requireAuth(srv.handleLogins))
	srv.mux.HandleFunc("DELETE /api/logins/{id}", srv.requireAuth(srv.handleRemoveLogin))
	srv.mux.HandleFunc("DELETE /api/logins", srv.requireAuth(srv.handleRemoveAllLogins))
	return srv
}

// ServeHTTP adds security headers to every response.
func (srv *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("X-Frame-Options", "DENY")
	h.Set("Content-Security-Policy", "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
	srv.mux.ServeHTTP(w, r)
}

// immutable lets browsers keep content-named files for good.
func immutable(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		h.ServeHTTP(w, r)
	})
}

// revalidate makes browsers check a file whose name does not change.
func revalidate(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-cache")
		h.ServeHTTP(w, r)
	})
}

// sseWriteTimeout bounds one write to a live stream.
const sseWriteTimeout = 20 * time.Second

func (srv *Server) handleEvents(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-cache")
	h.Set("X-Accel-Buffering", "no") // Keep reverse proxies from buffering.
	sub := srv.hub.Subscribe()
	defer srv.hub.Unsubscribe(sub)

	// A device that drops off the network leaves its connection open for a
	// long time; a write that cannot finish in time closes the stream, so
	// the hub stops queueing events for it.
	rc := http.NewResponseController(w)
	send := func(b []byte) bool {
		_ = rc.SetWriteDeadline(time.Now().Add(sseWriteTimeout))
		if _, err := w.Write(b); err != nil {
			return false
		}
		return rc.Flush() == nil
	}
	ping := time.NewTicker(25 * time.Second)
	defer ping.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-ping.C:
			// A data event, not an SSE comment: the page needs to see it to
			// tell a quiet stream from a stalled one.
			if !send([]byte("data: {\"kind\":\"ping\"}\n\n")) {
				return
			}
		case b, ok := <-sub.C:
			if !ok {
				return // Dropped for falling behind; the page reconnects.
			}
			if !send(append(append([]byte("data: "), b...), '\n', '\n')) {
				return
			}
		}
	}
}

func (srv *Server) workspace(w http.ResponseWriter, r *http.Request) (crush.Workspace, bool) {
	ws, ok := srv.hub.Workspace(r.PathValue("ws"))
	if !ok {
		// The hub may not have polled yet; ask crush directly.
		list, err := srv.crush.Workspaces(r.Context())
		if err != nil {
			crushError(w, err)
			return ws, false
		}
		for _, x := range list {
			if x.ID == r.PathValue("ws") {
				return x, true
			}
		}
		httpError(w, http.StatusNotFound, "no such workspace (is that crush still open?)")
		return ws, false
	}
	return ws, true
}

func (srv *Server) handleSessions(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	ss, err := srv.crush.Sessions(r.Context(), ws.ID)
	if err != nil {
		crushError(w, err)
		return
	}
	if ss == nil {
		ss = []crush.Session{}
	}
	writeJSON(w, ss)
}

func (srv *Server) handleNewSession(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	s, err := srv.crush.CreateSession(r.Context(), ws.ID, "New Session")
	if err != nil {
		crushError(w, err)
		return
	}
	writeJSON(w, s)
}

func (srv *Server) handleMessages(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	ms, err := srv.crush.Messages(r.Context(), ws.ID, r.PathValue("sid"))
	if err != nil {
		crushError(w, err)
		return
	}
	if ms == nil {
		ms = []json.RawMessage{}
	}
	writeJSON(w, hub.StripMessages(ms))
}

// handlePart serves the bytes of an attachment in a message. Only images
// are shown inline; anything else is a download, so a file sent to the
// agent (an HTML page, an SVG) can never run as part of this site.
func (srv *Server) handlePart(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	idx, err := strconv.Atoi(r.PathValue("i"))
	if err != nil || idx < 0 {
		httpError(w, http.StatusBadRequest, "bad part index")
		return
	}
	p, found, err := srv.parts.get(r.Context(), srv.crush, ws.ID, r.PathValue("sid"), r.PathValue("mid"), idx)
	if err != nil {
		crushError(w, err)
		return
	}
	if found {
		ct := p.mime
		if mt, _, err := mime.ParseMediaType(ct); err != nil || !inlineSafe(mt) {
			name := "attachment"
			if p.path != "" {
				name = baseName(p.path)
			}
			w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name}))
			ct = "application/octet-stream"
		}
		w.Header().Set("Content-Type", ct)
		w.Header().Set("Cache-Control", "private, max-age=86400")
		_, _ = w.Write(p.data)
		return
	}
	httpError(w, http.StatusNotFound, "no such attachment")
}

// inlineSafe reports whether a type can be shown in the page. SVG is left
// out on purpose: it can carry scripts.
func inlineSafe(mt string) bool {
	switch mt {
	case "image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/bmp":
		return true
	}
	return false
}

func (srv *Server) handleCancel(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	if err := srv.crush.Cancel(r.Context(), ws.ID, r.PathValue("sid")); err != nil {
		crushError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleSession returns one session. Crush's session list leaves subagent
// sessions out, so the page asks for those by id.
func (srv *Server) handleSession(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	s, err := srv.crush.Session(r.Context(), ws.ID, r.PathValue("sid"))
	if err != nil {
		crushError(w, err)
		return
	}
	writeJSON(w, s)
}

func (srv *Server) handleDeleteSession(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	if err := srv.crush.DeleteSession(r.Context(), ws.ID, r.PathValue("sid")); err != nil {
		crushError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleRename changes a session's title. Crush saves every field it is
// sent, so the session is read fresh and only the title changed, leaving
// no window for overwriting what the agent updated meanwhile beyond the
// two calls.
func (srv *Server) handleRename(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	var body struct {
		Title string `json:"title"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&body); err != nil {
		httpError(w, http.StatusBadRequest, "expected {\"title\": ...}")
		return
	}
	title := strings.Join(strings.Fields(body.Title), " ")
	if title == "" || len(title) > 200 {
		httpError(w, http.StatusBadRequest, "a title needs 1 to 200 characters")
		return
	}
	s, err := srv.crush.Session(r.Context(), ws.ID, r.PathValue("sid"))
	if err != nil {
		crushError(w, err)
		return
	}
	s["title"] = title
	saved, err := srv.crush.SaveSession(r.Context(), ws.ID, r.PathValue("sid"), s)
	if err != nil {
		crushError(w, err)
		return
	}
	writeJSON(w, saved)
}

func (srv *Server) handleLogins(w http.ResponseWriter, r *http.Request) {
	list := srv.logins.List()
	cur := srv.loginID(r)
	for i := range list {
		list[i].Current = list[i].ID == cur
	}
	writeJSON(w, list)
}

func (srv *Server) handleRemoveLogin(w http.ResponseWriter, r *http.Request) {
	if _, err := srv.logins.Remove(r.PathValue("id")); err != nil {
		httpError(w, http.StatusNotFound, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleRemoveAllLogins signs every device out, and rotates the cookie key
// so even a copied cookie is dead.
func (srv *Server) handleRemoveAllLogins(w http.ResponseWriter, r *http.Request) {
	n, err := srv.logins.RemoveAll()
	if err == nil {
		err = srv.store.RotateCookieKey()
	}
	if err != nil {
		httpError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, map[string]int{"removed": n})
}

func writeJSON(w http.ResponseWriter, v any) { writeJSONStatus(w, http.StatusOK, v) }

func writeJSONStatus(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func httpError(w http.ResponseWriter, code int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": msg})
}

func crushError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, crush.ErrNotRunning):
		httpError(w, http.StatusServiceUnavailable, "crush is not running (no crush open with client/server mode)")
	case errors.Is(err, context.Canceled):
		// The browser went away.
	default:
		slog.Warn("Crush request failed", "error", err)
		httpError(w, http.StatusBadGateway, err.Error())
	}
}

func baseName(p string) string {
	if i := strings.LastIndexAny(p, `/\`); i >= 0 {
		return p[i+1:]
	}
	return p
}

// isPagePath tells whether a path is one of the page's own: "/", a
// project, a chat in it, or a subagent of that chat.
func isPagePath(p string) bool {
	if p == "/" {
		return true
	}
	parts := strings.Split(strings.Trim(p, "/"), "/")
	if len(parts) > 3 || parts[0] == "" || parts[0] == "favicon.ico" {
		return false
	}
	switch parts[0] {
	case "api", "assets":
		return false
	}
	for _, x := range parts {
		if x == "" || x == "." || x == ".." {
			return false
		}
	}
	return true
}
