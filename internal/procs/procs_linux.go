//go:build linux

package procs

import (
	"errors"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// Supported reports whether this system can list and signal commands.
const Supported = true

// ServerPID returns the pid of the process listening on a unix socket.
func ServerPID(socket string) (int, error) {
	c, err := net.DialTimeout("unix", socket, 2*time.Second)
	if err != nil {
		return 0, err
	}
	defer c.Close()
	raw, err := c.(*net.UnixConn).SyscallConn()
	if err != nil {
		return 0, err
	}
	var cred *syscall.Ucred
	var credErr error
	if err := raw.Control(func(fd uintptr) {
		cred, credErr = syscall.GetsockoptUcred(int(fd), syscall.SOL_SOCKET, syscall.SO_PEERCRED)
	}); err != nil {
		return 0, err
	}
	if credErr != nil {
		return 0, credErr
	}
	return int(cred.Pid), nil
}

type stat struct {
	pid, ppid, pgrp, session int
	state                    byte
	start                    uint64 // Clock ticks after boot.
}

func readStat(pid int) (stat, bool) {
	b, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/stat")
	if err != nil {
		return stat{}, false
	}
	// The command name is in parentheses and may contain anything.
	i := strings.LastIndexByte(string(b), ')')
	if i < 0 || i+2 >= len(b) {
		return stat{}, false
	}
	f := strings.Fields(string(b[i+2:]))
	if len(f) < 20 {
		return stat{}, false
	}
	s := stat{pid: pid, state: f[0][0]}
	s.ppid, _ = strconv.Atoi(f[1])
	s.pgrp, _ = strconv.Atoi(f[2])
	s.session, _ = strconv.Atoi(f[3])
	s.start, _ = strconv.ParseUint(f[19], 10, 64)
	return s, true
}

func bootTime() int64 {
	b, _ := os.ReadFile("/proc/stat")
	for _, l := range strings.Split(string(b), "\n") {
		if v, ok := strings.CutPrefix(l, "btime "); ok {
			n, _ := strconv.ParseInt(strings.TrimSpace(v), 10, 64)
			return n
		}
	}
	return 0
}

// clockTicks is USER_HZ, 100 on every Linux architecture Go supports.
const clockTicks = 100

func allStats() []stat {
	ents, _ := os.ReadDir("/proc")
	out := make([]stat, 0, len(ents))
	for _, e := range ents {
		pid, err := strconv.Atoi(e.Name())
		if err != nil {
			continue
		}
		if s, ok := readStat(pid); ok {
			out = append(out, s)
		}
	}
	return out
}

// under reports whether path is dir or inside it.
func under(path, dir string) bool {
	if dir == "/" {
		return strings.HasPrefix(path, "/")
	}
	return path == dir || strings.HasPrefix(path, dir+"/")
}

// List returns the commands server runs in root or below it, leaving out
// those inside any of skip: the projects nested in root, whose commands
// are theirs.
func List(server int, root string, skip ...string) []Proc {
	root = filepath.Clean(root)
	stats := allStats()
	boot := bootTime()
	var out []Proc
	for _, s := range stats {
		// A command crush started: its child, leading its own session.
		if s.ppid != server || s.session != s.pid || s.pgrp != s.pid {
			continue
		}
		dir := "/proc/" + strconv.Itoa(s.pid)
		cwd, err := os.Readlink(dir + "/cwd")
		if err != nil || !under(cwd, root) || inAny(cwd, root, skip) {
			continue
		}
		raw, _ := os.ReadFile(dir + "/cmdline")
		argv := strings.Split(strings.TrimRight(string(raw), "\x00"), "\x00")
		p := Proc{
			PID:   s.pid,
			Argv:  argv,
			Start: boot*1000 + int64(s.start)*1000/clockTicks,
			Cwd:   cwd,
		}
		for _, x := range stats {
			if x.pgrp == s.pid {
				p.Count++
				if x.state == 'T' {
					p.Suspended = true
				}
			}
		}
		out = append(out, p)
	}
	return out
}

// inAny reports whether path is in one of dirs nested inside root.
func inAny(path, root string, dirs []string) bool {
	for _, d := range dirs {
		d = filepath.Clean(d)
		if d != root && under(d, root) && under(path, d) {
			return true
		}
	}
	return false
}

// ErrNotFound means the pid is not a command server runs in root.
var ErrNotFound = errors.New("no such command")

// Do suspends, resumes or stops the command led by pid, after checking it
// is one server runs in root: a pid is only trusted when listed.
func Do(server int, root string, skip []string, pid int, a Action) error {
	var p *Proc
	for _, x := range List(server, root, skip...) {
		if x.PID == pid {
			p = &x
			break
		}
	}
	if p == nil {
		return ErrNotFound
	}
	switch a {
	case Suspend:
		return syscall.Kill(-pid, syscall.SIGSTOP)
	case Resume:
		return syscall.Kill(-pid, syscall.SIGCONT)
	case Stop:
		err := syscall.Kill(-pid, syscall.SIGTERM)
		// A suspended process only acts on SIGTERM once running again.
		_ = syscall.Kill(-pid, syscall.SIGCONT)
		start := p.Start
		go func() {
			time.Sleep(3 * time.Second)
			for _, x := range List(server, root, skip...) {
				if x.PID == pid && x.Start == start {
					_ = syscall.Kill(-pid, syscall.SIGKILL)
				}
			}
		}()
		return err
	}
	return errors.New("unknown action")
}
