package web

import (
	"context"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/nebuloss/mash/internal/crush"
)

// A message sent while the agent works waits in crush's queue until the
// turn ends. "Send now" stops the turn and sends what was waiting at once,
// as Claude Code does. Crush's queue only gives the text back, so mash
// keeps the attachments of the prompts it queued itself, to send them
// again with their text.

type queuedSend struct {
	prompt string
	atts   []crush.Attachment
	at     time.Time
}

type queueMemory struct {
	mu sync.Mutex
	m  map[string][]queuedSend // ws/sid -> prompts mash queued
}

func (q *queueMemory) add(ws, sid string, p crush.Prompt) {
	if len(p.Attachments) == 0 {
		return
	}
	q.mu.Lock()
	defer q.mu.Unlock()
	if q.m == nil {
		q.m = map[string][]queuedSend{}
	}
	k := ws + "/" + sid
	// Forget what is old: crush ran it long ago.
	keep := q.m[k][:0]
	for _, x := range q.m[k] {
		if time.Since(x.at) < 6*time.Hour {
			keep = append(keep, x)
		}
	}
	q.m[k] = append(keep, queuedSend{prompt: p.Prompt, atts: p.Attachments, at: time.Now()})
}

// take returns and forgets the attachments queued with a prompt text.
func (q *queueMemory) take(ws, sid, prompt string) []crush.Attachment {
	q.mu.Lock()
	defer q.mu.Unlock()
	k := ws + "/" + sid
	for i, x := range q.m[k] {
		if x.prompt == prompt {
			q.m[k] = append(q.m[k][:i], q.m[k][i+1:]...)
			return x.atts
		}
	}
	return nil
}

func (srv *Server) handleQueue(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	ps, err := srv.crush.QueuedPrompts(r.Context(), ws.ID, r.PathValue("sid"))
	if err != nil {
		crushError(w, err)
		return
	}
	if ps == nil {
		ps = []string{}
	}
	writeJSON(w, ps)
}

func (srv *Server) handleClearQueue(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	sid := r.PathValue("sid")
	if ps, err := srv.crush.QueuedPrompts(r.Context(), ws.ID, sid); err == nil {
		for _, p := range ps {
			srv.queued.take(ws.ID, sid, p)
		}
	}
	if err := srv.crush.ClearQueue(r.Context(), ws.ID, sid); err != nil {
		crushError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleSendNow stops the running turn and sends the waiting prompts as
// one, with any attachments mash queued them with.
func (srv *Server) handleSendNow(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	sid := r.PathValue("sid")
	ctx := r.Context()
	// Read the queue before stopping: stopping clears it.
	ps, err := srv.crush.QueuedPrompts(ctx, ws.ID, sid)
	if err != nil {
		crushError(w, err)
		return
	}
	if len(ps) == 0 {
		httpError(w, http.StatusConflict, "nothing is waiting to be sent")
		return
	}
	var atts []crush.Attachment
	for _, p := range ps {
		atts = append(atts, srv.queued.take(ws.ID, sid, p)...)
	}
	if err := srv.crush.ClearQueue(ctx, ws.ID, sid); err != nil {
		crushError(w, err)
		return
	}
	if err := srv.crush.Cancel(ctx, ws.ID, sid); err != nil {
		crushError(w, err)
		return
	}
	// The turn winds down asynchronously; wait until the session is idle
	// so the prompt starts a run instead of queueing again.
	if err := srv.waitIdle(ctx, ws.ID, sid, 30*time.Second); err != nil {
		httpError(w, http.StatusGatewayTimeout, "the agent did not stop in time; the messages were not sent")
		return
	}
	prompt := strings.Join(ps, "\n\n")
	if err := srv.crush.Send(ctx, ws.ID, crush.Prompt{SessionID: sid, Prompt: prompt, Attachments: atts}); err != nil {
		crushError(w, err)
		return
	}
	writeJSONStatus(w, http.StatusAccepted, map[string]int{"sent": len(ps)})
}

func (srv *Server) waitIdle(ctx context.Context, ws, sid string, limit time.Duration) error {
	ctx, cancel := context.WithTimeout(ctx, limit)
	defer cancel()
	for {
		s, err := srv.crush.AgentSession(ctx, ws, sid)
		if err == nil {
			if busy, _ := s["is_busy"].(bool); !busy {
				return nil
			}
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(250 * time.Millisecond):
		}
	}
}
