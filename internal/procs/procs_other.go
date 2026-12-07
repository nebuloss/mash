//go:build !linux

package procs

import "errors"

// Supported reports whether this system can list and signal commands.
const Supported = false

var errUnsupported = errors.New("only supported on Linux")

// ErrNotFound means the pid is not a command server runs in root.
var ErrNotFound = errors.New("no such command")

// ServerPID returns the pid of the process listening on a unix socket.
func ServerPID(string) (int, error) { return 0, errUnsupported }

// List returns the commands server runs in root or below it.
func List(int, string, ...string) []Proc { return nil }

// Do suspends, resumes or stops a command.
func Do(int, string, []string, int, Action) error { return errUnsupported }
