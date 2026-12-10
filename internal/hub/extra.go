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

// Hold keeps the hub watching crush with no browser open, while mash has
// something to enforce.
func (h *Hub) Hold(on bool) {
	h.mu.Lock()
	changed := h.holding != on
	h.holding = on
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
