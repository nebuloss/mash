package hub

import (
	"encoding/json"
	"testing"

	"github.com/nebuloss/mash/internal/crush"
)

func TestOpenPrompts(t *testing.T) {
	t.Parallel()
	h := New(nil)
	h.workspaces = []crush.Workspace{{ID: "w"}}
	note := func(typ, data string) {
		h.mu.Lock()
		defer h.mu.Unlock()
		h.notePromptLocked("w", typ, json.RawMessage(data))
	}
	count := func() int {
		h.mu.Lock()
		defer h.mu.Unlock()
		return len(h.promptsLocked())
	}
	note("permission_request", `{"id":"p1","session_id":"s","tool_call_id":"t1"}`)
	note("question_batch_request", `{"id":"q1","session_id":"s"}`)
	note("ssh_prompt_request", `{"id":"k1"}`)
	if n := count(); n != 3 {
		t.Fatalf("%d open, want 3", n)
	}
	note("permission_notification", `{"session_id":"s","tool_call_id":"t1"}`) // Announces; settles nothing.
	if n := count(); n != 3 {
		t.Fatalf("announcement settled a request: %d open", n)
	}
	note("permission_notification", `{"session_id":"s","tool_call_id":"t1","granted":true}`)
	if n := count(); n != 2 {
		t.Fatalf("%d open after grant, want 2", n)
	}
	note("run_complete", `{"session_id":"s"}`)
	if n := count(); n != 1 {
		t.Fatalf("%d open after the run, want the SSH prompt only", n)
	}
	h.Resolved("w", "ssh_prompt_request", "k1")
	if n := count(); n != 0 {
		t.Fatalf("%d open after answering", n)
	}
	note("pinentry_prompt_request", `{"id":"g1"}`)
	h.workspaces = nil
	if n := count(); n != 0 {
		t.Fatal("a closed workspace kept its prompts")
	}
}
