// Package crush talks to a local crush server over its Unix socket.
//
// Crush runs its agents in a background server when
// options.experimental.client_server is on; every TUI is a client of it. This
// package is a small client for the parts of its /v1 API that mash
// needs: workspaces, sessions, messages, sending prompts and the per-workspace
// event stream.
package crush

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// ErrNotRunning means no crush server is listening: no crush with
// client/server mode is open on this machine.
var ErrNotRunning = errors.New("crush server is not running")

// Client calls a crush server listening on a Unix socket.
type Client struct {
	socket string
	http   *http.Client // Bounded calls.
	long   *http.Client // Calls that run work: shell commands, compaction.
	stream *http.Client // Event streams, which never time out.
}

// DefaultSocket returns the socket crush listens on for the current user,
// mirroring crush's server.DefaultHost.
func DefaultSocket() string {
	name := fmt.Sprintf("crush-%d.sock", os.Getuid())
	dir := os.Getenv("XDG_RUNTIME_DIR")
	if dir == "" {
		dir = os.TempDir()
	}
	p := filepath.Join(dir, name)
	// Crush falls back to /tmp when the path is too long for a socket.
	if len(p) > 103 {
		p = filepath.Join("/tmp", name)
	}
	return p
}

// ProjectsFile returns crush's list of projects, which crush rewrites each
// time its server opens one, mirroring crush's own lookup.
func ProjectsFile() string {
	if d := os.Getenv("CRUSH_GLOBAL_DATA"); d != "" {
		return filepath.Join(d, "projects.json")
	}
	if d := os.Getenv("XDG_DATA_HOME"); d != "" {
		return filepath.Join(d, "crush", "projects.json")
	}
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".local", "share", "crush", "projects.json")
}

// Socket is the socket this client talks to.
func (c *Client) Socket() string { return c.socket }

// New returns a client for the crush server at socket.
func New(socket string) *Client {
	dial := func(ctx context.Context, _, _ string) (net.Conn, error) {
		var d net.Dialer
		return d.DialContext(ctx, "unix", socket)
	}
	return &Client{
		socket: socket,
		http: &http.Client{
			Timeout:   30 * time.Second,
			Transport: &http.Transport{DialContext: dial},
		},
		long: &http.Client{
			Timeout:   30 * time.Minute,
			Transport: &http.Transport{DialContext: dial},
		},
		stream: &http.Client{
			Transport: &http.Transport{DialContext: dial, ResponseHeaderTimeout: 15 * time.Second},
		},
	}
}

// Workspace is an open crush project.
type Workspace struct {
	ID             string `json:"id"`
	Path           string `json:"path"`
	DataDir        string `json:"data_dir"`
	PermissionMode string `json:"permission_mode"`
	Version        string `json:"version"`
}

// Session is a crush chat session. Subagent sessions have a ParentSessionID.
type Session struct {
	ID               string  `json:"id"`
	ParentSessionID  string  `json:"parent_session_id"`
	Title            string  `json:"title"`
	MessageCount     int64   `json:"message_count"`
	PromptTokens     int64   `json:"prompt_tokens"`
	CompletionTokens int64   `json:"completion_tokens"`
	Cost             float64 `json:"cost"`
	CreatedAt        int64   `json:"created_at"`
	UpdatedAt        int64   `json:"updated_at"`
	IsBusy           bool    `json:"is_busy"`
	AttachedClients  int     `json:"attached_clients"`
	// The message holding the chat's latest compaction summary, if any.
	SummaryMessageID string `json:"summary_message_id,omitempty"`
	// The agent's to-do list, which only crush keeps: without it here, a
	// page opened later would not see it.
	Todos []Todo `json:"todos,omitempty"`
}

// Todo is one step of an agent's to-do list.
type Todo struct {
	Content    string `json:"content"`
	Status     string `json:"status"`
	ActiveForm string `json:"active_form,omitempty"`
}

// Attachment is a file sent with a prompt. Content is base64 in JSON.
type Attachment struct {
	FilePath string `json:"file_path,omitempty"`
	FileName string `json:"file_name"`
	MimeType string `json:"mime_type"`
	Content  []byte `json:"content"`
}

// Prompt is a message for the agent of one session.
type Prompt struct {
	SessionID   string       `json:"session_id"`
	Prompt      string       `json:"prompt"`
	Attachments []Attachment `json:"attachments,omitempty"`
}

func (c *Client) url(path string, q url.Values) string {
	u := "http://crush/v1" + path
	if len(q) > 0 {
		u += "?" + q.Encode()
	}
	return u
}

func (c *Client) do(ctx context.Context, method, path string, body, out any) error {
	return c.doWith(c.http, ctx, method, path, body, out)
}

func (c *Client) doWith(hc *http.Client, ctx context.Context, method, path string, body, out any) error {
	var rd io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return err
		}
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.url(path, nil), rd)
	if err != nil {
		return err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := hc.Do(req)
	if err != nil {
		return wrapDial(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 2048))
		return fmt.Errorf("crush %s %s: %s: %s", method, path, resp.Status, strings.TrimSpace(string(msg)))
	}
	if out == nil {
		_, _ = io.Copy(io.Discard, resp.Body)
		return nil
	}
	return json.NewDecoder(resp.Body).Decode(out)
}

func wrapDial(err error) error {
	var op *net.OpError
	if errors.As(err, &op) && op.Op == "dial" {
		return fmt.Errorf("%w: %v", ErrNotRunning, err)
	}
	return err
}

// Workspaces lists the open workspaces.
func (c *Client) Workspaces(ctx context.Context) ([]Workspace, error) {
	var ws []Workspace
	return ws, c.do(ctx, http.MethodGet, "/workspaces", nil, &ws)
}

// Sessions lists a workspace's sessions, subagent sessions included.
func (c *Client) Sessions(ctx context.Context, ws string) ([]Session, error) {
	var ss []Session
	return ss, c.do(ctx, http.MethodGet, "/workspaces/"+url.PathEscape(ws)+"/sessions", nil, &ss)
}

// Session returns one session as crush encodes it, every field kept, so
// it can be saved back unchanged but for what the caller edits.
func (c *Client) Session(ctx context.Context, ws, sid string) (map[string]any, error) {
	var s map[string]any
	return s, c.do(ctx, http.MethodGet, "/workspaces/"+url.PathEscape(ws)+"/sessions/"+url.PathEscape(sid), nil, &s)
}

// SaveSession writes a session back. Crush stores every field it is given.
func (c *Client) SaveSession(ctx context.Context, ws, sid string, s map[string]any) (map[string]any, error) {
	var out map[string]any
	return out, c.do(ctx, http.MethodPut, "/workspaces/"+url.PathEscape(ws)+"/sessions/"+url.PathEscape(sid), s, &out)
}

// AgentSession returns a session with its effective model: "model" (the
// catalog entry) and "model_cfg" (provider, model, reasoning effort).
func (c *Client) AgentSession(ctx context.Context, ws, sid string) (map[string]any, error) {
	var s map[string]any
	return s, c.do(ctx, http.MethodGet, "/workspaces/"+url.PathEscape(ws)+"/agent/sessions/"+url.PathEscape(sid), nil, &s)
}

// SetSessionModel switches one session to another model.
func (c *Client) SetSessionModel(ctx context.Context, ws, sid string, model map[string]any) error {
	return c.do(ctx, http.MethodPost, "/workspaces/"+url.PathEscape(ws)+"/agent/sessions/"+url.PathEscape(sid)+"/model", map[string]any{"model": model}, nil)
}

// Config returns a workspace's merged configuration. It holds secrets.
func (c *Client) Config(ctx context.Context, ws string) (map[string]any, error) {
	var cfg map[string]any
	return cfg, c.do(ctx, http.MethodGet, "/workspaces/"+url.PathEscape(ws)+"/config", nil, &cfg)
}

// Providers returns crush's catalog of known providers and their models.
// It holds secrets.
func (c *Client) Providers(ctx context.Context, ws string) ([]map[string]any, error) {
	var ps []map[string]any
	return ps, c.do(ctx, http.MethodGet, "/workspaces/"+url.PathEscape(ws)+"/providers", nil, &ps)
}

// Skills lists the skills visible in a workspace.
func (c *Client) Skills(ctx context.Context, ws string) ([]map[string]any, error) {
	var ss []map[string]any
	return ss, c.do(ctx, http.MethodGet, "/workspaces/"+url.PathEscape(ws)+"/skills", nil, &ss)
}

// ReadSkill returns a skill's SKILL.md and its name.
func (c *Client) ReadSkill(ctx context.Context, ws, id string) ([]byte, string, error) {
	var out struct {
		Content []byte `json:"content"`
		Result  struct {
			Name string `json:"name"`
		} `json:"result"`
	}
	err := c.do(ctx, http.MethodPost, "/workspaces/"+url.PathEscape(ws)+"/skills/read", map[string]string{"skill_id": id}, &out)
	return out.Content, out.Result.Name, err
}

// MCPPrompts lists the prompts MCP servers offer.
func (c *Client) MCPPrompts(ctx context.Context, ws string) ([]map[string]any, error) {
	var ps []map[string]any
	return ps, c.do(ctx, http.MethodGet, "/workspaces/"+url.PathEscape(ws)+"/mcp/prompts", nil, &ps)
}

// MCPPrompt expands an MCP prompt with its arguments.
func (c *Client) MCPPrompt(ctx context.Context, ws, clientID, promptID string, args map[string]string) (string, error) {
	var out struct {
		Prompt string `json:"prompt"`
	}
	err := c.do(ctx, http.MethodPost, "/workspaces/"+url.PathEscape(ws)+"/mcp/get-prompt",
		map[string]any{"client_id": clientID, "prompt_id": promptID, "args": args}, &out)
	return out.Prompt, err
}

// InitPrompt returns the prompt crush uses to initialize a project.
func (c *Client) InitPrompt(ctx context.Context, ws string) (string, error) {
	var out struct {
		Prompt string `json:"prompt"`
	}
	return out.Prompt, c.do(ctx, http.MethodGet, "/workspaces/"+url.PathEscape(ws)+"/project/init-prompt", nil, &out)
}

// Summarize compacts a session, as crush's /compact does.
func (c *Client) Summarize(ctx context.Context, ws, sid string) error {
	return c.SummarizeWith(ctx, ws, sid, "")
}

func summarizePath(ws, sid string) string {
	return "/workspaces/" + url.PathEscape(ws) + "/agent/sessions/" + url.PathEscape(sid) + "/summarize"
}

// summarizeBody is what crush 1.0 takes with a compaction: what the
// summary should keep in mind. Older crush ignores it.
func summarizeBody(instructions string) any {
	if instructions == "" {
		return nil
	}
	return map[string]string{"instructions": instructions}
}

// SummarizeWith compacts a session, the summary minding instructions.
func (c *Client) SummarizeWith(ctx context.Context, ws, sid, instructions string) error {
	return c.doWith(c.long, ctx, http.MethodPost, summarizePath(ws, sid), summarizeBody(instructions), nil)
}

// SummarizePreview writes a compaction without adopting it (crush 1.0):
// the summary, how many messages it replaces and keeps. It is handed back
// as crush sent it, since accepting it takes it exactly so.
func (c *Client) SummarizePreview(ctx context.Context, ws, sid, instructions string) (json.RawMessage, error) {
	var out json.RawMessage
	return out, c.doWith(c.long, ctx, http.MethodPost, summarizePath(ws, sid)+"/preview", summarizeBody(instructions), &out)
}

// AcceptSummary adopts a previewed compaction.
func (c *Client) AcceptSummary(ctx context.Context, ws, sid string, preview json.RawMessage) error {
	return c.doWith(c.long, ctx, http.MethodPost, summarizePath(ws, sid)+"/preview/accept", preview, nil)
}

// DiscardSummary throws a previewed compaction away.
func (c *Client) DiscardSummary(ctx context.Context, ws, sid, checkpoint string) error {
	return c.do(ctx, http.MethodDelete, summarizePath(ws, sid)+"/preview/"+url.PathEscape(checkpoint), nil, nil)
}

// UndoSummary restores what the session's latest compaction replaced.
func (c *Client) UndoSummary(ctx context.Context, ws, sid string) error {
	return c.do(ctx, http.MethodDelete, summarizePath(ws, sid), nil, nil)
}

// Shell runs a command in the workspace without the model, as crush's
// ! does, and records it in the session.
func (c *Client) Shell(ctx context.Context, ws, sid, command string) (output string, exitCode int, err error) {
	var out struct {
		Output   string `json:"output"`
		ExitCode int    `json:"exit_code"`
	}
	err = c.doWith(c.long, ctx, http.MethodPost, "/workspaces/"+url.PathEscape(ws)+"/agent/sessions/"+url.PathEscape(sid)+"/shell",
		map[string]any{"command": command, "session_id": sid, "term_width": 100}, &out)
	return out.Output, out.ExitCode, err
}

// DeleteSession deletes a session and its messages.
func (c *Client) DeleteSession(ctx context.Context, ws, sid string) error {
	return c.do(ctx, http.MethodDelete, "/workspaces/"+url.PathEscape(ws)+"/sessions/"+url.PathEscape(sid), nil, nil)
}

// QueuedPrompts lists the prompts waiting for a busy session, as text.
func (c *Client) QueuedPrompts(ctx context.Context, ws, sid string) ([]string, error) {
	var ps []string
	return ps, c.do(ctx, http.MethodGet, "/workspaces/"+url.PathEscape(ws)+"/agent/sessions/"+url.PathEscape(sid)+"/prompts/list", nil, &ps)
}

// ClearQueue drops a session's waiting prompts.
func (c *Client) ClearQueue(ctx context.Context, ws, sid string) error {
	return c.do(ctx, http.MethodPost, "/workspaces/"+url.PathEscape(ws)+"/agent/sessions/"+url.PathEscape(sid)+"/prompts/clear", nil, nil)
}

// CreateSession starts a new, empty session in a workspace.
func (c *Client) CreateSession(ctx context.Context, ws, title string) (Session, error) {
	var s Session
	err := c.do(ctx, http.MethodPost, "/workspaces/"+url.PathEscape(ws)+"/sessions", map[string]string{"title": title}, &s)
	return s, err
}

// Messages returns a session's messages as crush encodes them. They are
// passed through as raw JSON so new part types reach the browser unchanged.
func (c *Client) Messages(ctx context.Context, ws, sid string) ([]json.RawMessage, error) {
	var ms []json.RawMessage
	p := "/workspaces/" + url.PathEscape(ws) + "/sessions/" + url.PathEscape(sid) + "/messages"
	return ms, c.do(ctx, http.MethodGet, p, nil, &ms)
}

// Send gives a prompt to a session's agent. Crush queues it when the agent
// is busy, as the TUI does.
func (c *Client) Send(ctx context.Context, ws string, p Prompt) error {
	return c.do(ctx, http.MethodPost, "/workspaces/"+url.PathEscape(ws)+"/agent", p, nil)
}

// Cancel stops the current run of a session.
func (c *Client) Cancel(ctx context.Context, ws, sid string) error {
	p := "/workspaces/" + url.PathEscape(ws) + "/agent/sessions/" + url.PathEscape(sid) + "/cancel"
	return c.do(ctx, http.MethodPost, p, nil, nil)
}

// ReleaseClient gives up every claim clientID holds, so workspaces it was
// watching can close once their own clients are gone.
func (c *Client) ReleaseClient(ctx context.Context, clientID string) error {
	return c.do(ctx, http.MethodDelete, "/clients/"+url.PathEscape(clientID), nil, nil)
}

// Events streams a workspace's events until ctx ends or the stream breaks,
// calling fn with each event's JSON. Streaming attaches clientID to the
// workspace, which keeps it open while the stream lasts.
func (c *Client) Events(ctx context.Context, ws, clientID string, fn func(json.RawMessage)) error {
	return c.EventsWith(ctx, ws, clientID, EventsOptions{}, fn)
}

// EventsOptions are what a stream says about its client.
type EventsOptions struct {
	// TerminalHost offers the client to run the agent's interactive
	// terminals (crush 1.0); crush then sends it terminal calls.
	TerminalHost bool
	// Open runs once crush has attached the client, before any event.
	Open func()
}

// EventsWith is Events with options.
func (c *Client) EventsWith(ctx context.Context, ws, clientID string, o EventsOptions, fn func(json.RawMessage)) error {
	q := url.Values{"client_id": {clientID}}
	if o.TerminalHost {
		q.Set("terminal_host", "1")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.url("/workspaces/"+url.PathEscape(ws)+"/events", q), nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "text/event-stream")
	resp, err := c.stream.Do(req)
	if err != nil {
		return wrapDial(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 2048))
		return fmt.Errorf("crush events: %s: %s", resp.Status, strings.TrimSpace(string(msg)))
	}
	if o.Open != nil {
		o.Open()
	}
	sc := bufio.NewScanner(resp.Body)
	// A message event carries the whole message, attachments included.
	sc.Buffer(make([]byte, 64*1024), 256*1024*1024)
	var data bytes.Buffer
	for sc.Scan() {
		line := sc.Bytes()
		switch {
		case len(line) == 0:
			if data.Len() > 0 {
				fn(json.RawMessage(bytes.Clone(data.Bytes())))
				data.Reset()
			}
		case bytes.HasPrefix(line, []byte("data:")):
			if data.Len() > 0 {
				data.WriteByte('\n')
			}
			data.Write(bytes.TrimPrefix(bytes.TrimPrefix(line, []byte("data:")), []byte(" ")))
		}
	}
	if err := sc.Err(); err != nil && ctx.Err() == nil {
		return err
	}
	return ctx.Err()
}

// Raw sends a request with a JSON body as given and returns crush's
// status and body as they are, for endpoints mash only relays. Only a
// failure to reach crush is an error.
func (c *Client) Raw(ctx context.Context, method, path string, body []byte) (int, []byte, error) {
	var rd io.Reader
	if body != nil {
		rd = bytes.NewReader(body)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.url(path, nil), rd)
	if err != nil {
		return 0, nil, err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return 0, nil, wrapDial(err)
	}
	defer resp.Body.Close()
	b, err := io.ReadAll(io.LimitReader(resp.Body, 16<<20))
	return resp.StatusCode, b, err
}

// SetCurrentSession tells crush which chat a client is in. Prompts then go
// to it only for that chat, and terminal calls for that chat may.
func (c *Client) SetCurrentSession(ctx context.Context, ws, clientID, sid string) error {
	q := url.Values{"client_id": {clientID}}
	return c.do(ctx, http.MethodPost, "/workspaces/"+url.PathEscape(ws)+"/current-session?"+q.Encode(), map[string]string{"session_id": sid}, nil)
}

// TerminalResult answers a terminal call crush sent this client.
type TerminalResult struct {
	CallID   string `json:"call_id"`
	Content  string `json:"content"`
	Metadata string `json:"metadata,omitempty"`
	IsError  bool   `json:"is_error,omitempty"`
}

// AnswerTerminal sends crush the result of a terminal call.
func (c *Client) AnswerTerminal(ctx context.Context, ws, clientID string, r TerminalResult) error {
	q := url.Values{"client_id": {clientID}}
	return c.do(ctx, http.MethodPost, "/workspaces/"+url.PathEscape(ws)+"/terminal/result?"+q.Encode(), r, nil)
}
