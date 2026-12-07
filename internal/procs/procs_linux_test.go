//go:build linux

package procs

import (
	"os"
	"os/exec"
	"syscall"
	"testing"
	"time"
)

func state(t *testing.T, pid int) (Proc, bool) {
	t.Helper()
	for _, p := range List(os.Getpid(), testDir) {
		if p.PID == pid {
			return p, true
		}
	}
	return Proc{}, false
}

var testDir string

func TestListSuspendResumeStop(t *testing.T) {
	testDir = t.TempDir()
	// A command started the way crush starts one: its own session.
	cmd := exec.Command("sh", "-c", "sleep 30 & wait")
	cmd.Dir = testDir
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	done := make(chan struct{})
	go func() { _ = cmd.Wait(); close(done) }()
	pid := cmd.Process.Pid
	time.Sleep(200 * time.Millisecond)

	p, ok := state(t, pid)
	if !ok {
		t.Fatalf("command %d not listed", pid)
	}
	if p.Argv[0] != "sh" || p.Count < 2 || p.Suspended {
		t.Fatalf("unexpected %+v", p)
	}
	if d := time.Since(time.UnixMilli(p.Start)); d < 0 || d > 5*time.Second {
		t.Fatalf("start time off by %v", d)
	}
	if _, ok := func() (Proc, bool) {
		for _, x := range List(os.Getpid(), "/nonexistent") {
			if x.PID == pid {
				return x, true
			}
		}
		return Proc{}, false
	}(); ok {
		t.Fatal("listed outside its project")
	}

	if err := Do(os.Getpid(), testDir, nil, pid, Suspend); err != nil {
		t.Fatal(err)
	}
	time.Sleep(100 * time.Millisecond)
	if p, _ := state(t, pid); !p.Suspended {
		t.Fatal("not suspended")
	}
	if err := Do(os.Getpid(), testDir, nil, pid, Resume); err != nil {
		t.Fatal(err)
	}
	time.Sleep(100 * time.Millisecond)
	if p, _ := state(t, pid); p.Suspended {
		t.Fatal("still suspended")
	}
	if err := Do(os.Getpid(), testDir, nil, pid, Suspend); err != nil {
		t.Fatal(err)
	}
	if err := Do(os.Getpid(), testDir, nil, pid, Stop); err != nil {
		t.Fatal(err)
	}
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("a suspended command did not stop")
	}
	if err := Do(os.Getpid(), testDir, nil, 1, Stop); err != ErrNotFound {
		t.Fatalf("pid 1: got %v, want ErrNotFound", err)
	}
}

func TestUnderAndNested(t *testing.T) {
	t.Parallel()
	for _, c := range []struct {
		path, dir string
		want      bool
	}{
		{"/a/b", "/a", true},
		{"/a", "/a", true},
		{"/ab", "/a", false},
		{"/anything", "/", true},
		{"/", "/", true},
	} {
		if got := under(c.path, c.dir); got != c.want {
			t.Errorf("under(%q, %q) = %v", c.path, c.dir, got)
		}
	}
	if !inAny("/p/sub/x", "/p", []string{"/p/sub"}) {
		t.Error("a nested project's command counted for the outer one")
	}
	if inAny("/p/x", "/p", []string{"/p/sub", "/p"}) {
		t.Error("the project itself, or a sibling, excluded a command")
	}
	if inAny("/q/x", "/p", []string{"/q"}) {
		t.Error("a project outside root excluded a command")
	}
}
