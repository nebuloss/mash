package web

import (
	"encoding/json"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"github.com/nebuloss/mash/internal/crush"
)

// The "/" menu offers what crush's own command palette does: a few
// built-ins, the user's custom commands (markdown files with $ARGUMENTS),
// skills (attached to the message) and MCP prompts.

// Command is one entry of the "/" menu.
type Command struct {
	Kind        string   `json:"kind"` // builtin, custom, skill or mcp.
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	Description string   `json:"description,omitempty"`
	Args        []CmdArg `json:"args,omitempty"`
	ClientID    string   `json:"client_id,omitempty"` // MCP server of an MCP prompt.
}

// CmdArg is an argument a command asks for.
type CmdArg struct {
	ID          string `json:"id"`
	Title       string `json:"title,omitempty"`
	Description string `json:"description,omitempty"`
	Required    bool   `json:"required,omitempty"`
}

var builtins = []Command{
	{Kind: "builtin", ID: "new", Name: "new", Description: "Start a new chat in this project"},
	{Kind: "builtin", ID: "model", Name: "model", Description: "Switch this chat's model"},
	{Kind: "builtin", ID: "compact", Name: "compact", Description: "Summarize this chat to free context"},
	{Kind: "builtin", ID: "init", Name: "init", Description: "Have the agent write an AGENTS.md for this project"},
}

// customCommand is a markdown command file, as crush loads it.
type customCommand struct {
	ID   string
	Path string
	Args []CmdArg
}

var argPattern = regexp.MustCompile(`\$([A-Z][A-Z0-9_]*)`)

// customCommands loads the command files crush would: the user's (in the
// config directory and ~/.crush) and the project's (in its data directory).
func customCommands(ws crush.Workspace) []customCommand {
	home, _ := os.UserHomeDir()
	cfg := os.Getenv("XDG_CONFIG_HOME")
	if cfg == "" {
		cfg = filepath.Join(home, ".config")
	}
	data := ws.DataDir
	if data == "" {
		data = filepath.Join(ws.Path, ".crush")
	}
	sources := []struct{ dir, prefix string }{
		{filepath.Join(cfg, "crush", "commands"), "user:"},
		{filepath.Join(home, ".crush", "commands"), "user:"},
		{filepath.Join(data, "commands"), "project:"},
	}
	var out []customCommand
	for _, src := range sources {
		_ = filepath.WalkDir(src.dir, func(p string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() || !strings.EqualFold(filepath.Ext(p), ".md") {
				return nil
			}
			b, err := os.ReadFile(p)
			if err != nil {
				return nil
			}
			rel, _ := filepath.Rel(src.dir, p)
			id := src.prefix + strings.ReplaceAll(strings.TrimSuffix(rel, filepath.Ext(rel)), string(filepath.Separator), ":")
			var args []CmdArg
			seen := map[string]bool{}
			for _, m := range argPattern.FindAllStringSubmatch(string(b), -1) {
				if !seen[m[1]] {
					seen[m[1]] = true
					args = append(args, CmdArg{ID: m[1], Title: m[1], Required: true})
				}
			}
			out = append(out, customCommand{ID: id, Path: p, Args: args})
			return nil
		})
	}
	slices.SortFunc(out, func(a, b customCommand) int { return strings.Compare(a.ID, b.ID) })
	return out
}

func (srv *Server) handleCommands(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	cmds := slices.Clone(builtins)
	for _, c := range customCommands(ws) {
		cmds = append(cmds, Command{Kind: "custom", ID: c.ID, Name: c.ID, Args: c.Args})
	}
	if skills, err := srv.crush.Skills(r.Context(), ws.ID); err == nil {
		for _, s := range skills {
			id, _ := s["id"].(string)
			name, _ := s["name"].(string)
			desc, _ := s["description"].(string)
			if id != "" && name != "" {
				cmds = append(cmds, Command{Kind: "skill", ID: id, Name: name, Description: desc})
			}
		}
	}
	if prompts, err := srv.crush.MCPPrompts(r.Context(), ws.ID); err == nil {
		for _, p := range prompts {
			c := Command{Kind: "mcp"}
			c.ID, _ = p["prompt_id"].(string)
			c.ClientID, _ = p["client_id"].(string)
			c.Description, _ = p["description"].(string)
			c.Name = c.ClientID + ":" + c.ID
			if args, ok := p["arguments"].([]any); ok {
				for _, a := range args {
					m, _ := a.(map[string]any)
					var ca CmdArg
					ca.ID, _ = m["id"].(string)
					ca.Title, _ = m["title"].(string)
					ca.Description, _ = m["description"].(string)
					ca.Required, _ = m["required"].(bool)
					c.Args = append(c.Args, ca)
				}
			}
			if c.ID != "" {
				cmds = append(cmds, c)
			}
		}
	}
	writeJSON(w, cmds)
}

// handleRunCommand runs a "/" command in a session.
func (srv *Server) handleRunCommand(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	sid := r.PathValue("sid")
	var req struct {
		Kind     string            `json:"kind"`
		ID       string            `json:"id"`
		ClientID string            `json:"client_id"`
		Args     map[string]string `json:"args"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req); err != nil {
		httpError(w, http.StatusBadRequest, "bad command request")
		return
	}
	ctx := r.Context()
	var prompt string
	switch {
	case req.Kind == "builtin" && req.ID == "compact":
		if err := srv.crush.Summarize(ctx, ws.ID, sid); err != nil {
			crushError(w, err)
			return
		}
		w.WriteHeader(http.StatusAccepted)
		return
	case req.Kind == "builtin" && req.ID == "init":
		p, err := srv.crush.InitPrompt(ctx, ws.ID)
		if err != nil {
			crushError(w, err)
			return
		}
		prompt = p
	case req.Kind == "custom":
		i := slices.IndexFunc(customCommands(ws), func(c customCommand) bool { return c.ID == req.ID })
		if i < 0 {
			httpError(w, http.StatusNotFound, "no such command")
			return
		}
		b, err := os.ReadFile(customCommands(ws)[i].Path)
		if err != nil {
			httpError(w, http.StatusInternalServerError, err.Error())
			return
		}
		prompt = fillArgs(string(b), req.Args)
	case req.Kind == "mcp":
		p, err := srv.crush.MCPPrompt(ctx, ws.ID, req.ClientID, req.ID, req.Args)
		if err != nil {
			crushError(w, err)
			return
		}
		prompt = p
	default:
		httpError(w, http.StatusBadRequest, "unknown command")
		return
	}
	if strings.TrimSpace(prompt) == "" {
		httpError(w, http.StatusBadRequest, "the command produced an empty prompt")
		return
	}
	if err := srv.sendPrompt(ctx, ws.ID, crush.Prompt{SessionID: sid, Prompt: prompt}); err != nil {
		crushError(w, err)
		return
	}
	w.WriteHeader(http.StatusAccepted)
}

// handleShell runs a command without the model, as crush's ! does.
func (srv *Server) handleShell(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	var req struct {
		Command string `json:"command"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&req); err != nil || strings.TrimSpace(req.Command) == "" {
		httpError(w, http.StatusBadRequest, "expected {\"command\": ...}")
		return
	}
	out, code, err := srv.crush.Shell(r.Context(), ws.ID, r.PathValue("sid"), req.Command)
	if err != nil {
		crushError(w, err)
		return
	}
	writeJSON(w, map[string]any{"output": out, "exit_code": code})
}

// Model is a model the user can switch a chat to.
type Model struct {
	ID            string   `json:"id"`
	Name          string   `json:"name"`
	ContextWindow int64    `json:"context_window,omitempty"`
	Efforts       []string `json:"efforts,omitempty"`
	DefaultEffort string   `json:"default_effort,omitempty"`
}

// ProviderModels is a configured provider and its models.
type ProviderModels struct {
	ID     string  `json:"id"`
	Name   string  `json:"name"`
	Models []Model `json:"models"`
}

// handleModels lists the configured providers' models. Only names and
// capabilities leave the server: crush's config and catalog carry keys.
func (srv *Server) handleModels(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	cfg, err := srv.crush.Config(r.Context(), ws.ID)
	if err != nil {
		crushError(w, err)
		return
	}
	catalog, _ := srv.crush.Providers(r.Context(), ws.ID)
	byID := map[string]map[string]any{}
	for _, p := range catalog {
		if id, _ := p["id"].(string); id != "" {
			byID[id] = p
		}
	}
	confProviders, _ := cfg["providers"].(map[string]any)
	ids := make([]string, 0, len(confProviders))
	for id := range confProviders {
		ids = append(ids, id)
	}
	slices.Sort(ids)
	out := []ProviderModels{}
	for _, id := range ids {
		p, _ := confProviders[id].(map[string]any)
		if disabled, _ := p["disable"].(bool); disabled {
			continue
		}
		pm := ProviderModels{ID: id}
		pm.Name, _ = p["name"].(string)
		models, _ := p["models"].([]any)
		if len(models) == 0 {
			if c, ok := byID[id]; ok {
				models, _ = c["models"].([]any)
				if pm.Name == "" {
					pm.Name, _ = c["name"].(string)
				}
			}
		}
		if pm.Name == "" {
			pm.Name = id
		}
		for _, m := range models {
			if mm, ok := m.(map[string]any); ok {
				pm.Models = append(pm.Models, toModel(mm))
			}
		}
		if len(pm.Models) > 0 {
			out = append(out, pm)
		}
	}
	writeJSON(w, out)
}

// toModel reads a model in either of crush's shapes: the config's
// (reasoning.effort_levels) or the catalog's (reasoning_levels).
func toModel(m map[string]any) Model {
	var x Model
	x.ID, _ = m["id"].(string)
	x.Name, _ = m["name"].(string)
	if cw, ok := m["context_window"].(float64); ok {
		x.ContextWindow = int64(cw)
	}
	if rs, ok := m["reasoning"].(map[string]any); ok {
		x.DefaultEffort, _ = rs["default_effort_level"].(string)
		if levels, ok := rs["effort_levels"].([]any); ok {
			for _, l := range levels {
				if lm, ok := l.(map[string]any); ok {
					if v, _ := lm["value"].(string); v != "" {
						x.Efforts = append(x.Efforts, v)
					}
				}
			}
		}
	}
	if levels, ok := m["reasoning_levels"].([]any); ok && len(x.Efforts) == 0 {
		for _, l := range levels {
			if v, _ := l.(string); v != "" {
				x.Efforts = append(x.Efforts, v)
			}
		}
		x.DefaultEffort, _ = m["default_reasoning_effort"].(string)
	}
	if x.Name == "" {
		x.Name = x.ID
	}
	return x
}

// handleSessionModel returns the model a chat runs on.
func (srv *Server) handleSessionModel(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	s, err := srv.crush.AgentSession(r.Context(), ws.ID, r.PathValue("sid"))
	if err != nil {
		crushError(w, err)
		return
	}
	cfg, _ := s["model_cfg"].(map[string]any)
	model, _ := s["model"].(map[string]any)
	out := map[string]any{}
	for _, k := range []string{"provider", "model", "reasoning_effort", "think"} {
		if v, ok := cfg[k]; ok {
			out[k] = v
		}
	}
	if name, _ := model["name"].(string); name != "" {
		out["name"] = name
	}
	if cw, ok := model["context_window"].(float64); ok && cw > 0 {
		out["context_window"] = cw
	}
	writeJSON(w, out)
}

// handleSetSessionModel switches a chat to another model.
func (srv *Server) handleSetSessionModel(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	var req struct {
		Provider string `json:"provider"`
		Model    string `json:"model"`
		Effort   string `json:"reasoning_effort"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&req); err != nil || req.Provider == "" || req.Model == "" {
		httpError(w, http.StatusBadRequest, "expected provider and model")
		return
	}
	sid := r.PathValue("sid")
	sel := map[string]any{"provider": req.Provider, "model": req.Model}
	if req.Effort != "" {
		sel["reasoning_effort"] = req.Effort
	}
	// Keep the chat's thinking setting.
	if cur, err := srv.crush.AgentSession(r.Context(), ws.ID, sid); err == nil {
		if cfg, ok := cur["model_cfg"].(map[string]any); ok {
			if think, ok := cfg["think"]; ok {
				sel["think"] = think
			}
		}
	}
	if err := srv.crush.SetSessionModel(r.Context(), ws.ID, sid, sel); err != nil {
		crushError(w, err)
		return
	}
	srv.handleSessionModel(w, r)
}

// fillArgs puts each argument in place of its $NAME, in one pass: a value
// containing $OTHER stays as written, and $A does not eat into $AB.
func fillArgs(content string, args map[string]string) string {
	return argPattern.ReplaceAllStringFunc(content, func(m string) string {
		if v, ok := args[m[1:]]; ok {
			return v
		}
		return m
	})
}
