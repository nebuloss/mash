package term

import (
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	uv "github.com/charmbracelet/ultraviolet"
)

// The keys the agent may name, as crush's terminal tool takes them.
var namedKeys = map[string]uv.Key{
	"enter": {Code: uv.KeyEnter}, "return": {Code: uv.KeyEnter},
	"tab": {Code: uv.KeyTab},
	"esc": {Code: uv.KeyEscape}, "escape": {Code: uv.KeyEscape},
	"backspace": {Code: uv.KeyBackspace}, "delete": {Code: uv.KeyDelete}, "insert": {Code: uv.KeyInsert},
	"up": {Code: uv.KeyUp}, "down": {Code: uv.KeyDown}, "left": {Code: uv.KeyLeft}, "right": {Code: uv.KeyRight},
	"home": {Code: uv.KeyHome}, "end": {Code: uv.KeyEnd},
	"pageup": {Code: uv.KeyPgUp}, "pgup": {Code: uv.KeyPgUp}, "pagedown": {Code: uv.KeyPgDown}, "pgdown": {Code: uv.KeyPgDown},
	"space": {Code: ' ', Text: " "},
	"f1":    {Code: uv.KeyF1}, "f2": {Code: uv.KeyF2}, "f3": {Code: uv.KeyF3}, "f4": {Code: uv.KeyF4},
	"f5": {Code: uv.KeyF5}, "f6": {Code: uv.KeyF6}, "f7": {Code: uv.KeyF7}, "f8": {Code: uv.KeyF8},
	"f9": {Code: uv.KeyF9}, "f10": {Code: uv.KeyF10}, "f11": {Code: uv.KeyF11}, "f12": {Code: uv.KeyF12},
}

// ParseKey reads a key name such as "enter", "ctrl+c" or "shift+tab".
func ParseKey(name string) (uv.KeyPressEvent, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return uv.KeyPressEvent{}, errors.New("empty key")
	}
	parts := strings.Split(name, "+")
	var mod uv.KeyMod
	for _, part := range parts[:len(parts)-1] {
		switch strings.ToLower(part) {
		case "ctrl", "control":
			mod |= uv.ModCtrl
		case "alt", "option":
			mod |= uv.ModAlt
		case "shift":
			mod |= uv.ModShift
		case "meta", "super", "win", "windows", "cmd", "command":
			mod |= uv.ModMeta
		case "hyper":
			mod |= uv.ModHyper
		default:
			return uv.KeyPressEvent{}, fmt.Errorf("unknown modifier %q in key %q", part, name)
		}
	}
	key := parts[len(parts)-1]
	if k, ok := namedKeys[strings.ToLower(key)]; ok {
		k.Mod |= mod
		if mod&uv.ModCtrl != 0 {
			k.Text = ""
		}
		return uv.KeyPressEvent(k), nil
	}
	if len(parts) == 1 {
		switch strings.ToLower(key) {
		case "ctrl", "control", "alt", "option", "shift", "meta", "super", "win", "windows", "cmd", "command", "hyper":
			return uv.KeyPressEvent{}, fmt.Errorf("%q is a modifier, not a key", name)
		}
	}
	if utf8.RuneCountInString(key) == 1 {
		r, _ := utf8.DecodeRuneInString(key)
		k := uv.Key{Code: r, Text: key, Mod: mod}
		if mod&uv.ModCtrl != 0 {
			k.Text = ""
		}
		return uv.KeyPressEvent(k), nil
	}
	return uv.KeyPressEvent{}, fmt.Errorf("unknown key %q", name)
}

// mouseEvent turns the agent's 1-based mouse event into the emulator's.
func mouseEvent(in mouse) (uv.MouseEvent, error) {
	var b uv.MouseButton
	switch strings.ToLower(in.Button) {
	case "":
		b = uv.MouseNone
	case "left":
		b = uv.MouseLeft
	case "middle":
		b = uv.MouseMiddle
	case "right":
		b = uv.MouseRight
	case "wheelup", "wheel-up", "scrollup":
		b = uv.MouseWheelUp
	case "wheeldown", "wheel-down", "scrolldown":
		b = uv.MouseWheelDown
	case "wheelleft":
		b = uv.MouseWheelLeft
	case "wheelright":
		b = uv.MouseWheelRight
	default:
		return nil, fmt.Errorf("unknown mouse button %q", in.Button)
	}
	m := uv.Mouse{X: max(in.X-1, 0), Y: max(in.Y-1, 0), Button: b}
	switch strings.ToLower(in.Action) {
	case "click":
		if b == uv.MouseNone {
			return nil, errors.New("mouse button is required for a click")
		}
		return uv.MouseClickEvent(m), nil
	case "release":
		if b == uv.MouseNone {
			return nil, errors.New("mouse button is required for a release")
		}
		return uv.MouseReleaseEvent(m), nil
	case "wheel":
		if b != uv.MouseWheelUp && b != uv.MouseWheelDown && b != uv.MouseWheelLeft && b != uv.MouseWheelRight {
			return nil, fmt.Errorf("wheel needs a wheel button (wheelup or wheeldown), got %q", in.Button)
		}
		return uv.MouseWheelEvent(m), nil
	case "motion":
		return uv.MouseMotionEvent(m), nil
	case "":
		return nil, errors.New("mouse action is required (click, release, wheel, or motion)")
	default:
		return nil, fmt.Errorf("unknown mouse action %q", in.Action)
	}
}
