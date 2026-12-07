package hub

import "encoding/json"

// StripMessage replaces the bytes of a message's binary parts (attached
// files) with their size, so a message event or a message list stays small.
// The browser fetches an attachment's bytes separately, by message id and
// part index, when it shows it. Anything it cannot parse is returned as is.
func StripMessage(raw json.RawMessage) json.RawMessage {
	var m map[string]json.RawMessage
	if err := json.Unmarshal(raw, &m); err != nil {
		return raw
	}
	var parts []map[string]json.RawMessage
	if err := json.Unmarshal(m["parts"], &parts); err != nil {
		return raw
	}
	changed := false
	for _, p := range parts {
		var typ string
		if json.Unmarshal(p["type"], &typ) != nil || typ != "binary" {
			continue
		}
		var bin struct {
			Path     string `json:"Path"`
			MIMEType string `json:"MIMEType"`
			Data     string `json:"Data"`
		}
		if json.Unmarshal(p["data"], &bin) != nil {
			continue
		}
		// Exact for padded base64, which is what Go's encoder writes.
		size := len(bin.Data) / 4 * 3
		if n := len(bin.Data); n > 0 && bin.Data[n-1] == '=' {
			size--
			if n > 1 && bin.Data[n-2] == '=' {
				size--
			}
		}
		d, _ := json.Marshal(map[string]any{"path": bin.Path, "mime": bin.MIMEType, "size": size})
		p["data"] = d
		changed = true
	}
	if !changed {
		return raw
	}
	m["parts"], _ = json.Marshal(parts)
	out, err := json.Marshal(m)
	if err != nil {
		return raw
	}
	return out
}

// StripMessages applies StripMessage to a list.
func StripMessages(ms []json.RawMessage) []json.RawMessage {
	out := make([]json.RawMessage, len(ms))
	for i, m := range ms {
		out[i] = StripMessage(m)
	}
	return out
}

// DropBusy removes is_busy from a session event. Crush computes it only
// when a session is read over REST; its events always say false, which
// would mark a working chat idle at every step of its run.
func DropBusy(raw json.RawMessage) json.RawMessage {
	var m map[string]json.RawMessage
	if err := json.Unmarshal(raw, &m); err != nil {
		return raw
	}
	if _, ok := m["is_busy"]; !ok {
		return raw
	}
	delete(m, "is_busy")
	out, err := json.Marshal(m)
	if err != nil {
		return raw
	}
	return out
}
