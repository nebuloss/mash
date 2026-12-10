// Package term runs the agent's interactive terminals for crush 1.0, the
// way crush's own terminal app does when it hosts them: crush sends mash
// the terminal calls of a chat, mash runs them in a PTY with a terminal
// emulator, answers with the screen as text, and shows the terminal live
// in the browser, where the user can watch it or take the keyboard.
package term

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
	"sync"
	"syscall"
	"time"

	"charm.land/cvt"
	uv "github.com/charmbracelet/ultraviolet"
	"github.com/charmbracelet/x/xpty"
)

// Sizes, as crush uses them.
const (
	DefaultCols = 80
	DefaultRows = 24
	scrollback  = 2000
	readBuffer  = 32 * 1024
	// inputQueue bounds pending input; a child that stopped reading
	// fills it and further writes fail instead of blocking.
	inputQueue = 128
	// drainWait is how long the reader may still drain output once the
	// child exited: a grandchild holding the PTY keeps it open forever.
	drainWait = 250 * time.Millisecond
)

// Options describe a terminal to start.
type Options struct {
	WS, Chat    string // The workspace and chat it belongs to.
	Command     string // Empty runs an interactive shell.
	Dir         string
	Description string
	Env         []string
	// AgentDriven gives the agent the keyboard; else the user holds it.
	AgentDriven bool
}

// Session is one running (or finished) terminal.
type Session struct {
	id      string
	opts    Options
	started time.Time

	emu  *cvt.SafeEmulator
	pty  xpty.Pty
	cmd  *exec.Cmd
	stop context.CancelFunc

	input     chan func()
	inputStop chan struct{}
	done      chan struct{}
	readDone  chan struct{}

	mu       sync.Mutex
	agent    bool          // The agent holds the keyboard.
	control  chan struct{} // Closed and replaced when the keyboard changes hands.
	exited   bool
	code     int
	closed   bool
	alt      bool
	bell     time.Time
	cwd      string
	title    string
	subs     map[chan Frame]struct{}
	onChange func(*Session) // Tells the host the state changed.
}

// Frame is what a browser watching a terminal receives.
type Frame struct {
	Kind string `json:"kind"`           // "screen" (all of it), "out" (more output) or "state".
	Data string `json:"data,omitempty"` // Base64 terminal bytes for screen and out.
	Info *Info  `json:"info,omitempty"` // For state.
}

// Info describes a terminal for the browser.
type Info struct {
	ID          string `json:"id"`
	WS          string `json:"ws"`
	Chat        string `json:"chat"`
	Command     string `json:"command"`
	Dir         string `json:"dir"`
	Description string `json:"description,omitempty"`
	Title       string `json:"title,omitempty"`
	Agent       bool   `json:"agent"` // The agent holds the keyboard.
	Exited      bool   `json:"exited"`
	Code        int    `json:"code"`
	Cols        int    `json:"cols"`
	Rows        int    `json:"rows"`
	Started     int64  `json:"started"` // Unix seconds.
}

// errActive is returned when the chat already runs a terminal.
var errActive = errors.New("a terminal is already running in this chat")

// start spawns a session.
func start(id string, o Options, onChange func(*Session)) (*Session, error) {
	emu := cvt.NewSafeEmulator(DefaultCols, DefaultRows)
	emu.SetScrollbackSize(scrollback)
	pty, err := xpty.NewPty(DefaultCols, DefaultRows)
	if err != nil {
		return nil, fmt.Errorf("could not allocate a pty: %w", err)
	}
	s := &Session{
		id:        id,
		opts:      o,
		started:   time.Now(),
		emu:       emu,
		pty:       pty,
		input:     make(chan func(), inputQueue),
		inputStop: make(chan struct{}),
		done:      make(chan struct{}),
		readDone:  make(chan struct{}),
		agent:     o.AgentDriven,
		control:   make(chan struct{}),
		subs:      map[chan Frame]struct{}{},
		onChange:  onChange,
	}
	emu.SetCallbacks(cvt.Callbacks{
		Title:     func(t string) { s.mu.Lock(); s.title = t; s.mu.Unlock() },
		AltScreen: func(on bool) { s.mu.Lock(); s.alt = on; s.mu.Unlock() },
		Bell:      func() { s.mu.Lock(); s.bell = time.Now(); s.mu.Unlock() },
	})

	// The user's shell, as crush's environment names it.
	shell := envValue(o.Env, "SHELL")
	if shell == "" {
		shell = os.Getenv("SHELL")
	}
	if shell == "" {
		shell = "sh"
	}
	args := []string{"-i"}
	if o.Command != "" {
		args = []string{"-c", o.Command}
	}
	ctx, cancel := context.WithCancel(context.Background())
	cmd := exec.CommandContext(ctx, shell, args...) // #nosec G204 -- the agent's command, which crush allowed.
	cmd.Dir = o.Dir
	cmd.Env = withEnv(o.Env, "TERM=xterm-256color", "COLORTERM=truecolor", "CLICOLOR_FORCE=1", "FORCE_COLOR=1", "CRUSH=1", "AGENT=crush", "AI_AGENT=crush")
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true, Setctty: true}
	// The context kills only the shell; Kill reaches its whole group.
	cmd.Cancel = func() error { return killGroup(cmd) }
	if err := pty.Start(cmd); err != nil {
		cancel()
		_ = pty.Close()
		return nil, fmt.Errorf("could not start %s: %w", shell, err)
	}
	s.cmd, s.stop = cmd, cancel

	go s.inputLoop()
	// What the emulator encodes (keys, mouse, paste, its answers to the
	// program's queries) goes to the program.
	go func() { _, _ = io.Copy(pty, emu) }()
	go s.readLoop()
	go s.waitLoop()
	return s, nil
}

func envValue(env []string, key string) string {
	for _, kv := range env {
		if k, v, ok := strings.Cut(kv, "="); ok && k == key {
			return v
		}
	}
	return ""
}

func withEnv(env []string, set ...string) []string {
	if env == nil {
		env = os.Environ()
	}
	keys := map[string]bool{}
	for _, kv := range set {
		k, _, _ := strings.Cut(kv, "=")
		keys[k] = true
	}
	out := make([]string, 0, len(env)+len(set))
	for _, kv := range env {
		k, _, _ := strings.Cut(kv, "=")
		if !keys[k] {
			out = append(out, kv)
		}
	}
	return append(out, set...)
}

func killGroup(cmd *exec.Cmd) error {
	if cmd.Process == nil {
		return nil
	}
	if err := syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL); err != nil && !errors.Is(err, syscall.ESRCH) {
		return err
	}
	return nil
}

func (s *Session) inputLoop() {
	for {
		select {
		case fn := <-s.input:
			fn()
		case <-s.inputStop:
			return
		}
	}
}

// enqueue runs fn on the input goroutine, failing when the child stopped
// reading and the queue is full.
func (s *Session) enqueue(fn func()) error {
	s.mu.Lock()
	closed := s.closed
	s.mu.Unlock()
	if closed {
		return errors.New("the terminal is closed")
	}
	select {
	case s.input <- fn:
		return nil
	case <-time.After(2 * time.Second):
		return errors.New("the program in the terminal is not reading its input")
	}
}

// readLoop mirrors the program's output into the emulator and to the
// browsers watching, under the lock that a new watcher's snapshot takes,
// so no output is lost or shown twice.
func (s *Session) readLoop() {
	defer close(s.readDone)
	buf := make([]byte, readBuffer)
	for {
		n, err := s.pty.Read(buf)
		if n > 0 {
			s.mu.Lock()
			_, _ = s.emu.Write(buf[:n])
			if len(s.subs) > 0 {
				f := Frame{Kind: "out", Data: base64.StdEncoding.EncodeToString(buf[:n])}
				for c := range s.subs {
					select {
					case c <- f:
					default: // A watcher that fell behind redraws when it comes back.
					}
				}
			}
			s.mu.Unlock()
		}
		if err != nil {
			return
		}
	}
}

func (s *Session) waitLoop() {
	err := xpty.WaitProcess(context.Background(), s.cmd)
	select {
	case <-s.readDone:
	case <-time.After(drainWait):
	}
	code := 0
	if err != nil {
		code = 1
		var ee *exec.ExitError
		if errors.As(err, &ee) {
			code = ee.ExitCode()
			if code < 0 {
				code = 128 + int(syscall.SIGKILL)
			}
		}
	}
	s.stop()
	s.mu.Lock()
	s.exited, s.code = true, code
	s.closed = true
	s.mu.Unlock()
	close(s.done)
	close(s.inputStop)
	_ = s.pty.Close()
	s.changed()
}

// changed tells the watchers and the host that the state changed.
func (s *Session) changed() {
	info := s.Info()
	s.mu.Lock()
	for c := range s.subs {
		select {
		case c <- Frame{Kind: "state", Info: &info}:
		default:
		}
	}
	fn := s.onChange
	s.mu.Unlock()
	if fn != nil {
		fn(s)
	}
}

// ID is the session's id.
func (s *Session) ID() string { return s.id }

// Chat is the chat that started it.
func (s *Session) Chat() string { return s.opts.Chat }

// Command is what it runs; empty for a shell.
func (s *Session) Command() string { return s.opts.Command }

// Done is closed when the program exited.
func (s *Session) Done() <-chan struct{} { return s.done }

// Exited reports whether the program exited.
func (s *Session) Exited() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.exited
}

// ExitCode is the program's exit code once it exited.
func (s *Session) ExitCode() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.code
}

// AgentHolds reports whether the agent holds the keyboard.
func (s *Session) AgentHolds() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.agent
}

// ControlChanged is closed the next time the keyboard changes hands.
func (s *Session) ControlChanged() <-chan struct{} {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.control
}

// SetAgent gives the keyboard to the agent, or with false to the user.
func (s *Session) SetAgent(agent bool) {
	s.mu.Lock()
	if s.agent == agent {
		s.mu.Unlock()
		return
	}
	s.agent = agent
	close(s.control)
	s.control = make(chan struct{})
	s.mu.Unlock()
	s.changed()
}

// Info describes the session.
func (s *Session) Info() Info {
	s.mu.Lock()
	defer s.mu.Unlock()
	return Info{
		ID: s.id, WS: s.opts.WS, Chat: s.opts.Chat, Command: s.opts.Command, Dir: s.opts.Dir,
		Description: s.opts.Description, Title: s.title, Agent: s.agent, Exited: s.exited, Code: s.code,
		Cols: s.emu.Width(), Rows: s.emu.Height(), Started: s.started.Unix(),
	}
}

// Write sends raw bytes, as typed, to the program.
func (s *Session) Write(b []byte) error {
	b = append([]byte(nil), b...)
	return s.enqueue(func() { _, _ = s.pty.Write(b) })
}

// SendKey sends a key, encoded for the mode the program set.
func (s *Session) SendKey(k uv.KeyEvent) error {
	return s.enqueue(func() { s.emu.SendKey(k) })
}

// SendMouse sends a mouse event, if the program asked for them.
func (s *Session) SendMouse(m uv.MouseEvent) error {
	return s.enqueue(func() { s.emu.SendMouse(m) })
}

// Paste sends text as a paste, bracketed when the program wants it so.
func (s *Session) Paste(text string) error {
	return s.enqueue(func() { s.emu.Paste(text) })
}

// Kill ends the program and everything it started.
func (s *Session) Kill() error {
	if s.Exited() {
		return nil
	}
	return killGroup(s.cmd)
}

// Screen is the visible screen as text.
func (s *Session) Screen() string {
	return strings.TrimRight(s.emu.String(), " \n")
}

// Scrollback is what scrolled off the screen, as text.
func (s *Session) Scrollback() string {
	sb := s.emu.Scrollback()
	if sb == nil {
		return ""
	}
	var b strings.Builder
	for i := range sb.Len() {
		if l := sb.Line(i); l != nil {
			b.WriteString(strings.TrimRight(l.String(), " \t"))
			b.WriteByte('\n')
		}
	}
	return strings.TrimRight(b.String(), " \n")
}

// Transcript is everything shown, for a reader who never saw the screen.
func (s *Session) Transcript() string {
	return strings.TrimRight(strings.TrimLeft(s.Scrollback()+"\n"+s.Screen(), "\n"), " \n")
}

// Geometry is what an agent needs between keystrokes: the size, where the
// cursor is, and what the program is doing.
func (s *Session) Geometry() string {
	g := fmt.Sprintf("Screen is %d columns by %d rows", s.emu.Width(), s.emu.Height())
	pos := s.emu.CursorPosition()
	c := fmt.Sprintf("Cursor at row %d, column %d", pos.Y+1, pos.X+1)
	if s.emu.CursorHidden() {
		c += " (the program hid its cursor)"
	}
	g += ". " + c + ". Working dir: " + s.opts.Dir
	s.mu.Lock()
	alt, bell := s.alt, s.bell
	s.mu.Unlock()
	if alt {
		g += ". The program is drawing a full-screen TUI (alternate screen)"
	}
	if !bell.IsZero() && time.Since(bell) < 10*time.Second {
		g += ". The program rang the terminal bell just now"
	}
	return g
}

// Watch streams the terminal to a browser: first the whole screen, then
// output as it comes and state changes. stop ends it.
func (s *Session) Watch() (frames <-chan Frame, stop func()) {
	c := make(chan Frame, 256)
	info := s.Info()
	s.mu.Lock()
	c <- Frame{Kind: "state", Info: &info}
	c <- Frame{Kind: "screen", Data: base64.StdEncoding.EncodeToString([]byte(s.snapshotLocked()))}
	s.subs[c] = struct{}{}
	s.mu.Unlock()
	var once sync.Once
	return c, func() {
		once.Do(func() {
			s.mu.Lock()
			delete(s.subs, c)
			s.mu.Unlock()
		})
	}
}

// snapshotLocked draws the terminal as it stands, for a browser terminal
// that starts blank: the lines that scrolled off, then the screen with its
// colors, and the cursor where the program left it.
func (s *Session) snapshotLocked() string {
	var b strings.Builder
	rows := s.emu.Height()
	b.WriteString("\x1b[0m\x1b[H\x1b[2J")
	if sb := s.emu.Scrollback(); sb != nil && sb.Len() > 0 && !s.alt {
		for i := range sb.Len() {
			if l := sb.Line(i); l != nil {
				b.WriteString(l.Render())
			}
			b.WriteString("\x1b[0m\r\n")
		}
		// Scroll them all into the history: the screen is drawn on a
		// blank page.
		b.WriteString(strings.Repeat("\n", rows-1))
	}
	if s.alt {
		b.WriteString("\x1b[?1049h")
	}
	for i, line := range strings.Split(s.emu.Render(), "\n") {
		if i >= rows {
			break
		}
		fmt.Fprintf(&b, "\x1b[%d;1H\x1b[2K%s\x1b[0m", i+1, line)
	}
	pos := s.emu.CursorPosition()
	fmt.Fprintf(&b, "\x1b[%d;%dH", pos.Y+1, pos.X+1)
	if s.emu.CursorHidden() {
		b.WriteString("\x1b[?25l")
	} else {
		b.WriteString("\x1b[?25h")
	}
	return b.String()
}
