//go:build !linux

package crush

// ServerEnv is nil where mash cannot read the crush server's environment:
// terminals then start with mash's own.
func (c *Client) ServerEnv() []string { return nil }
