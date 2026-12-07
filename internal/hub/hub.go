// Package hub relays crush's workspace events to connected browsers.
//
// Watching a workspace's event stream attaches crush-web to it as a client,
// and crush keeps a workspace open while any client is attached. So the hub
// only watches while at least one browser is connected, and gives its claims
// back shortly after the last one leaves: crush can then close projects and
// stop its server as it would without crush-web.
package hub

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"sync"
	"time"

	"github.com/nebuloss/crush-web/internal/crush"
)

const (
	pollEvery    = 3 * time.Second
	releaseAfter = 30 * time.Second // How long streams outlive the last browser.
	retryEvery   = 2 * time.Second
	subBuffer    = 512
)

// Hub fans crush events out to browser subscribers.
type Hub struct {
	crush    *crush.Client
	clientID string

	kick chan struct{} // Asks Run to poll now, e.g. when a browser connects.

	mu         sync.Mutex
	subs       map[*Sub]struct{}
	lastSub    time.Time // When the last browser left.
	streams    map[string]context.CancelFunc
	workspaces []crush.Workspace
	running    bool  // Whether a crush server answered the last poll.
	lastErr    error // Why the last poll failed, if it did.
	// views records which session each other client (a TUI) is viewing,
	// per workspace: views[ws][clientID] = sessionID.
	views map[string]map[string]string
}

// Sub is one browser's event feed.
type Sub struct {
	C    chan []byte
	once sync.Once
}

// New returns a hub for the crush server behind c.
func New(c *crush.Client) *Hub {
	return &Hub{
		crush:    c,
		clientID: newUUID(),
		kick:     make(chan struct{}, 1),
		subs:     map[*Sub]struct{}{},
		streams:  map[string]context.CancelFunc{},
		views:    map[string]map[string]string{},
	}
}

// ClientID is the id crush-web uses as a crush client.
func (h *Hub) ClientID() string { return h.clientID }

// Subscribe registers a browser. The returned feed starts with a snapshot
// of the workspaces and what each TUI is viewing.
func (h *Hub) Subscribe() *Sub {
	s := &Sub{C: make(chan []byte, subBuffer)}
	h.mu.Lock()
	h.subs[s] = struct{}{}
	snap := h.snapshotLocked()
	h.mu.Unlock()
	s.C <- snap
	select {
	case h.kick <- struct{}{}:
	default:
	}
	return s
}

// Unsubscribe removes a browser.
func (h *Hub) Unsubscribe(s *Sub) {
	h.mu.Lock()
	if _, ok := h.subs[s]; ok {
		delete(h.subs, s)
		if len(h.subs) == 0 {
			h.lastSub = time.Now()
		}
	}
	h.mu.Unlock()
	s.close()
}

func (s *Sub) close() { s.once.Do(func() { close(s.C) }) }

// Workspaces returns the workspaces seen by the last poll.
func (h *Hub) Workspaces() []crush.Workspace {
	h.mu.Lock()
	defer h.mu.Unlock()
	return slices.Clone(h.workspaces)
}

// Workspace returns one workspace by id.
func (h *Hub) Workspace(id string) (crush.Workspace, bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, w := range h.workspaces {
		if w.ID == id {
			return w, true
		}
	}
	return crush.Workspace{}, false
}

// Run polls crush and manages event streams until ctx ends.
func (h *Hub) Run(ctx context.Context) {
	t := time.NewTicker(pollEvery)
	defer t.Stop()
	h.poll(ctx)
	for {
		select {
		case <-ctx.Done():
			h.stopAll()
			return
		case <-t.C:
			h.poll(ctx)
		case <-h.kick:
			h.poll(ctx)
		}
	}
}

func (h *Hub) poll(ctx context.Context) {
	h.mu.Lock()
	watching := len(h.subs) > 0 || time.Since(h.lastSub) < releaseAfter
	h.mu.Unlock()
	if !watching {
		h.stopAll()
		return
	}

	cctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	ws, err := h.crush.Workspaces(cctx)
	cancel()

	h.mu.Lock()
	running := err == nil
	changed := running != h.running || !sameWorkspaces(ws, h.workspaces)
	h.running, h.lastErr = running, err
	if !running {
		ws = nil
	}
	h.workspaces = ws
	// Start streams for new workspaces, stop those that closed.
	live := map[string]bool{}
	for _, w := range ws {
		live[w.ID] = true
		if _, ok := h.streams[w.ID]; !ok {
			sctx, scancel := context.WithCancel(ctx)
			h.streams[w.ID] = scancel
			go h.stream(sctx, w.ID)
		}
	}
	for id, stop := range h.streams {
		if !live[id] {
			stop()
			delete(h.streams, id)
			delete(h.views, id)
		}
	}
	var snap []byte
	if changed {
		snap = h.snapshotLocked()
	}
	h.mu.Unlock()
	if err != nil && !errors.Is(err, crush.ErrNotRunning) {
		slog.Warn("Listing crush workspaces failed", "error", err)
	}
	if snap != nil {
		h.broadcast(snap)
	}
}

// stopAll ends every stream and gives crush-web's claims back to crush.
func (h *Hub) stopAll() {
	h.mu.Lock()
	had := len(h.streams) > 0
	for id, stop := range h.streams {
		stop()
		delete(h.streams, id)
	}
	h.views = map[string]map[string]string{}
	h.mu.Unlock()
	if had {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := h.crush.ReleaseClient(ctx, h.clientID); err != nil && !errors.Is(err, crush.ErrNotRunning) {
			slog.Debug("Releasing crush client failed", "error", err)
		}
	}
}

func (h *Hub) stream(ctx context.Context, ws string) {
	for ctx.Err() == nil {
		err := h.crush.Events(ctx, ws, h.clientID, func(ev json.RawMessage) { h.handle(ws, ev) })
		if ctx.Err() != nil {
			return
		}
		slog.Debug("Crush event stream ended", "workspace", ws, "error", err)
		select {
		case <-ctx.Done():
			return
		case <-time.After(retryEvery):
		}
	}
}

// envelope is crush's event wrapper: {type, payload: {type, payload}}.
type envelope struct {
	Type    string `json:"type"`
	Payload struct {
		Type    string          `json:"type"`
		Payload json.RawMessage `json:"payload"`
	} `json:"payload"`
}

// Out is what the browser receives.
type Out struct {
	Kind string          `json:"kind"`           // "event" or "snapshot".
	WS   string          `json:"ws,omitempty"`   // Workspace of an event.
	Type string          `json:"type,omitempty"` // Crush payload type, e.g. "message".
	Op   string          `json:"op,omitempty"`   // created, updated or deleted.
	Data json.RawMessage `json:"data,omitempty"`

	Running    bool                         `json:"running"`
	Error      string                       `json:"error,omitempty"`
	Workspaces []crush.Workspace            `json:"workspaces,omitempty"`
	Views      map[string]map[string]string `json:"views,omitempty"`
}

func (h *Hub) handle(ws string, raw json.RawMessage) {
	var ev envelope
	if err := json.Unmarshal(raw, &ev); err != nil {
		return
	}
	data := ev.Payload.Payload
	switch ev.Type {
	case "message":
		data = StripMessage(data)
	case "client_session":
		var cs struct {
			ClientID  string `json:"client_id"`
			SessionID string `json:"session_id"`
		}
		if json.Unmarshal(data, &cs) == nil && cs.ClientID != h.clientID {
			h.mu.Lock()
			if h.views[ws] == nil {
				h.views[ws] = map[string]string{}
			}
			if cs.SessionID == "" || ev.Payload.Type == "deleted" {
				delete(h.views[ws], cs.ClientID)
			} else {
				h.views[ws][cs.ClientID] = cs.SessionID
			}
			snap := h.snapshotLocked()
			h.mu.Unlock()
			h.broadcast(snap)
			return
		}
	case "lsp_event", "mcp_event", "skills_event", "config_changed", "update_available", "host_theme":
		return // Not shown in crush-web.
	}
	b, err := json.Marshal(Out{Kind: "event", WS: ws, Type: ev.Type, Op: ev.Payload.Type, Data: data})
	if err != nil {
		return
	}
	h.broadcast(b)
}

func (h *Hub) snapshotLocked() []byte {
	o := Out{Kind: "snapshot", Running: h.running, Workspaces: h.workspaces, Views: h.views}
	if h.lastErr != nil && !errors.Is(h.lastErr, crush.ErrNotRunning) {
		o.Error = h.lastErr.Error()
	}
	b, _ := json.Marshal(o)
	return b
}

func (h *Hub) broadcast(b []byte) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for s := range h.subs {
		select {
		case s.C <- b:
		default:
			// A browser that cannot keep up is dropped; it reconnects and
			// reloads from a fresh snapshot.
			delete(h.subs, s)
			s.close()
		}
	}
}

func sameWorkspaces(a, b []crush.Workspace) bool {
	return slices.EqualFunc(a, b, func(x, y crush.Workspace) bool { return x == y })
}

func newUUID() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	b[6] = b[6]&0x0f | 0x40
	b[8] = b[8]&0x3f | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}
