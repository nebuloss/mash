package term

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func host(t *testing.T) *Host {
	t.Helper()
	h := &Host{dir: func(string) string { return t.TempDir() }, chats: map[chatKey]*chatHost{}, sessions: map[string]*Session{}}
	t.Cleanup(h.Close)
	return h
}

func run(t *testing.T, h *Host, op string, p map[string]any) (string, metadata, bool) {
	t.Helper()
	raw, _ := json.Marshal(p)
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	r := h.exec(ctx, "ws", "chat", op, raw)
	var m metadata
	_ = json.Unmarshal([]byte(r.Metadata), &m)
	return r.Content, m, r.IsError
}

func TestAgentDrivesATerminal(t *testing.T) {
	t.Setenv("SHELL", "/bin/sh")
	h := host(t)
	out, m, isErr := run(t, h, opStart, map[string]any{"command": "printf 'name? '; read n; echo \"hi $n\"; sleep 30", "wait": false})
	if isErr || m.SessionID == "" {
		t.Fatalf("start: %s", out)
	}
	out, _, _ = run(t, h, opRead, map[string]any{"wait_for": "name?", "wait_seconds": 5})
	if !strings.Contains(out, `"name?" is on the screen`) || !strings.Contains(out, "You hold the keyboard") {
		t.Fatalf("read: %s", out)
	}
	out, _, isErr = run(t, h, opWrite, map[string]any{"text": "ann", "keys": []string{"enter"}, "settle_ms": 300})
	if isErr || !strings.Contains(out, "hi ann") {
		t.Fatalf("write: %s", out)
	}
	// One running terminal per chat.
	if out, _, isErr = run(t, h, opStart, map[string]any{"command": "true", "wait": false}); !isErr {
		t.Fatalf("second start: %s", out)
	}
	out, m, _ = run(t, h, opKill, map[string]any{})
	if !strings.Contains(out, "Session terminated") || !strings.Contains(out, "hi ann") || !m.Exited {
		t.Fatalf("kill: %s", out)
	}
}

func TestUserHoldsTheKeyboard(t *testing.T) {
	t.Setenv("SHELL", "/bin/sh")
	h := host(t)
	done := make(chan string, 1)
	go func() {
		out, _, _ := run(t, h, opStart, map[string]any{"command": "read secret; echo got-it"})
		done <- out
	}()
	var s *Session
	for i := 0; i < 100 && s == nil; i++ {
		time.Sleep(20 * time.Millisecond)
		if ss := h.chatSessions("ws", "chat"); len(ss) == 1 {
			s = ss[0]
		}
	}
	if s == nil || s.AgentHolds() {
		t.Fatal("no terminal, or the agent holds it")
	}
	// The agent may not type while the user holds the keyboard.
	if out, _, isErr := run(t, h, opWrite, map[string]any{"text": "x"}); !isErr || !strings.Contains(out, "user holds the keyboard") {
		t.Fatalf("agent write: %s", out)
	}
	if err := s.Write([]byte("hunter2\r")); err != nil {
		t.Fatal(err)
	}
	select {
	case out := <-done:
		if !strings.Contains(out, "finished") || !strings.Contains(out, "got-it") {
			t.Fatalf("start: %s", out)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("the start did not return when the program exited")
	}
}

func TestHandoverAndBack(t *testing.T) {
	t.Setenv("SHELL", "/bin/sh")
	h := host(t)
	_, m, _ := run(t, h, opStart, map[string]any{"command": "sleep 30", "wait": false})
	s, _ := h.Get(m.SessionID)
	done := make(chan string, 1)
	go func() {
		out, _, _ := run(t, h, opHandover, map[string]any{"description": "type the code"})
		done <- out
	}()
	for i := 0; i < 100 && s.AgentHolds(); i++ {
		time.Sleep(20 * time.Millisecond)
	}
	s.SetAgent(true) // The user gives it back from the browser.
	select {
	case out := <-done:
		if !strings.Contains(out, "handed you the keyboard") {
			t.Fatalf("handover: %s", out)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("handover did not return")
	}
}

func TestWatchStartsWithTheScreen(t *testing.T) {
	t.Setenv("SHELL", "/bin/sh")
	h := host(t)
	_, m, _ := run(t, h, opStart, map[string]any{"command": "echo hello-watch; sleep 30", "wait": false})
	s, _ := h.Get(m.SessionID)
	run(t, h, opRead, map[string]any{"wait_for": "hello-watch"})
	frames, stop := s.Watch()
	defer stop()
	if f := <-frames; f.Kind != "state" || f.Info == nil || f.Info.ID != s.ID() {
		t.Fatalf("first frame: %+v", f)
	}
	if f := <-frames; f.Kind != "screen" || f.Data == "" {
		t.Fatalf("second frame: %+v", f)
	}
}

func TestParseKey(t *testing.T) {
	for _, k := range []string{"enter", "ctrl+c", "shift+tab", "f5", "a", "alt+x"} {
		if _, err := ParseKey(k); err != nil {
			t.Errorf("%s: %v", k, err)
		}
	}
	for _, k := range []string{"", "ctrl", "hyperdrive", "bogus+a"} {
		if _, err := ParseKey(k); err == nil {
			t.Errorf("%q parsed", k)
		}
	}
}

func TestClientIDIsAUUIDThatSortsLast(t *testing.T) {
	id := newClientID()
	if len(id) != 36 || !strings.HasPrefix(id, "ffffffff-") || id[14] != '4' {
		t.Fatalf("id %s", id)
	}
}

func TestJanitorKeepsALiveRunButReapsAFinishedChat(t *testing.T) {
	h := host(t)
	mk := func(running bool) *chatHost {
		_, cancel := context.WithCancel(context.Background())
		return &chatHost{
			clientID: newClientID(), cancel: cancel, running: running,
			active: time.Now().Add(-2 * hostLinger),
			calls:  map[string]context.CancelFunc{}, ready: make(chan struct{}),
		}
	}
	live := chatKey{"ws", "live"}
	done := chatKey{"ws", "done"}
	h.chats[live] = mk(true)
	h.chats[done] = mk(false)

	h.sweep()
	if _, ok := h.chats[live]; !ok {
		t.Fatal("dropped a host with a live run; crush would cancel the subagent")
	}
	if _, ok := h.chats[done]; ok {
		t.Fatal("kept a host whose run ended and went quiet")
	}

	// Once the run ends and the chat stays quiet, the host is let go.
	h.chats[live].running = false
	h.chats[live].active = time.Now().Add(-2 * hostLinger)
	h.sweep()
	if _, ok := h.chats[live]; ok {
		t.Fatal("kept a finished, quiet host")
	}
}
