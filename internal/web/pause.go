package web

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/nebuloss/mash/internal/crush"
)

// Crush cannot pause an agent: every agent runs in its one process. mash
// pauses one by stopping its turn and then holding it: while it is paused,
// any turn that starts in it (a subagent's report waking it, a queued
// prompt) is stopped too. Resuming tells it to carry on where it stopped;
// a paused subagent is resumed through its parent, the only one that can
// message it. The conversation is kept; the step that was cut is redone.

// pause is one paused chat.
type pause struct {
	SID    string `json:"sid"`
	WS     string `json:"ws"`   // Workspace id when paused; ids change on restart.
	Path   string `json:"path"` // Its folder, which does not.
	Parent string `json:"parent,omitempty"`
	// What its parent calls it: the subagent's title and dispatch label.
	Name string `json:"name,omitempty"`
	At   int64  `json:"at"` // Unix milliseconds.
}

// pauses are the paused chats, kept on disk across restarts.
type pauses struct {
	mu   sync.Mutex
	m    map[string]pause
	file string
}

func newPauses(dir string) *pauses {
	p := &pauses{m: map[string]pause{}}
	if dir == "" {
		return p
	}
	p.file = filepath.Join(dir, "paused.json")
	if b, err := os.ReadFile(p.file); err == nil {
		var list []pause
		if json.Unmarshal(b, &list) == nil {
			for _, x := range list {
				p.m[x.SID] = x
			}
		}
	}
	return p
}

func (p *pauses) listLocked() []pause {
	out := make([]pause, 0, len(p.m))
	for _, x := range p.m {
		out = append(out, x)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].At < out[j].At })
	return out
}

func (p *pauses) list() []pause {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.listLocked()
}

func (p *pauses) get(sid string) (pause, bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	x, ok := p.m[sid]
	return x, ok
}

func (p *pauses) len() int {
	p.mu.Lock()
	defer p.mu.Unlock()
	return len(p.m)
}

// update changes the set and saves it.
func (p *pauses) update(fn func(m map[string]pause)) {
	p.mu.Lock()
	fn(p.m)
	list := p.listLocked()
	p.mu.Unlock()
	if p.file == "" {
		return
	}
	b, _ := json.Marshal(list)
	tmp := p.file + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err == nil {
		_ = os.Rename(tmp, p.file)
	}
}

// pausesChanged tells browsers and the hub.
func (srv *Server) pausesChanged() {
	srv.hub.Hold("paused", srv.paused.len() > 0)
	srv.hub.Publish("", "paused", srv.paused.list())
}

// holdPaused stops a turn that starts in a paused chat.
func (srv *Server) holdPaused(ws, typ, op string, data json.RawMessage) {
	if typ != "message" || op != "created" {
		return
	}
	var m struct {
		SessionID string `json:"session_id"`
		Role      string `json:"role"`
	}
	if json.Unmarshal(data, &m) != nil || m.Role != "assistant" {
		return
	}
	if _, ok := srv.paused.get(m.SessionID); !ok {
		return
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := srv.crush.Cancel(ctx, ws, m.SessionID); err != nil {
			slog.Warn("Failed to hold a paused chat", "session", m.SessionID, "error", err)
		}
	}()
}

// pauseTarget is a chat to pause along with the one asked.
type pauseTarget struct {
	SID  string `json:"sid"`
	Name string `json:"name"`
}

// handlePause pauses a chat, and the subagents the page lists with it.
func (srv *Server) handlePause(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	var req struct {
		Parent    string        `json:"parent"`
		Name      string        `json:"name"`
		Subagents []pauseTarget `json:"subagents"`
	}
	if r.ContentLength != 0 {
		if err := json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&req); err != nil {
			httpError(w, http.StatusBadRequest, "bad request")
			return
		}
	}
	sid := r.PathValue("sid")
	now := time.Now().UnixMilli()
	targets := append([]pauseTarget{{SID: sid, Name: req.Name}}, req.Subagents...)
	// Held first, then stopped: a stop's report cannot wake the chat.
	srv.paused.update(func(m map[string]pause) {
		for i, t := range targets {
			parent := req.Parent
			if i > 0 {
				parent = sid
			}
			m[t.SID] = pause{SID: t.SID, WS: ws.ID, Path: ws.Path, Parent: parent, Name: t.Name, At: now}
		}
	})
	srv.pausesChanged()
	for i := len(targets) - 1; i >= 0; i-- {
		if err := srv.crush.Cancel(r.Context(), ws.ID, targets[i].SID); err != nil && i == 0 {
			slog.Warn("Failed to stop a chat being paused", "session", targets[i].SID, "error", err)
		}
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleResume lets a paused chat run again and tells its agent to carry
// on: the chat's own, or its parent's for a subagent. With quiet, the hold
// is only lifted: a message the user sends does the rest.
func (srv *Server) handleResume(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	var req struct {
		Text  string `json:"text"`
		Quiet bool   `json:"quiet"`
	}
	if r.ContentLength != 0 {
		if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req); err != nil {
			httpError(w, http.StatusBadRequest, "bad request")
			return
		}
	}
	sid := r.PathValue("sid")
	p, ok := srv.paused.get(sid)
	if !ok {
		httpError(w, http.StatusConflict, "that chat is not paused")
		return
	}
	var kids []pause
	srv.paused.update(func(m map[string]pause) {
		delete(m, sid)
		for k, x := range m {
			if x.Parent == sid {
				kids = append(kids, x)
				delete(m, k)
			}
		}
	})
	srv.pausesChanged()
	if req.Quiet {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	to, text := sid, resumeText(kids, req.Text)
	if p.Parent != "" {
		// Only its parent can message a subagent.
		to, text = p.Parent, resumeChildText(p.Name, req.Text)
	}
	if err := srv.sendPrompt(r.Context(), ws.ID, crush.Prompt{SessionID: to, Prompt: text}); err != nil {
		crushError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// handlePaused lists the paused chats.
func (srv *Server) handlePaused(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, srv.paused.list())
}

func resumeText(kids []pause, extra string) string {
	var b strings.Builder
	b.WriteString("[mash] The user paused you and has now resumed you. Continue your task from where you stopped; redo the step that was cut off if it did not finish.")
	if len(kids) > 0 {
		b.WriteString("\n\nThese subagents of yours were paused with you and are stopped. Resume each with agent_send, telling it to continue its task from where it stopped:\n")
		for _, k := range kids {
			fmt.Fprintf(&b, "- %s\n", k.Name)
		}
	}
	if extra = strings.TrimSpace(extra); extra != "" {
		b.WriteString("\n\nThe user adds:\n\n" + extra)
	}
	return b.String()
}

func resumeChildText(name, extra string) string {
	s := fmt.Sprintf("[mash] The user paused your subagent %s and has now resumed it. Use agent_send to tell it to continue its task from where it stopped.", name)
	if extra = strings.TrimSpace(extra); extra != "" {
		s += " Pass it this from the user as well:\n\n" + extra
	} else {
		s += " Do nothing else."
	}
	return s
}
