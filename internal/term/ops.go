package term

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/nebuloss/mash/internal/crush"
)

// The operations crush sends, as its terminal tool names them.
const (
	opStart    = "start"
	opRead     = "read"
	opWrite    = "write"
	opPaste    = "paste"
	opKill     = "kill"
	opHandover = "handover"
	opTake     = "take"
	opInspect  = "inspect" // Describes a session for a permission prompt.
	opCancel   = "cancel"  // Withdraws a call in flight.
)

// Budgets, as crush's tool keeps them: it gives up on a call a little
// after these.
const (
	maxReadWait   = 5 * time.Minute
	userWait      = maxReadWait // How long a start or handover waits for the user.
	waitForWait   = 30 * time.Second
	waitForPoll   = 50 * time.Millisecond
	defaultSettle = 250 * time.Millisecond
	killWait      = 5 * time.Second
	noOutput      = "no output"
)

// params are the terminal tool's parameters.
type params struct {
	Action            string   `json:"action"`
	Command           string   `json:"command"`
	WorkingDir        string   `json:"working_dir"`
	Description       string   `json:"description"`
	Wait              *bool    `json:"wait"`
	Text              string   `json:"text"`
	Keys              []string `json:"keys"`
	SettleMs          int      `json:"settle_ms"`
	IncludeScrollback bool     `json:"include_scrollback"`
	WaitSeconds       int      `json:"wait_seconds"`
	WaitFor           string   `json:"wait_for"`
	Mouse             *mouse   `json:"mouse"`
	SessionID         string   `json:"session_id"`
}

type mouse struct {
	Action string `json:"action"`
	Button string `json:"button"`
	X      int    `json:"x"`
	Y      int    `json:"y"`
}

// metadata is what crush's tool reads back from a result.
type metadata struct {
	Action         string `json:"action"`
	SessionID      string `json:"session_id"`
	Command        string `json:"command,omitempty"`
	WorkingDir     string `json:"working_dir,omitempty"`
	Exited         bool   `json:"exited,omitempty"`
	ExitCode       int    `json:"exit_code,omitempty"`
	UserControlled bool   `json:"user_controlled,omitempty"`
}

func fail(msg string) crush.TerminalResult {
	return crush.TerminalResult{Content: msg, IsError: true}
}

func result(content string, m metadata) crush.TerminalResult {
	b, _ := json.Marshal(m)
	return crush.TerminalResult{Content: content, Metadata: string(b)}
}

func (p params) waits() bool { return p.Wait == nil || *p.Wait }

func (p params) readWait() time.Duration {
	if p.WaitFor != "" && p.WaitSeconds <= 0 {
		return waitForWait
	}
	return min(time.Duration(max(p.WaitSeconds, 0))*time.Second, maxReadWait)
}

// exec runs one terminal call of a chat.
func (h *Host) exec(ctx context.Context, ws, chat, op string, raw json.RawMessage) crush.TerminalResult {
	var p params
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &p); err != nil {
			return fail(fmt.Sprintf("invalid terminal parameters: %v", err))
		}
	}
	switch op {
	case opInspect:
		s, err := h.resolve(ws, chat, p.SessionID, false)
		if err != nil {
			return fail(err.Error())
		}
		return result("", metadata{
			Action: opInspect, SessionID: s.ID(), Command: s.Command(), WorkingDir: s.opts.Dir,
			Exited: s.Exited(), ExitCode: s.ExitCode(), UserControlled: !s.AgentHolds(),
		})
	case opStart:
		return h.start(ctx, ws, chat, p)
	case opRead:
		return h.read(ctx, ws, chat, p)
	case opWrite, opPaste:
		return h.write(ctx, ws, chat, op, p)
	case opKill:
		return h.kill(ctx, ws, chat, p)
	case opHandover:
		return h.handover(ctx, ws, chat, p)
	case opTake:
		s, err := h.resolve(ws, chat, p.SessionID, false)
		if err != nil {
			return fail(err.Error())
		}
		if s.Exited() {
			return fail(fmt.Sprintf("session %s has already exited; there is nothing to take", s.ID()))
		}
		s.SetAgent(true)
		return result(fmt.Sprintf(
			"You now hold the keyboard of terminal session %s; the user watches a read-only view. Drive it with write or paste, hand it back with handover, or end it with kill.\n\n<screen>\n%s\n</screen>\n\n%s",
			s.ID(), screen(s), s.Geometry()), metadata{Action: opTake, SessionID: s.ID(), Command: s.Command()})
	default:
		return fail(fmt.Sprintf("unknown terminal operation %q", op))
	}
}

func screen(s *Session) string {
	return cmp.Or(s.Screen(), noOutput)
}

// resolve finds a chat's session by id, or its running (else newest) one.
// With mustControl the agent must hold the keyboard of a running one.
func (h *Host) resolve(ws, chat, id string, mustControl bool) (*Session, error) {
	var s *Session
	for _, c := range h.chatSessions(ws, chat) {
		if id != "" {
			if c.ID() == id {
				s = c
			}
			continue
		}
		if s == nil || (!c.Exited() && s.Exited()) || (c.Exited() == s.Exited() && c.started.After(s.started)) {
			s = c
		}
	}
	if s == nil {
		if id != "" {
			return nil, fmt.Errorf("terminal session not found: %s", id)
		}
		return nil, errors.New("no terminal session is running")
	}
	if mustControl && !s.Exited() && !s.AgentHolds() {
		return nil, fmt.Errorf("the user holds the keyboard of terminal session %s; wait for them to hand it back (read with wait_seconds) or ask for it with action take", s.ID())
	}
	return s, nil
}

func (h *Host) start(ctx context.Context, ws, chat string, p params) crush.TerminalResult {
	dir := p.WorkingDir
	if dir == "" && h.dir != nil {
		dir = h.dir(ws)
	}
	s, err := h.startSession(Options{WS: ws, Chat: chat, Command: p.Command, Dir: dir, Description: p.Description, AgentDriven: !p.waits()})
	if errors.Is(err, errActive) {
		return fail("a terminal is already running in this chat. If you hold its keyboard, drive it with read/write or end it with kill first; if the user holds it, wait for them (read with wait_seconds) or ask for the keyboard with take")
	}
	if err != nil {
		return fail(fmt.Sprintf("could not start terminal session: %v", err))
	}
	m := metadata{Action: opStart, SessionID: s.ID(), Command: p.Command}
	if p.waits() {
		return waitForUser(ctx, s, m)
	}
	return result(fmt.Sprintf(
		"Terminal session %s started with command: %s\n\n"+
			"The terminal is open on the user's screen in read-only mode: they can watch but not type into it.\n\n"+
			"Next steps: read to see the current screen (set wait_seconds to block until it exits instead of polling), "+
			"write to send keystrokes (for example %q to answer a prompt), handover when the user must type (a password, a choice only they can make), "+
			"and kill to end the session.\n\nThe session keeps running until the command exits or it is killed.",
		s.ID(), p.Command, "y\\r"), m)
}

// waitForUser pauses the agent while the user works in the terminal: until
// the program exits, the user gives the agent the keyboard, or the budget
// runs out.
func waitForUser(ctx context.Context, s *Session, m metadata) crush.TerminalResult {
	timer := time.NewTimer(userWait)
	defer timer.Stop()
wait:
	for {
		changed := s.ControlChanged()
		if s.Exited() || s.AgentHolds() {
			break
		}
		select {
		case <-s.Done():
			break wait
		case <-changed:
		case <-timer.C:
			break wait
		case <-ctx.Done():
			return fail("canceled")
		}
	}
	m.Exited, m.ExitCode = s.Exited(), s.ExitCode()
	switch {
	case s.Exited():
		return result(fmt.Sprintf("Terminal session %s finished (command: %s, exit code %d).\n\n<transcript>\n%s\n</transcript>",
			s.ID(), s.Command(), s.ExitCode(), cmp.Or(s.Transcript(), noOutput)), m)
	case s.AgentHolds():
		return result(fmt.Sprintf(
			"The user handed you the keyboard of terminal session %s (command: %s): drive it with write or paste, hand it back with handover, or end it with kill.\n\n<screen>\n%s\n</screen>\n\n%s",
			s.ID(), s.Command(), screen(s), s.Geometry()), m)
	default:
		m.UserControlled = true
		return result(fmt.Sprintf(
			"Terminal session %s (command: %s) is still running after %s; the user may still be working in it.\n\n"+
				"Keep waiting with read (wait_seconds), or ask the user for the keyboard with take. The session ends when the command exits or it is killed.\n\n<screen>\n%s\n</screen>",
			s.ID(), s.Command(), userWait, screen(s)), m)
	}
}

func (h *Host) handover(ctx context.Context, ws, chat string, p params) crush.TerminalResult {
	s, err := h.resolve(ws, chat, p.SessionID, true)
	if err != nil {
		return fail(err.Error())
	}
	if s.Exited() {
		return fail(fmt.Sprintf("session %s has already exited; there is nothing to hand over", s.ID()))
	}
	if p.Description != "" {
		s.mu.Lock()
		s.opts.Description = p.Description
		s.mu.Unlock()
	}
	s.SetAgent(false)
	m := metadata{Action: opHandover, SessionID: s.ID(), Command: s.Command()}
	if p.waits() {
		return waitForUser(ctx, s, m)
	}
	m.UserControlled = true
	return result(fmt.Sprintf(
		"The user now holds the keyboard of terminal session %s; you cannot type into it until they hand it back or you take it with take. "+
			"Read it to follow along: wait_seconds blocks until the keyboard changes hands or the command exits.", s.ID()), m)
}

func (h *Host) read(ctx context.Context, ws, chat string, p params) crush.TerminalResult {
	s, err := h.resolve(ws, chat, p.SessionID, false)
	if err != nil {
		return fail(err.Error())
	}
	var note string
	if p.WaitFor != "" {
		found := waitForText(ctx, s, p.WaitFor, p.readWait())
		if ctx.Err() != nil {
			return fail("canceled")
		}
		if found {
			note = fmt.Sprintf("%q is on the screen.", p.WaitFor)
		} else {
			note = fmt.Sprintf("%q did not show up on the screen.", p.WaitFor)
		}
	} else if w := p.readWait(); w > 0 && !s.Exited() {
		changed := s.ControlChanged()
		select {
		case <-s.Done():
		case <-changed:
		case <-time.After(w):
		case <-ctx.Done():
			return fail("canceled")
		}
	}
	var parts []string
	if p.IncludeScrollback {
		if sb := s.Scrollback(); sb != "" {
			parts = append(parts, "<scrollback>\n"+sb+"\n</scrollback>")
		}
	}
	parts = append(parts, "<screen>\n"+screen(s)+"\n</screen>")
	status := fmt.Sprintf("Session %s: %s.", s.ID(), status(s))
	if !s.Exited() {
		if s.AgentHolds() {
			status += " You hold the keyboard."
		} else {
			status += " The user holds the keyboard; ask for it with take before typing."
		}
	}
	if note != "" {
		status = note + " " + status
	}
	parts = append(parts, status, s.Geometry())
	return result(strings.Join(parts, "\n\n"), metadata{
		Action: opRead, SessionID: s.ID(), Command: s.Command(), Exited: s.Exited(), ExitCode: s.ExitCode(),
		UserControlled: !s.Exited() && !s.AgentHolds(),
	})
}

func status(s *Session) string {
	switch {
	case !s.Exited():
		return "running"
	case s.ExitCode() != 0:
		return fmt.Sprintf("exited (exit code %d)", s.ExitCode())
	default:
		return "exited"
	}
}

func waitForText(ctx context.Context, s *Session, text string, wait time.Duration) bool {
	deadline := time.NewTimer(wait)
	defer deadline.Stop()
	tick := time.NewTicker(waitForPoll)
	defer tick.Stop()
	changed := s.ControlChanged()
	for {
		if strings.Contains(s.Screen(), text) {
			return true
		}
		select {
		case <-s.Done():
			return strings.Contains(s.Screen(), text)
		case <-changed:
			return strings.Contains(s.Screen(), text)
		case <-deadline.C:
			return false
		case <-ctx.Done():
			return false
		case <-tick.C:
		}
	}
}

func (h *Host) write(ctx context.Context, ws, chat, op string, p params) crush.TerminalResult {
	s, err := h.resolve(ws, chat, p.SessionID, true)
	if err != nil {
		return fail(err.Error())
	}
	if s.Exited() {
		return fail(fmt.Sprintf("session %s has already exited; nothing was sent", s.ID()))
	}
	var sent string
	if op == opPaste {
		if err := s.Paste(p.Text); err != nil {
			return fail(fmt.Sprintf("could not paste to session %s: %v", s.ID(), err))
		}
		sent = fmt.Sprintf("Pasted %d characters into terminal session %s", len(p.Text), s.ID())
	} else {
		if p.Text != "" {
			if err := s.Write([]byte(p.Text)); err != nil {
				return fail(fmt.Sprintf("could not write to session %s: %v", s.ID(), err))
			}
		}
		for _, name := range p.Keys {
			k, err := ParseKey(name)
			if err != nil {
				return fail(err.Error())
			}
			if err := s.SendKey(k); err != nil {
				return fail(err.Error())
			}
		}
		if p.Mouse != nil {
			ev, err := mouseEvent(*p.Mouse)
			if err != nil {
				return fail(err.Error())
			}
			if err := s.SendMouse(ev); err != nil {
				return fail(err.Error())
			}
		}
		sent = fmt.Sprintf("Sent %d bytes and %d keystrokes to terminal session %s", len(p.Text), len(p.Keys), s.ID())
	}
	settle := defaultSettle
	if p.SettleMs > 0 {
		settle = min(time.Duration(p.SettleMs)*time.Millisecond, 10*time.Second)
	}
	select {
	case <-time.After(settle):
	case <-ctx.Done():
		return fail("canceled")
	}
	return result(fmt.Sprintf("%s. Session: %s.\n\n<screen>\n%s\n</screen>\n\n%s", sent, status(s), screen(s), s.Geometry()),
		metadata{Action: op, SessionID: s.ID(), Command: s.Command(), Exited: s.Exited(), ExitCode: s.ExitCode()})
}

func (h *Host) kill(ctx context.Context, ws, chat string, p params) crush.TerminalResult {
	s, err := h.resolve(ws, chat, p.SessionID, true)
	if err != nil {
		return fail(err.Error())
	}
	running := !s.Exited()
	kerr := s.Kill()
	if running {
		select {
		case <-s.Done():
		case <-time.After(killWait):
		case <-ctx.Done():
			return fail("canceled")
		}
	}
	st := "The session had already exited."
	if running {
		st = "Session terminated."
		if kerr != nil {
			st = fmt.Sprintf("Session terminated (kill reported: %v).", kerr)
		}
	}
	if c := s.ExitCode(); c != 0 {
		st += fmt.Sprintf(" Exit code %d.", c)
	}
	return result(fmt.Sprintf("%s\n\n<transcript>\n%s\n</transcript>", st, cmp.Or(s.Transcript(), noOutput)),
		metadata{Action: opKill, SessionID: s.ID(), Command: s.Command(), Exited: true, ExitCode: s.ExitCode()})
}
