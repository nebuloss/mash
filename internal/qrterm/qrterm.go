// Package qrterm draws QR codes with Unicode half blocks, two modules per
// character row, so a code fits in about half the lines.
package qrterm

import (
	"strings"

	"rsc.io/qr"
)

const quiet = 2 // Modules of light border; scanners need some.

// Render returns text as a QR code. Light modules are drawn as blocks, so it
// scans on the light-on-dark terminals crush uses.
func Render(text string) (string, error) {
	c, err := qr.Encode(text, qr.L)
	if err != nil {
		return "", err
	}
	light := func(x, y int) bool {
		x, y = x-quiet, y-quiet
		if x < 0 || y < 0 || x >= c.Size || y >= c.Size {
			return true
		}
		return !c.Black(x, y)
	}
	n := c.Size + 2*quiet
	var b strings.Builder
	for y := 0; y < n; y += 2 {
		for x := 0; x < n; x++ {
			top, bottom := light(x, y), y+1 >= n || light(x, y+1)
			switch {
			case top && bottom:
				b.WriteRune('█')
			case top:
				b.WriteRune('▀')
			case bottom:
				b.WriteRune('▄')
			default:
				b.WriteRune(' ')
			}
		}
		b.WriteByte('\n')
	}
	return b.String(), nil
}
