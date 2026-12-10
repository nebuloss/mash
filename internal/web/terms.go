package web

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"time"

	"github.com/nebuloss/mash/internal/crush"
	"github.com/nebuloss/mash/internal/term"
)

// The agent's interactive terminals, which mash runs for crush 1.0 and
// shows live: the browser watches one, and types into it while the user
// holds its keyboard.

// sendPrompt gives a chat's agent a prompt, mash first standing ready to
// run the terminals it may open: crush only sends a terminal call to a
// client that said it views the chat.
func (srv *Server) sendPrompt(ctx context.Context, ws string, p crush.Prompt) error {
	if srv.hub != nil {
		srv.hub.Touch(ctx, ws)
	}
	if srv.terms != nil {
		srv.terms.Prepare(ctx, ws, p.SessionID)
	}
	return srv.crush.Send(ctx, ws, p)
}

// maxInput bounds one write of typed input.
const maxInput = 64 << 10

func (srv *Server) handleTerms(w http.ResponseWriter, _ *http.Request) {
	if srv.terms == nil {
		writeJSON(w, []term.Info{})
		return
	}
	writeJSON(w, srv.terms.List())
}

func (srv *Server) term(w http.ResponseWriter, r *http.Request) (*term.Session, bool) {
	if srv.terms == nil {
		httpError(w, http.StatusNotFound, "no such terminal")
		return nil, false
	}
	s, ok := srv.terms.Get(r.PathValue("id"))
	if !ok {
		httpError(w, http.StatusNotFound, "no such terminal")
		return nil, false
	}
	return s, true
}

// handleTermStream streams a terminal as server-sent events: its state,
// the screen as it stands, then output as it comes.
func (srv *Server) handleTermStream(w http.ResponseWriter, r *http.Request) {
	s, ok := srv.term(w, r)
	if !ok {
		return
	}
	fl, ok := w.(http.Flusher)
	if !ok {
		httpError(w, http.StatusInternalServerError, "streaming unsupported")
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("X-Accel-Buffering", "no")
	frames, stop := s.Watch()
	defer stop()
	ping := time.NewTicker(25 * time.Second)
	defer ping.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-ping.C:
			if _, err := io.WriteString(w, ": ping\n\n"); err != nil {
				return
			}
			fl.Flush()
		case f := <-frames:
			b, err := json.Marshal(f)
			if err != nil {
				continue
			}
			if _, err := io.WriteString(w, "data: "+string(b)+"\n\n"); err != nil {
				return
			}
			// Send what is queued at once rather than flushing each piece.
			for more := true; more; {
				select {
				case f := <-frames:
					b, _ := json.Marshal(f)
					_, _ = io.WriteString(w, "data: "+string(b)+"\n\n")
				default:
					more = false
				}
			}
			fl.Flush()
		}
	}
}

// handleTermInput types into a terminal the user holds the keyboard of.
func (srv *Server) handleTermInput(w http.ResponseWriter, r *http.Request) {
	s, ok := srv.term(w, r)
	if !ok {
		return
	}
	var req struct {
		Data string `json:"data"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, maxInput)).Decode(&req); err != nil {
		httpError(w, http.StatusBadRequest, "bad input")
		return
	}
	if s.Exited() {
		httpError(w, http.StatusConflict, "the terminal has exited")
		return
	}
	if s.AgentHolds() {
		httpError(w, http.StatusConflict, "the agent holds the keyboard: take it first")
		return
	}
	if err := s.Write([]byte(req.Data)); err != nil {
		httpError(w, http.StatusServiceUnavailable, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleTermKeyboard gives the keyboard to the agent or takes it back.
func (srv *Server) handleTermKeyboard(w http.ResponseWriter, r *http.Request) {
	s, ok := srv.term(w, r)
	if !ok {
		return
	}
	var req struct {
		To string `json:"to"` // "agent" or "user".
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1024)).Decode(&req); err != nil || (req.To != "agent" && req.To != "user") {
		httpError(w, http.StatusBadRequest, "say who gets the keyboard: agent or user")
		return
	}
	s.SetAgent(req.To == "agent")
	w.WriteHeader(http.StatusNoContent)
}

// handleTermClose ends a terminal, or forgets one that already ended.
func (srv *Server) handleTermClose(w http.ResponseWriter, r *http.Request) {
	s, ok := srv.term(w, r)
	if !ok {
		return
	}
	if !s.Exited() {
		_ = s.Kill()
		select {
		case <-s.Done():
		case <-time.After(5 * time.Second):
		}
	} else {
		srv.terms.Remove(s.ID())
	}
	w.WriteHeader(http.StatusNoContent)
}
