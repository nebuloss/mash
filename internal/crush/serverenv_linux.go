package crush

import (
	"fmt"
	"net"
	"os"
	"strings"
	"syscall"
	"time"
)

// ServerEnv is the environment of the crush server, read through its
// socket's peer: terminals mash runs for the agent get what crush's own
// would, the user's PATH and all, rather than mash's service environment.
// It is nil when it cannot be read.
func (c *Client) ServerEnv() []string {
	conn, err := net.DialTimeout("unix", c.socket, 2*time.Second)
	if err != nil {
		return nil
	}
	defer conn.Close()
	uc, ok := conn.(*net.UnixConn)
	if !ok {
		return nil
	}
	raw, err := uc.SyscallConn()
	if err != nil {
		return nil
	}
	var cred *syscall.Ucred
	var cerr error
	if err := raw.Control(func(fd uintptr) {
		cred, cerr = syscall.GetsockoptUcred(int(fd), syscall.SOL_SOCKET, syscall.SO_PEERCRED)
	}); err != nil || cerr != nil || cred == nil || int(cred.Uid) != os.Getuid() {
		return nil
	}
	b, err := os.ReadFile(fmt.Sprintf("/proc/%d/environ", cred.Pid))
	if err != nil {
		return nil
	}
	var env []string
	for _, kv := range strings.Split(string(b), "\x00") {
		if strings.Contains(kv, "=") {
			env = append(env, kv)
		}
	}
	return env
}
