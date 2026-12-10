package hub

import "encoding/json"

// Observe calls fn with every event from crush, before browsers get it.
// It must not block.
func (h *Hub) Observe(fn func(ws, typ, op string, data json.RawMessage)) {
	h.mu.Lock()
	h.observers = append(h.observers, fn)
	h.mu.Unlock()
}

// AlsoOwn counts the crush clients fn reports as mash's own, like its
// terminal hosts: they are not terminal apps viewing a chat.
func (h *Hub) AlsoOwn(fn func(clientID string) bool) {
	h.mu.Lock()
	h.alsoOwn = fn
	h.mu.Unlock()
}

// SetPaused gives the paused chats, as JSON, for snapshots.
func (h *Hub) SetPaused(fn func() json.RawMessage) {
	h.mu.Lock()
	h.paused = fn
	h.mu.Unlock()
}

// Hold keeps the hub watching crush with no browser open, for a reason
// mash has (a paused chat to enforce, terminals to host), until each
// reason lets go.
func (h *Hub) Hold(reason string, on bool) {
	h.mu.Lock()
	was := len(h.holding) > 0
	if on {
		h.holding[reason] = true
	} else {
		delete(h.holding, reason)
	}
	changed := was != (len(h.holding) > 0)
	h.mu.Unlock()
	if changed && on {
		h.poke()
	}
}

// Publish sends browsers an event of mash's own.
func (h *Hub) Publish(ws, typ string, data any) {
	raw, err := json.Marshal(data)
	if err != nil {
		return
	}
	b, err := json.Marshal(Out{Kind: "event", WS: ws, Type: typ, Data: raw})
	if err != nil {
		return
	}
	h.broadcast(b)
}
