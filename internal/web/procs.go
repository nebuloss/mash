package web

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"sort"
	"strconv"
	"strings"

	"github.com/nebuloss/mash/internal/crush"
	"github.com/nebuloss/mash/internal/procs"
)

// The commands crush runs in a project, so the page can suspend, resume or
// stop one. Crush's API has nothing for this; mash runs as the same user
// on the same machine and signals the command's process group itself.

func (srv *Server) handleProcs(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	list := []procs.Proc{}
	if pid, err := procs.ServerPID(srv.crush.Socket()); err == nil {
		if l := procs.List(pid, ws.Path, srv.nested(ws)...); l != nil {
			list = l
		}
	}
	writeJSON(w, list)
}

func (srv *Server) handleProcAction(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	srv.procAction(w, r, ws.Path, srv.nested(ws))
}

// handleAnyProcAction acts on any command crush runs, wherever it runs:
// the system view shows them all.
func (srv *Server) handleAnyProcAction(w http.ResponseWriter, r *http.Request) {
	srv.procAction(w, r, "/", nil)
}

func (srv *Server) procAction(w http.ResponseWriter, r *http.Request, root string, skip []string) {
	pid, err := strconv.Atoi(r.PathValue("pid"))
	if err != nil || pid <= 1 {
		httpError(w, http.StatusBadRequest, "bad pid")
		return
	}
	var req struct {
		Action procs.Action `json:"action"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1024)).Decode(&req); err != nil {
		httpError(w, http.StatusBadRequest, "expected {\"action\": \"suspend\"|\"resume\"|\"stop\"}")
		return
	}
	switch req.Action {
	case procs.Suspend, procs.Resume, procs.Stop:
	default:
		httpError(w, http.StatusBadRequest, "unknown action")
		return
	}
	server, err := procs.ServerPID(srv.crush.Socket())
	if err != nil {
		httpError(w, http.StatusBadGateway, "crush is not running")
		return
	}
	if err := procs.Do(server, root, skip, pid, req.Action); err != nil {
		if errors.Is(err, procs.ErrNotFound) {
			httpError(w, http.StatusNotFound, "that command has already ended")
			return
		}
		httpError(w, http.StatusInternalServerError, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// nested lists the other open projects inside ws's folder: the commands
// run there belong to them.
func (srv *Server) nested(ws crush.Workspace) []string {
	var out []string
	for _, x := range srv.hub.Workspaces() {
		if x.ID != ws.ID && x.Path != ws.Path {
			out = append(out, x.Path)
		}
	}
	return out
}

// systemCommand is a command with the project it runs in, if any.
type systemCommand struct {
	procs.Command
	WS string `json:"ws,omitempty"`
}

// handleSystem shows the machine's load, crush's and mash's, and every
// command crush runs with what it takes, so the page can manage them.
func (srv *Server) handleSystem(w http.ResponseWriter, _ *http.Request) {
	server, _ := procs.ServerPID(srv.crush.Socket())
	sys := srv.sampler.Snapshot(server)
	wss := srv.hub.Workspaces()
	cmds := make([]systemCommand, 0, len(sys.Commands))
	for _, c := range sys.Commands {
		x := systemCommand{Command: c}
		// The deepest project holding it: nested projects own theirs.
		best := -1
		for _, ws := range wss {
			if (c.Cwd == ws.Path || strings.HasPrefix(c.Cwd, strings.TrimSuffix(ws.Path, "/")+"/")) && len(ws.Path) > best {
				best, x.WS = len(ws.Path), ws.ID
			}
		}
		cmds = append(cmds, x)
	}
	sort.Slice(cmds, func(i, j int) bool { return cmds[i].Start > cmds[j].Start })
	writeJSON(w, struct {
		procs.System
		Commands  []systemCommand `json:"commands"`
		Supported bool            `json:"supported"`
	}{sys, cmds, procs.Supported})
}
