//go:build !linux

package hub

import "context"

// watchFiles has no file watching outside Linux; the hub's periodic poll
// notices changes instead.
func watchFiles(ctx context.Context, files []string, changed func()) { <-ctx.Done() }
