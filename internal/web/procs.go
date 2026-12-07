package web

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"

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
	if err := procs.Do(server, ws.Path, srv.nested(ws), pid, req.Action); err != nil {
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
