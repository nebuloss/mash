package web

import (
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strings"
)

// Endpoints of crush that mash passes on as they are: answering what the
// agent asks, permission settings, notes, and what the page shows about a
// chat or project (file history, git branch, language servers, MCP).
// Only these go through; the path is rebuilt from checked parts.

type relay struct {
	method, pattern string // Under /api/ws/{ws}.
	crush           string // Under /workspaces/{ws}; {sid} and {name} are filled in.
	// resolves names the request type an answer settles, and the body
	// field holding its id, so the hub forgets it at once.
	resolves, idField string
}

var relays = []relay{
	{"POST", "/permissions/grant", "/permissions/grant", "permission_request", "permission.id"},
	{"POST", "/permissions/mode", "/permissions/mode", "", ""},
	{"POST", "/sessions/{sid}/auto-approve", "/sessions/{sid}/auto-approve", "", ""},
	{"POST", "/questions/answer", "/questions/answer", "question_batch_request", "batch_request_id"},
	{"POST", "/questions/cancel", "/questions/cancel", "question_batch_request", "batch_request_id"},
	{"POST", "/pinentry/answer", "/pinentry/answer", "pinentry_prompt_request", "request_id"},
	{"POST", "/pinentry/cancel", "/pinentry/cancel", "pinentry_prompt_request", "request_id"},
	{"POST", "/ssh/answer", "/ssh/answer", "ssh_prompt_request", "request_id"},
	{"POST", "/ssh/cancel", "/ssh/cancel", "ssh_prompt_request", "request_id"},
	{"POST", "/sessions/{sid}/notes", "/agent/sessions/{sid}/notes", "", ""},
	{"GET", "/sessions/{sid}/history", "/sessions/{sid}/history", "", ""},
	{"GET", "/git/branch", "/git/branch", "", ""},
	{"GET", "/lsps", "/lsps", "", ""},
	{"GET", "/lsps/{name}/diagnostics", "/lsps/{name}/diagnostics", "", ""},
	{"GET", "/mcp/states", "/mcp/states", "", ""},
	{"POST", "/mcp/start", "/mcp/start", "", ""},
	{"POST", "/lsps/start", "/lsps/start", "", ""},
}

func (srv *Server) routeRelays() {
	for _, rl := range relays {
		srv.mux.HandleFunc(rl.method+" /api/ws/{ws}"+rl.pattern, srv.requireAuth(srv.relayHandler(rl)))
	}
	srv.mux.HandleFunc("GET /api/ws/{ws}/info", srv.requireAuth(srv.handleWorkspaceInfo))
	srv.mux.HandleFunc("GET /api/ws/{ws}/prompts", srv.requireAuth(srv.handleUserPrompts))
}

func (srv *Server) relayHandler(rl relay) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ws, ok := srv.workspace(w, r)
		if !ok {
			return
		}
		path := "/workspaces/" + url.PathEscape(ws.ID) + rl.crush
		path = strings.ReplaceAll(path, "{sid}", url.PathEscape(r.PathValue("sid")))
		path = strings.ReplaceAll(path, "{name}", url.PathEscape(r.PathValue("name")))
		var body []byte
		if r.Method == http.MethodPost {
			b, err := io.ReadAll(io.LimitReader(r.Body, 256<<10))
			if err != nil {
				httpError(w, http.StatusBadRequest, "cannot read the request")
				return
			}
			if len(b) > 0 && !json.Valid(b) {
				httpError(w, http.StatusBadRequest, "expected JSON")
				return
			}
			body = b
		}
		status, out, err := srv.crush.Raw(r.Context(), r.Method, path, body)
		if err != nil {
			crushError(w, err)
			return
		}
		if status < 300 && rl.resolves != "" {
			if id := jsonField(body, rl.idField); id != "" {
				srv.hub.Resolved(ws.ID, rl.resolves, id)
			}
		}
		w.Header().Set("Content-Type", "application/json")
		if status >= 300 {
			// Crush says {"message": ...}; the page reads {"error": ...}.
			var e struct {
				Message string `json:"message"`
			}
			if json.Unmarshal(out, &e) == nil && e.Message != "" {
				httpError(w, status, e.Message)
				return
			}
		}
		w.WriteHeader(status)
		_, _ = w.Write(out)
	}
}

// jsonField reads a string at a dotted path in a JSON object.
func jsonField(b []byte, path string) string {
	var v any
	if json.Unmarshal(b, &v) != nil {
		return ""
	}
	for _, k := range strings.Split(path, ".") {
		m, ok := v.(map[string]any)
		if !ok {
			return ""
		}
		v = m[k]
	}
	s, _ := v.(string)
	return s
}

// handleWorkspaceInfo returns what the page needs of a workspace that the
// list of workspaces leaves out: its permission mode.
func (srv *Server) handleWorkspaceInfo(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	status, out, err := srv.crush.Raw(r.Context(), http.MethodGet, "/workspaces/"+url.PathEscape(ws.ID), nil)
	if err != nil {
		crushError(w, err)
		return
	}
	if status >= 300 {
		httpError(w, http.StatusBadGateway, "crush could not describe the project")
		return
	}
	var info struct {
		PermissionMode string `json:"permission_mode"`
	}
	_ = json.Unmarshal(out, &info)
	if info.PermissionMode == "" {
		info.PermissionMode = "normal"
	}
	writeJSON(w, info)
}

// userPrompt is one message the user sent, for the field's history.
type userPrompt struct {
	Text      string `json:"text"`
	SessionID string `json:"session_id"`
	At        int64  `json:"at"`
}

// handleUserPrompts lists what the user sent in the project's chats,
// newest first, text only: the field's history spans every chat.
func (srv *Server) handleUserPrompts(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	status, out, err := srv.crush.Raw(r.Context(), http.MethodGet, "/workspaces/"+url.PathEscape(ws.ID)+"/messages/user", nil)
	if err != nil {
		crushError(w, err)
		return
	}
	if status >= 300 {
		httpError(w, http.StatusBadGateway, "crush could not list the messages")
		return
	}
	var ms []struct {
		SessionID string `json:"session_id"`
		CreatedAt int64  `json:"created_at"`
		Parts     []struct {
			Type string `json:"type"`
			Data struct {
				Text string `json:"text"`
			} `json:"data"`
		} `json:"parts"`
	}
	_ = json.Unmarshal(out, &ms)
	list := []userPrompt{}
	seen := map[string]bool{}
	for _, m := range ms {
		var b strings.Builder
		for _, p := range m.Parts {
			if p.Type == "text" {
				b.WriteString(p.Data.Text)
			}
		}
		t := strings.TrimSpace(b.String())
		// mash appends a list of the files sent; the history keeps the words.
		if i := strings.Index(t, "Files sent from mash, saved on this machine:"); i >= 0 {
			t = strings.TrimSpace(t[:i])
		}
		if t == "" || seen[t] {
			continue
		}
		seen[t] = true
		list = append(list, userPrompt{Text: t, SessionID: m.SessionID, At: m.CreatedAt})
	}
	writeJSON(w, list)
}
