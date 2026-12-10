package web

import (
	"context"
	"log/slog"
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
	mu      sync.Mutex
	m       map[string][]queuedSend // ws/sid -> prompts mash queued
	sending map[string]bool         // ws/sid -> a send-now is running
}

// queuedFor is how long mash remembers a queued prompt's attachments:
// longer than any turn, so a prompt crush ran long ago is forgotten.
const queuedFor = 6 * time.Hour

func (q *queueMemory) add(ws, sid string, p crush.Prompt) {
	if len(p.Attachments) == 0 {
		return
	}
	q.mu.Lock()
	defer q.mu.Unlock()
	if q.m == nil {
		q.m = map[string][]queuedSend{}
	}
	q.pruneLocked()
	k := ws + "/" + sid
	q.m[k] = append(q.m[k], queuedSend{prompt: p.Prompt, atts: p.Attachments, at: time.Now()})
}

// pruneLocked forgets old prompts in every chat, and chats left empty.
func (q *queueMemory) pruneLocked() {
	for k, xs := range q.m {
		keep := xs[:0]
		for _, x := range xs {
			if time.Since(x.at) < queuedFor {
				keep = append(keep, x)
			}
		}
		if len(keep) == 0 {
			delete(q.m, k)
		} else {
			q.m[k] = keep
		}
	}
}

// peek returns the attachments queued with a prompt text, keeping them.
func (q *queueMemory) peek(ws, sid, prompt string) []crush.Attachment {
	q.mu.Lock()
	defer q.mu.Unlock()
	for _, x := range q.m[ws+"/"+sid] {
		if x.prompt == prompt {
			return x.atts
		}
	}
	return nil
}

// take returns and forgets the attachments queued with a prompt text.
func (q *queueMemory) take(ws, sid, prompt string) []crush.Attachment {
	q.mu.Lock()
	defer q.mu.Unlock()
	k := ws + "/" + sid
	for i, x := range q.m[k] {
		if x.prompt == prompt {
			q.m[k] = append(q.m[k][:i], q.m[k][i+1:]...)
			if len(q.m[k]) == 0 {
				delete(q.m, k)
			}
			return x.atts
		}
	}
	return nil
}

// begin marks a send-now running for a chat; false if one already is.
func (q *queueMemory) begin(ws, sid string) bool {
	q.mu.Lock()
	defer q.mu.Unlock()
	if q.sending == nil {
		q.sending = map[string]bool{}
	}
	k := ws + "/" + sid
	if q.sending[k] {
		return false
	}
	q.sending[k] = true
	return true
}

func (q *queueMemory) end(ws, sid string) {
	q.mu.Lock()
	defer q.mu.Unlock()
	delete(q.sending, ws+"/"+sid)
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
// one, with any attachments mash queued them with. If a step fails after
// the queue was emptied, the prompts are sent back the way they came, so
// nothing is lost.
func (srv *Server) handleSendNow(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	sid := r.PathValue("sid")
	if !srv.queued.begin(ws.ID, sid) {
		httpError(w, http.StatusConflict, "already sending")
		return
	}
	defer srv.queued.end(ws.ID, sid)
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
	atts := make([][]crush.Attachment, len(ps))
	var all []crush.Attachment
	for i, p := range ps {
		atts[i] = srv.queued.peek(ws.ID, sid, p)
		all = append(all, atts[i]...)
	}
	if err := srv.crush.ClearQueue(ctx, ws.ID, sid); err != nil {
		crushError(w, err)
		return
	}
	// From here the prompts exist only in ps: a failure puts them back.
	// The browser may have gone, so restoring does not use its context.
	restore := func() {
		rctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
		defer cancel()
		for i, p := range ps {
			if err := srv.sendPrompt(rctx, ws.ID, crush.Prompt{SessionID: sid, Prompt: p, Attachments: atts[i]}); err != nil {
				slog.Warn("Could not put a queued prompt back", "ws", ws.ID, "session", sid, "err", err)
			}
		}
	}
	if err := srv.crush.Cancel(ctx, ws.ID, sid); err != nil {
		restore()
		crushError(w, err)
		return
	}
	// The turn winds down asynchronously; wait until the session is idle
	// so the prompt starts a run instead of queueing again.
	if err := srv.waitIdle(ctx, ws.ID, sid, 30*time.Second); err != nil {
		restore()
		httpError(w, http.StatusGatewayTimeout, "the agent did not stop in time; the messages are still waiting")
		return
	}
	prompt := strings.Join(ps, "\n\n")
	sctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
	defer cancel()
	if err := srv.sendPrompt(sctx, ws.ID, crush.Prompt{SessionID: sid, Prompt: prompt, Attachments: all}); err != nil {
		restore()
		crushError(w, err)
		return
	}
	for _, p := range ps {
		srv.queued.take(ws.ID, sid, p)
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
