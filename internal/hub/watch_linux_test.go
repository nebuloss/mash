//go:build linux

package hub

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestWatchFiles(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	target := filepath.Join(dir, "projects.json")
	other := filepath.Join(dir, "unrelated.txt")

	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	hits := make(chan struct{}, 16)
	go watchFiles(ctx, []string{target}, func() { hits <- struct{}{} })
	time.Sleep(100 * time.Millisecond) // Let the watch start.

	expect := func(what string, want bool) {
		t.Helper()
		select {
		case <-hits:
			if !want {
				t.Fatalf("%s: unexpected event", what)
			}
		case <-time.After(500 * time.Millisecond):
			if want {
				t.Fatalf("%s: no event", what)
			}
		}
	}

	if err := os.WriteFile(other, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	expect("another file", false)

	if err := os.WriteFile(target, []byte("{}"), 0o644); err != nil {
		t.Fatal(err)
	}
	expect("create", true)
	for len(hits) > 0 { // A write can report create and close-write.
		<-hits
	}

	tmp := filepath.Join(dir, "projects.json.tmp")
	if err := os.WriteFile(tmp, []byte("{}"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(tmp, target); err != nil {
		t.Fatal(err)
	}
	expect("replace by rename", true)
	for len(hits) > 0 {
		<-hits
	}

	if err := os.Remove(target); err != nil {
		t.Fatal(err)
	}
	expect("remove", true)
}
