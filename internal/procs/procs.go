// Package procs finds the commands a crush server is running and signals
// them. Crush starts every command in its own session and process group
// (setsid), as a direct child of the server, so a command is one process
// group whose leader's parent is crush.
package procs

// Proc is one command crush runs: a process group.
type Proc struct {
	PID       int      `json:"pid"`        // Group leader, and the group's id.
	Argv      []string `json:"argv"`       // The leader's command line.
	Start     int64    `json:"start"`      // When it started, Unix milliseconds.
	Suspended bool     `json:"suspended"`  // Stopped by SIGSTOP.
	Count     int      `json:"count"`      // Processes in the group.
	Cwd       string   `json:"-"`
}

// Action is what can be done to a command.
type Action string

const (
	Suspend Action = "suspend"
	Resume  Action = "resume"
	Stop    Action = "stop"
)
