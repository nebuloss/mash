package procs

// Host is the machine's load, as /proc tells it.
type Host struct {
	Hostname  string     `json:"hostname"`
	CPUs      int        `json:"cpus"`
	CPU       float64    `json:"cpu"` // Percent of all CPUs, since the last sample.
	MemTotal  uint64     `json:"mem_total"`
	MemAvail  uint64     `json:"mem_avail"`
	SwapTotal uint64     `json:"swap_total"`
	SwapFree  uint64     `json:"swap_free"`
	Load      [3]float64 `json:"load"`
	Uptime    int64      `json:"uptime"` // Seconds.
}

// Usage is what one process or group takes.
type Usage struct {
	PID     int      `json:"pid"`
	PPID    int      `json:"ppid,omitempty"`
	Argv    []string `json:"argv"`
	State   string   `json:"state,omitempty"`
	CPU     float64  `json:"cpu"` // Percent of one CPU.
	RSS     uint64   `json:"rss"` // Bytes.
	Threads int      `json:"threads,omitempty"`
	Start   int64    `json:"start"` // Unix milliseconds.
}

// Command is a command crush runs, with what its processes take.
type Command struct {
	Usage
	Cwd       string  `json:"cwd"`
	Suspended bool    `json:"suspended"`
	Procs     []Usage `json:"procs"`
}

// System is the machine, crush, mash, and the commands crush runs.
type System struct {
	Host     Host      `json:"host"`
	Crush    *Usage    `json:"crush,omitempty"`
	Mash     *Usage    `json:"mash,omitempty"`
	Commands []Command `json:"commands"`
}
