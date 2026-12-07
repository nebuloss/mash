//go:build !linux

package procs

// Sampler measures CPU use between calls.
type Sampler struct{}

// Snapshot returns the machine and the commands server runs.
func (*Sampler) Snapshot(int) System { return System{Commands: []Command{}} }
