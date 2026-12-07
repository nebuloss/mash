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
	resp, err := c.http.Do(req)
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
	q := url.Values{"client_id": {clientID}}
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
