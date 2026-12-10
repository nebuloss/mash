// Package hub relays crush's workspace events to connected browsers.
//
// Watching a workspace's event stream attaches mash to it as a client, and
// crush keeps a workspace open while any client is attached. mash must not
// keep a project alive by itself, so it holds a workspace only while
// another client (a crush terminal) is in it, and only while a browser is
// connected at all. When the last terminal leaves a project, mash lets go
// and crush closes it as if mash were not there.
package hub

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/nebuloss/mash/internal/crush"
)

const (
	// pollEvery is a safety net and paces the rechecks below: changes are
	// noticed as they happen, from the socket and crush's projects file
	// appearing or changing, and from a workspace's event stream ending.
	pollEvery    = 10 * time.Second
	releaseAfter = 30 * time.Second // How long streams outlive the last browser.
	retryEvery   = 2 * time.Second
	// settle is how long a fresh stream waits for crush to report the
	// other clients before mash judges the workspace unwatched.
	settle = 8 * time.Second
	// recheck is how often mash looks again at a workspace nobody was in:
	// a terminal may have picked a session since.
	recheck = 10 * time.Second
	// keepActive is how long a workspace stays followed after a chat in it
	// worked, though no terminal is in a chat there (one on its start
	// screen is not reported): a chat driven from mash is still live.
	keepActive = 5 * time.Minute
	subBuffer  = 512
)

// Hub fans crush events out to browser subscribers.
type Hub struct {
	crush *crush.Client
	kick  chan struct{} // Asks Run to poll now, e.g. when a browser connects.

	mu         sync.Mutex
	subs       map[*Sub]struct{}
	lastSub    time.Time // When the last browser left.
	streams    map[string]*stream
	idle       map[string]time.Time // Workspaces let go of, and when to look again.
	workspaces []crush.Workspace
	running    bool  // Whether a crush server answered the last poll.
	lastErr    error // Why the last poll failed, if it did.
	// views records which session each other client (a TUI) is viewing,
	// per workspace: views[ws][clientID] = sessionID.
	views map[string]map[string]string
	// prompts holds the requests waiting for an answer, per workspace.
	prompts map[string]map[promptKey]*openPrompt
	// Hooks for what mash itself keeps: see extra.go.
	observers []func(ws, typ, op string, data json.RawMessage)
	alsoOwn   func(clientID string) bool
	paused    func() json.RawMessage
	holding   map[string]bool      // Why the hub watches with no browser.
	active    map[string]time.Time // When a chat last worked, per workspace.
	ctx       context.Context      // Run's, for streams started outside a poll.
}

// stream is mash's attachment to one workspace. Each has its own client
// id, so mash can give one workspace back without dropping the others.
type stream struct {
	clientID string
	since    time.Time
	cancel   context.CancelFunc
	ready    chan struct{} // Closed once crush attached it.
	once     sync.Once
}

// Sub is one browser's event feed.
type Sub struct {
	C    chan []byte
	once sync.Once
}

// New returns a hub for the crush server behind c.
func New(c *crush.Client) *Hub {
	return &Hub{
		crush:   c,
		kick:    make(chan struct{}, 1),
		subs:    map[*Sub]struct{}{},
		streams: map[string]*stream{},
		idle:    map[string]time.Time{},
		views:   map[string]map[string]string{},
		prompts: map[string]map[promptKey]*openPrompt{},
		holding: map[string]bool{},
		active:  map[string]time.Time{},
	}
}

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

// poke asks Run to look at crush now.
func (h *Hub) poke() {
	select {
	case h.kick <- struct{}{}:
	default:
	}
}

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
	h.mu.Lock()
	h.ctx = ctx
	h.mu.Unlock()
	t := time.NewTicker(pollEvery)
	defer t.Stop()
	go watchFiles(ctx, []string{h.crush.Socket(), crush.ProjectsFile()}, h.poke)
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
	watching := len(h.subs) > 0 || time.Since(h.lastSub) < releaseAfter || len(h.holding) > 0
	h.mu.Unlock()
	if !watching {
		h.stopAll()
		return
	}

	cctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	ws, err := h.crush.Workspaces(cctx)
	cancel()

	// Crush lists workspaces in no fixed order; sort them so a reordering
	// is not taken for a change.
	slices.SortFunc(ws, func(a, b crush.Workspace) int { return strings.Compare(a.Path+a.ID, b.Path+b.ID) })

	h.mu.Lock()
	running := err == nil
	if !running {
		ws = nil
	}
	changed := running != h.running || !sameWorkspaces(ws, h.workspaces)
	h.running, h.lastErr = running, err
	h.workspaces = ws

	live := map[string]bool{}
	var release []string
	now := time.Now()
	for _, w := range ws {
		live[w.ID] = true
		st, ok := h.streams[w.ID]
		switch {
		case ok && len(h.views[w.ID]) == 0 && now.Sub(st.since) > settle && now.Sub(h.active[w.ID]) > keepActive:
			// No terminal is in it: give it back, so crush can close it.
			st.cancel()
			release = append(release, st.clientID)
			delete(h.streams, w.ID)
			h.idle[w.ID] = now.Add(recheck)
			changed = true
		case !ok && now.After(h.idle[w.ID]):
			delete(h.idle, w.ID)
			h.startLocked(ctx, w.ID)
		}
	}
	for id, st := range h.streams {
		if !live[id] {
			st.cancel()
			delete(h.streams, id)
			delete(h.views, id)
		}
	}
	for id := range h.idle {
		if !live[id] {
			delete(h.idle, id)
		}
	}
	for id := range h.active {
		if !live[id] {
			delete(h.active, id)
		}
	}
	var snap []byte
	if changed {
		snap = h.snapshotLocked()
	}
	h.mu.Unlock()

	h.release(release)
	if err != nil && !errors.Is(err, crush.ErrNotRunning) {
		slog.Warn("Listing crush workspaces failed", "error", err)
	}
	if snap != nil {
		h.broadcast(snap)
	}
}

// startLocked attaches to a workspace. The caller holds mu.
func (h *Hub) startLocked(ctx context.Context, ws string) {
	sctx, cancel := context.WithCancel(ctx)
	st := &stream{clientID: newUUID(), since: time.Now(), cancel: cancel, ready: make(chan struct{})}
	h.streams[ws] = st
	h.views[ws] = map[string]string{}
	go h.run(sctx, ws, st)
}

// Touch marks a workspace in use, as when mash sends a prompt there, and
// follows it if the hub had let it go, waiting a moment for the stream so
// the run's first events are not missed.
func (h *Hub) Touch(ctx context.Context, ws string) {
	h.mu.Lock()
	h.active[ws] = time.Now()
	st := h.streams[ws]
	if st == nil && h.ctx != nil && slices.ContainsFunc(h.workspaces, func(w crush.Workspace) bool { return w.ID == ws }) {
		delete(h.idle, ws)
		h.startLocked(h.ctx, ws)
		st = h.streams[ws]
	}
	h.mu.Unlock()
	if st == nil {
		return
	}
	t := time.NewTimer(3 * time.Second)
	defer t.Stop()
	select {
	case <-st.ready:
	case <-t.C:
	case <-ctx.Done():
	}
}

// release gives claims back to crush.
func (h *Hub) release(clientIDs []string) {
	for _, id := range clientIDs {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		if err := h.crush.ReleaseClient(ctx, id); err != nil && !errors.Is(err, crush.ErrNotRunning) {
			slog.Debug("Releasing crush client failed", "error", err)
		}
		cancel()
	}
}

// stopAll ends every stream and gives mash's claims back to crush.
func (h *Hub) stopAll() {
	h.mu.Lock()
	var ids []string
	for id, st := range h.streams {
		st.cancel()
		ids = append(ids, st.clientID)
		delete(h.streams, id)
	}
	h.views = map[string]map[string]string{}
	h.idle = map[string]time.Time{}
	h.mu.Unlock()
	h.release(ids)
}

func (h *Hub) run(ctx context.Context, ws string, st *stream) {
	clientID := st.clientID
	for ctx.Err() == nil {
		err := h.crush.EventsWith(ctx, ws, clientID, crush.EventsOptions{Open: func() { st.once.Do(func() { close(st.ready) }) }},
			func(ev json.RawMessage) { h.handle(ws, clientID, ev) })
		if ctx.Err() != nil {
			return
		}
		slog.Debug("Crush event stream ended", "workspace", ws, "error", err)
		// A stream ends when crush closes the workspace: look now.
		h.poke()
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
	Prompts    []Prompt                     `json:"prompts,omitempty"`
	Paused     json.RawMessage              `json:"paused,omitempty"`
}

func (h *Hub) handle(ws, own string, raw json.RawMessage) {
	var ev envelope
	if err := json.Unmarshal(raw, &ev); err != nil {
		return
	}
	data := ev.Payload.Payload
	switch ev.Type {
	case "message":
		data = StripMessage(data)
	case "session":
		data = DropBusy(data)
	case "client_session":
		var cs struct {
			ClientID  string `json:"client_id"`
			SessionID string `json:"session_id"`
		}
		if json.Unmarshal(data, &cs) != nil || h.isOwn(cs.ClientID) || cs.ClientID == own {
			return
		}
		h.mu.Lock()
		if h.views[ws] == nil {
			h.views[ws] = map[string]string{}
		}
		left := false
		if cs.SessionID == "" || ev.Payload.Type == "deleted" {
			delete(h.views[ws], cs.ClientID)
			left = len(h.views[ws]) == 0
		} else {
			h.views[ws][cs.ClientID] = cs.SessionID
		}
		snap := h.snapshotLocked()
		h.mu.Unlock()
		h.broadcast(snap)
		if left {
			// The last terminal left: decide now rather than at the next
			// poll, so the project closes promptly.
			select {
			case h.kick <- struct{}{}:
			default:
			}
		}
		return
	case "skills_event", "config_changed", "update_available", "host_theme":
		return // Not shown in mash.
	}
	h.mu.Lock()
	h.notePromptLocked(ws, ev.Type, data)
	if ev.Type == "message" {
		h.active[ws] = time.Now()
	}
	observers := h.observers
	h.mu.Unlock()
	for _, fn := range observers {
		fn(ws, ev.Type, ev.Payload.Type, data)
	}
	b, err := json.Marshal(Out{Kind: "event", WS: ws, Type: ev.Type, Op: ev.Payload.Type, Data: data})
	if err != nil {
		return
	}
	h.broadcast(b)
}

// isOwn reports whether a client id is one of mash's own attachments.
func (h *Hub) isOwn(id string) bool {
	h.mu.Lock()
	also := h.alsoOwn
	for _, st := range h.streams {
		if st.clientID == id {
			h.mu.Unlock()
			return true
		}
	}
	h.mu.Unlock()
	return also != nil && also(id)
}

// snapshotLocked lists every workspace the crush server has open. A
// workspace stays open only while a client holds it, and mash lets go of
// the ones no terminal is in, so this is the set of projects open in a
// crush terminal, start screen included.
func (h *Hub) snapshotLocked() []byte {
	o := Out{Kind: "snapshot", Running: h.running, Workspaces: h.workspaces, Views: h.views, Prompts: h.promptsLocked()}
	if h.paused != nil {
		o.Paused = h.paused()
	}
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
