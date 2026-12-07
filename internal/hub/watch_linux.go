//go:build linux

package hub

import (
	"context"
	"encoding/binary"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"syscall"
	"time"
)

// watchFiles calls changed whenever one of files is created, replaced,
// written or removed, until ctx ends. It watches the files' directories,
// since a socket is created and deleted and crush replaces projects.json
// by renaming a new file over it. A directory that does not exist yet is
// looked for again every half minute.
func watchFiles(ctx context.Context, files []string, changed func()) {
	for ctx.Err() == nil {
		err := watchOnce(ctx, files, changed)
		if ctx.Err() != nil {
			return
		}
		slog.Debug("File watch stopped; retrying", "error", err)
		select {
		case <-ctx.Done():
			return
		case <-time.After(30 * time.Second):
		}
	}
}

func watchOnce(ctx context.Context, files []string, changed func()) error {
	fd, err := syscall.InotifyInit1(syscall.IN_CLOEXEC | syscall.IN_NONBLOCK)
	if err != nil {
		return err
	}
	// A non-blocking descriptor in an os.File goes through Go's poller, so
	// closing it unblocks the read below.
	f := os.NewFile(uintptr(fd), "inotify")
	defer f.Close()
	// Closes the file when ctx ends; gone when this attempt ends too, so
	// retries do not pile up goroutines.
	stop := context.AfterFunc(ctx, func() { f.Close() })
	defer stop()

	names := map[int32]map[string]bool{} // watch descriptor -> base names of interest
	const mask = syscall.IN_CREATE | syscall.IN_DELETE | syscall.IN_MOVED_TO | syscall.IN_MOVED_FROM | syscall.IN_CLOSE_WRITE
	watched := 0
	for _, p := range files {
		wd, err := syscall.InotifyAddWatch(fd, filepath.Dir(p), mask)
		if err != nil {
			continue
		}
		if names[int32(wd)] == nil {
			names[int32(wd)] = map[string]bool{}
		}
		names[int32(wd)][filepath.Base(p)] = true
		watched++
	}
	if watched == 0 {
		return errors.New("none of the directories to watch exist yet")
	}

	buf := make([]byte, 64*1024)
	for {
		n, err := f.Read(buf)
		if err != nil {
			return err
		}
		hit := false
		for off := 0; off+syscall.SizeofInotifyEvent <= n; {
			wd := int32(binary.NativeEndian.Uint32(buf[off:]))
			ln := int(binary.NativeEndian.Uint32(buf[off+12:]))
			name := ""
			if ln > 0 && off+syscall.SizeofInotifyEvent+ln <= n {
				raw := buf[off+syscall.SizeofInotifyEvent : off+syscall.SizeofInotifyEvent+ln]
				for i, c := range raw {
					if c == 0 {
						raw = raw[:i]
						break
					}
				}
				name = string(raw)
			}
			if names[wd][name] {
				hit = true
			}
			off += syscall.SizeofInotifyEvent + ln
		}
		if hit {
			changed()
		}
	}
}
