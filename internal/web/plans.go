package web

import (
	"bufio"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// Crush 1.0 saves each finished plan of Plan mode as Markdown in the
// project, in .crush/plans, named by when and what: 2026-09-19-153045-
// fix-login-timeout.md. mash lists them and shows them.

// maxPlan is the largest plan file read.
const maxPlan = 2 << 20

type planInfo struct {
	Name  string `json:"name"`
	Title string `json:"title"`
	At    int64  `json:"at"` // Unix seconds.
	Size  int64  `json:"size"`
}

func plansDir(project string) string {
	return filepath.Join(project, ".crush", "plans")
}

// planTitle is the plan's first top-level heading, as crush names it by.
func planTitle(path string) string {
	f, err := os.Open(path)
	if err != nil {
		return ""
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	fence := false
	for n := 0; sc.Scan() && n < 200; n++ {
		l := strings.TrimSpace(sc.Text())
		if strings.HasPrefix(l, "```") {
			fence = !fence
			continue
		}
		if !fence && strings.HasPrefix(l, "# ") {
			return strings.TrimSpace(l[2:])
		}
	}
	return ""
}

// planTime reads the time from the name, else the file's.
func planTime(name string, mod time.Time) int64 {
	if len(name) >= 17 {
		if t, err := time.ParseInLocation("2006-01-02-150405", name[:17], time.Local); err == nil {
			return t.Unix()
		}
	}
	return mod.Unix()
}

// listPlans lists a project's saved plans, newest first.
func listPlans(project string) []planInfo {
	entries, err := os.ReadDir(plansDir(project))
	if err != nil {
		return []planInfo{}
	}
	out := []planInfo{}
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".md") {
			continue
		}
		st, err := e.Info()
		if err != nil || !st.Mode().IsRegular() {
			continue
		}
		p := filepath.Join(plansDir(project), e.Name())
		title := planTitle(p)
		if title == "" {
			title = strings.TrimSuffix(e.Name(), ".md")
		}
		out = append(out, planInfo{Name: e.Name(), Title: title, At: planTime(e.Name(), st.ModTime()), Size: st.Size()})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].At > out[j].At })
	return out
}

// validPlanName is a plain file name of a plan, nothing that leaves the
// folder.
func validPlanName(name string) bool {
	return name != "" && strings.HasSuffix(name, ".md") && filepath.Base(name) == name && !strings.HasPrefix(name, ".")
}

func (srv *Server) handlePlans(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	writeJSON(w, listPlans(ws.Path))
}

func (srv *Server) handlePlan(w http.ResponseWriter, r *http.Request) {
	ws, ok := srv.workspace(w, r)
	if !ok {
		return
	}
	name := r.PathValue("name")
	if !validPlanName(name) {
		httpError(w, http.StatusBadRequest, "bad plan name")
		return
	}
	p := filepath.Join(plansDir(ws.Path), name)
	st, err := os.Lstat(p)
	if err != nil || !st.Mode().IsRegular() {
		httpError(w, http.StatusNotFound, "no such plan")
		return
	}
	if st.Size() > maxPlan {
		httpError(w, http.StatusRequestEntityTooLarge, "plan too large")
		return
	}
	b, err := os.ReadFile(p)
	if err != nil {
		httpError(w, http.StatusForbidden, "cannot read the plan")
		return
	}
	title := planTitle(p)
	writeJSON(w, map[string]any{"name": name, "title": title, "at": planTime(name, st.ModTime()), "text": string(b)})
}
