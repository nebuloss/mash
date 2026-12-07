//go:build linux

package procs

import (
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Sampler measures CPU use between calls: a percentage needs two readings,
// so it keeps the last one. The first call takes two, a moment apart.
type Sampler struct {
	mu   sync.Mutex
	at   time.Time
	host [2]uint64 // Busy and total jiffies of all CPUs.
	proc map[procKey]uint64
}

// A pid with its start time: pids are reused.
type procKey struct {
	pid   int
	start uint64
}

// usageStat is a process's stat line, as far as usage goes.
type usageStat struct {
	stat
	ticks   uint64 // User and system time, clock ticks.
	threads int
	rss     uint64 // Pages.
}

func readUsage(pid int) (usageStat, bool) {
	b, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/stat")
	if err != nil {
		return usageStat{}, false
	}
	i := strings.LastIndexByte(string(b), ')')
	if i < 0 || i+2 >= len(b) {
		return usageStat{}, false
	}
	f := strings.Fields(string(b[i+2:]))
	if len(f) < 22 {
		return usageStat{}, false
	}
	var u usageStat
	u.pid, u.state = pid, f[0][0]
	u.ppid, _ = strconv.Atoi(f[1])
	u.pgrp, _ = strconv.Atoi(f[2])
	u.session, _ = strconv.Atoi(f[3])
	ut, _ := strconv.ParseUint(f[11], 10, 64)
	st, _ := strconv.ParseUint(f[12], 10, 64)
	u.ticks = ut + st
	u.threads, _ = strconv.Atoi(f[17])
	u.start, _ = strconv.ParseUint(f[19], 10, 64)
	u.rss, _ = strconv.ParseUint(f[21], 10, 64)
	return u, true
}

func allUsage() map[int]usageStat {
	ents, _ := os.ReadDir("/proc")
	out := make(map[int]usageStat, len(ents))
	for _, e := range ents {
		pid, err := strconv.Atoi(e.Name())
		if err != nil {
			continue
		}
		if u, ok := readUsage(pid); ok {
			out[pid] = u
		}
	}
	return out
}

// hostTicks returns the busy and total jiffies of all CPUs.
func hostTicks() (busy, total uint64) {
	b, _ := os.ReadFile("/proc/stat")
	line, _, _ := strings.Cut(string(b), "\n")
	f := strings.Fields(line)
	if len(f) < 5 || f[0] != "cpu" {
		return 0, 0
	}
	for i, v := range f[1:] {
		n, _ := strconv.ParseUint(v, 10, 64)
		// Guest time is already counted in user time.
		if i >= 8 {
			break
		}
		total += n
		if i != 3 && i != 4 { // idle, iowait
			busy += n
		}
	}
	return busy, total
}

func memInfo(h *Host) {
	b, _ := os.ReadFile("/proc/meminfo")
	for _, l := range strings.Split(string(b), "\n") {
		k, v, ok := strings.Cut(l, ":")
		if !ok {
			continue
		}
		n, _ := strconv.ParseUint(strings.TrimSuffix(strings.TrimSpace(v), " kB"), 10, 64)
		n *= 1024
		switch k {
		case "MemTotal":
			h.MemTotal = n
		case "MemAvailable":
			h.MemAvail = n
		case "SwapTotal":
			h.SwapTotal = n
		case "SwapFree":
			h.SwapFree = n
		}
	}
}

func hostInfo() Host {
	h := Host{}
	h.Hostname, _ = os.Hostname()
	b, _ := os.ReadFile("/proc/stat")
	for _, l := range strings.Split(string(b), "\n") {
		if strings.HasPrefix(l, "cpu") && len(l) > 3 && l[3] >= '0' && l[3] <= '9' {
			h.CPUs++
		}
	}
	memInfo(&h)
	if b, err := os.ReadFile("/proc/loadavg"); err == nil {
		f := strings.Fields(string(b))
		for i := 0; i < 3 && i < len(f); i++ {
			h.Load[i], _ = strconv.ParseFloat(f[i], 64)
		}
	}
	if b, err := os.ReadFile("/proc/uptime"); err == nil {
		f := strings.Fields(string(b))
		if len(f) > 0 {
			up, _ := strconv.ParseFloat(f[0], 64)
			h.Uptime = int64(up)
		}
	}
	return h
}

func argv(pid int) []string {
	raw, _ := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/cmdline")
	s := strings.TrimRight(string(raw), "\x00")
	if s == "" {
		// A kernel thread or a zombie: its name, as stat has it.
		b, _ := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/comm")
		return []string{"[" + strings.TrimSpace(string(b)) + "]"}
	}
	return strings.Split(s, "\x00")
}

// Snapshot returns the machine, crush (server), mash, and every command
// crush runs, wherever it runs, with the processes of each.
func (s *Sampler) Snapshot(server int) System {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.proc == nil {
		// No earlier reading: take one now, a moment before.
		s.read(allUsage())
		time.Sleep(300 * time.Millisecond)
	}
	all := allUsage()
	now := time.Now()
	dt := now.Sub(s.at).Seconds()
	busy, total := hostTicks()
	host := hostInfo()
	if d := total - s.host[1]; total > s.host[1] && d > 0 {
		host.CPU = 100 * float64(busy-s.host[0]) / float64(d)
	}
	boot := bootTime()
	pageSize := uint64(os.Getpagesize())
	use := func(u usageStat) Usage {
		x := Usage{
			PID: u.pid, PPID: u.ppid, Argv: argv(u.pid), State: string(u.state),
			RSS: u.rss * pageSize, Threads: u.threads,
			Start: boot*1000 + int64(u.start)*1000/clockTicks,
		}
		if prev, ok := s.proc[procKey{u.pid, u.start}]; ok && dt > 0 && u.ticks >= prev {
			x.CPU = 100 * float64(u.ticks-prev) / clockTicks / dt
		}
		return x
	}
	out := System{Host: host, Commands: []Command{}}
	if u, ok := all[server]; ok && server > 0 {
		x := use(u)
		out.Crush = &x
	}
	if u, ok := all[os.Getpid()]; ok {
		x := use(u)
		out.Mash = &x
	}
	for _, u := range all {
		// A command crush started: its child, leading its own session.
		if server <= 0 || u.ppid != server || u.session != u.pid || u.pgrp != u.pid {
			continue
		}
		c := Command{Usage: use(u)}
		c.Cwd, _ = os.Readlink("/proc/" + strconv.Itoa(u.pid) + "/cwd")
		c.Usage.CPU, c.Usage.RSS = 0, 0
		for _, x := range all {
			if x.pgrp != u.pid {
				continue
			}
			p := use(x)
			c.CPU += p.CPU
			c.RSS += p.RSS
			if x.state == 'T' {
				c.Suspended = true
			}
			c.Procs = append(c.Procs, p)
		}
		out.Commands = append(out.Commands, c)
	}
	s.read(all)
	s.at = now
	s.host = [2]uint64{busy, total}
	return out
}

// read keeps a reading for the next call.
func (s *Sampler) read(all map[int]usageStat) {
	s.proc = make(map[procKey]uint64, len(all))
	for _, u := range all {
		s.proc[procKey{u.pid, u.start}] = u.ticks
	}
	s.host[0], s.host[1] = hostTicks()
	s.at = time.Now()
}
