package web

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
)

// Compaction, as crush 1.0 offers it: with instructions for the summary,
// previewed before it is adopted, and undone afterwards.

// maxInstructions bounds what the summary is told to keep in mind.
const maxInstructions = 4000

// handleCompact compacts a chat, or with preview set, writes the summary
// and returns it without adopting it.
func (srv *Server) handleCompact(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	var req struct {
		Instructions string `json:"instructions"`
		Preview      bool   `json:"preview"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&req); err != nil && err != io.EOF {
		httpError(w, http.StatusBadRequest, "bad compaction request")
		return
	}
	in := strings.TrimSpace(req.Instructions)
	if len(in) > maxInstructions {
		httpError(w, http.StatusBadRequest, "instructions too long")
		return
	}
	sid := r.PathValue("sid")
	if req.Preview {
		p, err := srv.crush.SummarizePreview(r.Context(), ws.ID, sid, in)
		if err != nil {
			crushError(w, err)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(p)
		return
	}
	if err := srv.crush.SummarizeWith(r.Context(), ws.ID, sid, in); err != nil {
		crushError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleCompactAccept adopts a preview, the body being it as returned.
func (srv *Server) handleCompactAccept(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	b, err := io.ReadAll(io.LimitReader(r.Body, 8<<20))
	if err != nil || !json.Valid(b) {
		httpError(w, http.StatusBadRequest, "bad preview")
		return
	}
	if err := srv.crush.AcceptSummary(r.Context(), ws.ID, r.PathValue("sid"), b); err != nil {
		crushError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (srv *Server) handleCompactDiscard(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	if err := srv.crush.DiscardSummary(r.Context(), ws.ID, r.PathValue("sid"), r.PathValue("cid")); err != nil {
		crushError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleCompactUndo restores what the latest compaction replaced.
func (srv *Server) handleCompactUndo(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	if err := srv.crush.UndoSummary(r.Context(), ws.ID, r.PathValue("sid")); err != nil {
		crushError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
