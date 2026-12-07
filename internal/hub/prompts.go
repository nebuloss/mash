package hub

import (
	"encoding/json"
	"sort"
	"time"
)

// Crush asks the user things over the event stream: to allow a tool call,
// to answer the agent's questions, for a GPG passphrase or an SSH
// password. It sends each request once, so the hub keeps the ones still
// open, per workspace, and puts them in every snapshot: a browser opened
// after the request still sees it. A request leaves when crush says it was
// answered (by mash or a terminal), when its run ends, or when its
// workspace closes.

// Prompt is an open request, as the browser receives it.
type Prompt struct {
	WS   string          `json:"ws"`
	Type string          `json:"type"` // The request's event type, e.g. "permission_request".
	Data json.RawMessage `json:"data"`
	At   time.Time       `json:"at"`
}

// promptKey identifies a request among a workspace's open ones.
type promptKey struct{ typ, id string }

type openPrompt struct {
	Prompt
	session  string // Empty for GPG and SSH prompts, which belong to no chat.
	toolCall string // For permissions, whose answer names the tool call only.
}

// notePrompt updates the open requests from an event; it reports whether
// the event was one of these.
func (h *Hub) notePromptLocked(ws, typ string, data json.RawMessage) bool {
	var f struct {
		ID         string `json:"id"`
		SessionID  string `json:"session_id"`
		ToolCallID string `json:"tool_call_id"`
		Granted    bool   `json:"granted"`
		Denied     bool   `json:"denied"`
		Cancelled  bool   `json:"cancelled"`
		BatchID    string `json:"batch_id"`
		RequestID  string `json:"request_id"`
	}
	if json.Unmarshal(data, &f) != nil {
		return false
	}
	if h.prompts[ws] == nil {
		h.prompts[ws] = map[promptKey]*openPrompt{}
	}
	open := h.prompts[ws]
	add := func() {
		if f.ID != "" {
			open[promptKey{typ, f.ID}] = &openPrompt{
				Prompt:   Prompt{WS: ws, Type: typ, Data: data, At: time.Now()},
				session:  f.SessionID,
				toolCall: f.ToolCallID,
			}
		}
	}
	switch typ {
	case "permission_request", "question_batch_request", "pinentry_prompt_request", "ssh_prompt_request":
		add()
	case "permission_notification":
		// All three false announces a request; any of them settles it.
		if f.Granted || f.Denied || f.Cancelled {
			for k, p := range open {
				if k.typ == "permission_request" && p.toolCall == f.ToolCallID {
					delete(open, k)
				}
			}
		}
	case "question_batch_notification":
		delete(open, promptKey{"question_batch_request", f.BatchID})
	case "pinentry_prompt_notification":
		delete(open, promptKey{"pinentry_prompt_request", f.RequestID})
	case "ssh_prompt_notification":
		delete(open, promptKey{"ssh_prompt_request", f.RequestID})
	case "run_complete":
		// A run that ended asks nothing more.
		for k, p := range open {
			if p.session != "" && p.session == f.SessionID {
				delete(open, k)
			}
		}
	default:
		return false
	}
	return true
}

// promptsLocked lists the open requests of the open workspaces, oldest
// first, and forgets those of workspaces that closed.
func (h *Hub) promptsLocked() []Prompt {
	live := map[string]bool{}
	for _, w := range h.workspaces {
		live[w.ID] = true
	}
	var out []Prompt
	for ws, open := range h.prompts {
		if !live[ws] {
			delete(h.prompts, ws)
			continue
		}
		for _, p := range open {
			out = append(out, p.Prompt)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].At.Before(out[j].At) })
	return out
}

// Resolved forgets a request mash answered, without waiting for crush's
// notification, which may not come if crush found it already settled.
func (h *Hub) Resolved(ws, typ, id string) {
	h.mu.Lock()
	delete(h.prompts[ws], promptKey{typ, id})
	h.mu.Unlock()
}
