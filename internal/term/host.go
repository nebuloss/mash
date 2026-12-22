package term

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"log/slog"
	"sort"
	"sync"
	"time"

	"github.com/nebuloss/mash/internal/crush"
)

// How long mash stays a chat's terminal host after its run ended, so a
// follow-up turn finds its terminals; a chat with a terminal still running
// keeps it.
const (
	hostLinger   = 3 * time.Minute
	keepFinished = time.Hour // How long a finished terminal stays to look at.
	maxHosts     = 64
	retryEvery   = 3 * time.Second
)

// Host is mash as a crush client that runs the agent's terminals.
type Host struct {
	crush *crush.Client
	// dir gives a workspace's project folder, where terminals start.
	dir func(ws string) string
	// env is the environment terminals start with; nil is mash's own.
	env func() []string
	// publish tells the browsers a terminal changed.
	publish func(ws string, info Info)

	mu       sync.Mutex
	chats    map[chatKey]*chatHost
	sessions map[string]*Session
	seq      int
}

type chatKey struct{ ws, sid string }

// chatHost is mash's crush client for one chat: it says it views the chat
// and hosts terminals, so crush sends it that chat's terminal calls.
type chatHost struct {
	clientID string
	cancel   context.CancelFunc
	active   time.Time // Last sign of a run.
	// running is true while the session's run is live. Crush cancels the
	// run in a session no client views once its viewer leaves, so the
	// janitor must not drop the host (its only viewer) mid-run; a long,
	// quiet tool call emits no events, so elapsed time alone is no guide.
	running bool
	calls   map[string]context.CancelFunc
	ready   chan struct{} // Closed once crush knows the client views the chat.
	once    sync.Once
}

// NewHost returns a terminal host for the crush server behind c.
func NewHost(c *crush.Client, dir func(ws string) string, env func() []string, publish func(ws string, info Info)) *Host {
	h := &Host{crush: c, dir: dir, env: env, publish: publish, chats: map[chatKey]*chatHost{}, sessions: map[string]*Session{}}
	go h.janitor()
	return h
}

// newClientID is a random UUID that sorts after nearly all others: crush
// gives a tie between two clients viewing a chat to the lowest id, and a
// terminal app the user sits at should win it.
func newClientID() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	b[0], b[1], b[2], b[3] = 0xff, 0xff, 0xff, 0xff
	b[6] = b[6]&0x0f | 0x40
	b[8] = b[8]&0x3f | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

// IsOwn reports whether a crush client id is one of the host's.
func (h *Host) IsOwn(id string) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, c := range h.chats {
		if c.clientID == id {
			return true
		}
	}
	return false
}

// Observe follows crush's events: a chat at work gets a host before its
// agent can ask for a terminal.
func (h *Host) Observe(ws, typ, _ string, data json.RawMessage) {
	var f struct {
		SessionID string `json:"session_id"`
	}
	switch typ {
	case "message", "run_complete":
		if json.Unmarshal(data, &f) != nil || f.SessionID == "" {
			return
		}
	default:
		return
	}
	c := h.ensure(ws, f.SessionID)
	// A message means the session's run is live; run_complete ends it. The
	// janitor keeps a host whose run is live, so crush does not cancel the
	// unwatched subagent while it is still working.
	h.mu.Lock()
	c.running = typ == "message"
	h.mu.Unlock()
}

// Prepare makes mash the chat's terminal host before its agent starts,
// waiting a moment for crush to take note.
func (h *Host) Prepare(ctx context.Context, ws, sid string) {
	if sid == "" {
		return
	}
	c := h.ensure(ws, sid)
	t := time.NewTimer(3 * time.Second)
	defer t.Stop()
	select {
	case <-c.ready:
	case <-t.C:
		slog.Warn("Terminal host not ready in time", "session", sid)
	case <-ctx.Done():
	}
}

func (h *Host) ensure(ws, sid string) *chatHost {
	k := chatKey{ws, sid}
	h.mu.Lock()
	defer h.mu.Unlock()
	if c := h.chats[k]; c != nil {
		c.active = time.Now()
		return c
	}
	if len(h.chats) >= maxHosts {
		h.dropOldestLocked()
	}
	ctx, cancel := context.WithCancel(context.Background())
	c := &chatHost{clientID: newClientID(), cancel: cancel, active: time.Now(), calls: map[string]context.CancelFunc{}, ready: make(chan struct{})}
	h.chats[k] = c
	go h.run(ctx, k, c)
	return c
}

func (h *Host) dropOldestLocked() {
	var oldest chatKey
	var at time.Time
	// First look for a host with nothing going on; only if every host has a
	// live run fall back to one, so a full table does not cancel a working
	// subagent while an idle host could go instead. Never a running terminal.
	for _, incLive := range []bool{false, true} {
		for k, c := range h.chats {
			if h.runningLocked(k) || (!incLive && c.running) {
				continue
			}
			if at.IsZero() || c.active.Before(at) {
				oldest, at = k, c.active
			}
		}
		if !at.IsZero() {
			break
		}
	}
	if c := h.chats[oldest]; c != nil {
		c.cancel()
		delete(h.chats, oldest)
	}
}

func (h *Host) runningLocked(k chatKey) bool {
	for _, s := range h.sessions {
		if s.opts.WS == k.ws && s.opts.Chat == k.sid && !s.Exited() {
			return true
		}
	}
	return false
}

// run keeps the chat's client attached to crush.
func (h *Host) run(ctx context.Context, k chatKey, c *chatHost) {
	for ctx.Err() == nil {
		err := h.crush.EventsWith(ctx, k.ws, c.clientID, crush.EventsOptions{
			TerminalHost: true,
			Open: func() {
				// Crush attaches the client before it answers: now it can
				// say which chat it views.
				go func() {
					if err := h.crush.SetCurrentSession(ctx, k.ws, c.clientID, k.sid); err != nil {
						if ctx.Err() == nil {
							slog.Warn("Terminal host could not report its chat", "session", k.sid, "error", err)
						}
						return
					}
					c.once.Do(func() { close(c.ready) })
					// Session events always report is_busy=false, so read
					// the real state from REST on every (re)connect: keep
					// hosting while the run is live, and recover from a
					// run_complete missed during a stream gap.
					if s, err := h.crush.Session(ctx, k.ws, k.sid); err == nil {
						busy, _ := s["is_busy"].(bool)
						h.mu.Lock()
						c.running = busy
						c.active = time.Now()
						h.mu.Unlock()
					}
				}()
			},
		}, func(ev json.RawMessage) { h.event(ctx, k, c, ev) })
		if ctx.Err() != nil {
			return
		}
		slog.Debug("Terminal host stream ended", "session", k.sid, "error", err)
		select {
		case <-ctx.Done():
			return
		case <-time.After(retryEvery):
		}
	}
}

// call is a terminal call as crush sends it.
type call struct {
	ID         string          `json:"id"`
	ClientID   string          `json:"client_id"`
	SessionID  string          `json:"session_id"`
	ToolCallID string          `json:"tool_call_id"`
	Op         string          `json:"op"`
	Params     json.RawMessage `json:"params"`
}

func (h *Host) event(ctx context.Context, k chatKey, c *chatHost, raw json.RawMessage) {
	var ev struct {
		Type    string `json:"type"`
		Payload struct {
			Payload json.RawMessage `json:"payload"`
		} `json:"payload"`
	}
	if json.Unmarshal(raw, &ev) != nil {
		return
	}
	if ev.Type == "message" || ev.Type == "run_complete" {
		// The chat still works: keep hosting it, whether or not the hub
		// follows this workspace. A message means the run is live; a
		// run_complete ends it and starts the linger.
		var m struct {
			SessionID string `json:"session_id"`
		}
		if json.Unmarshal(ev.Payload.Payload, &m) == nil && m.SessionID == k.sid {
			h.mu.Lock()
			c.active = time.Now()
			c.running = ev.Type == "message"
			h.mu.Unlock()
		}
		return
	}
	if ev.Type != "terminal_call" {
		return
	}
	var cl call
	if json.Unmarshal(ev.Payload.Payload, &cl) != nil || cl.ClientID != c.clientID {
		return
	}
	if cl.Op == opCancel {
		h.mu.Lock()
		cancel := c.calls[cl.ID]
		h.mu.Unlock()
		if cancel != nil {
			cancel()
		}
		return
	}
	cctx, cancel := context.WithCancel(ctx)
	h.mu.Lock()
	c.calls[cl.ID] = cancel
	c.active = time.Now()
	h.mu.Unlock()
	go func() {
		defer func() {
			cancel()
			h.mu.Lock()
			delete(c.calls, cl.ID)
			c.active = time.Now()
			h.mu.Unlock()
		}()
		chat := cl.SessionID
		if chat == "" {
			chat = k.sid
		}
		r := h.exec(cctx, k.ws, chat, cl.Op, cl.Params)
		if cctx.Err() != nil && ctx.Err() == nil {
			// Withdrawn: crush no longer waits for it.
			return
		}
		r.CallID = cl.ID
		actx, acancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer acancel()
		if err := h.crush.AnswerTerminal(actx, k.ws, c.clientID, r); err != nil {
			slog.Warn("Could not answer a terminal call", "op", cl.Op, "error", err)
		}
	}()
}

// janitor lets go of chats done working and of old finished terminals.
func (h *Host) janitor() {
	for range time.Tick(30 * time.Second) {
		h.sweep()
	}
}

// sweep drops the host of any chat whose run has ended and gone quiet past
// the linger, and forgets long-finished terminals. A chat whose run is
// still live keeps its host, so crush does not cancel the unwatched run.
func (h *Host) sweep() {
	h.mu.Lock()
	defer h.mu.Unlock()
	for k, c := range h.chats {
		if !c.running && len(c.calls) == 0 && !h.runningLocked(k) && time.Since(c.active) > hostLinger {
			c.cancel()
			delete(h.chats, k)
		}
	}
	for id, s := range h.sessions {
		if s.Exited() && time.Since(s.started) > keepFinished {
			delete(h.sessions, id)
		}
	}
}

// startSession starts a terminal for a chat, one running at a time.
func (h *Host) startSession(o Options) (*Session, error) {
	h.mu.Lock()
	if h.runningLocked(chatKey{o.WS, o.Chat}) {
		h.mu.Unlock()
		return nil, errActive
	}
	h.seq++
	id := fmt.Sprintf("term-%d-%d", time.Now().Unix(), h.seq)
	h.mu.Unlock()
	if o.Env == nil && h.env != nil {
		o.Env = h.env()
	}
	s, err := start(id, o, func(s *Session) {
		if h.publish != nil {
			h.publish(s.opts.WS, s.Info())
		}
	})
	if err != nil {
		return nil, err
	}
	h.mu.Lock()
	h.sessions[id] = s
	h.mu.Unlock()
	if h.publish != nil {
		h.publish(o.WS, s.Info())
	}
	return s, nil
}

// Get returns a terminal by id.
func (h *Host) Get(id string) (*Session, bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	s, ok := h.sessions[id]
	return s, ok
}

// Remove forgets a finished terminal.
func (h *Host) Remove(id string) {
	h.mu.Lock()
	s := h.sessions[id]
	if s != nil && s.Exited() {
		delete(h.sessions, id)
	}
	h.mu.Unlock()
	if s != nil && h.publish != nil {
		info := s.Info()
		info.Exited = true
		h.publish(s.opts.WS, Info{ID: id, WS: info.WS, Chat: info.Chat, Exited: true, Code: -1})
	}
}

// List describes the terminals, newest first.
func (h *Host) List() []Info {
	h.mu.Lock()
	ss := make([]*Session, 0, len(h.sessions))
	for _, s := range h.sessions {
		ss = append(ss, s)
	}
	h.mu.Unlock()
	out := make([]Info, 0, len(ss))
	for _, s := range ss {
		out = append(out, s.Info())
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Started > out[j].Started })
	return out
}

// chatSessions lists a chat's terminals.
func (h *Host) chatSessions(ws, chat string) []*Session {
	h.mu.Lock()
	defer h.mu.Unlock()
	var out []*Session
	for _, s := range h.sessions {
		if s.opts.WS == ws && s.opts.Chat == chat {
			out = append(out, s)
		}
	}
	return out
}

// Close kills every terminal, when mash stops.
func (h *Host) Close() {
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, s := range h.sessions {
		_ = s.Kill()
	}
	for _, c := range h.chats {
		c.cancel()
	}
}
