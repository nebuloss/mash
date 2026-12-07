package hub

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestStripMessageReplacesBinaryData(t *testing.T) {
	t.Parallel()
	in := json.RawMessage(`{"id":"m1","role":"user","parts":[` +
		`{"type":"text","data":{"text":"hi"}},` +
		`{"type":"binary","data":{"Path":"/x/a.png","MIMEType":"image/png","Data":"aGVsbG8gd29ybGQ="}}]}`)
	out := StripMessage(in)
	if strings.Contains(string(out), "aGVsbG8") {
		t.Fatalf("data not stripped: %s", out)
	}
	var m struct {
		Parts []struct {
			Type string                     `json:"type"`
			Data map[string]json.RawMessage `json:"data"`
		} `json:"parts"`
	}
	if err := json.Unmarshal(out, &m); err != nil {
		t.Fatal(err)
	}
	if got := string(m.Parts[1].Data["size"]); got != "11" {
		t.Errorf("size = %s, want 11", got)
	}
	if got := string(m.Parts[1].Data["mime"]); got != `"image/png"` {
		t.Errorf("mime = %s", got)
	}
	if got := string(m.Parts[0].Data["text"]); got != `"hi"` {
		t.Errorf("text part changed: %s", got)
	}
}

func TestStripMessageLeavesOthersAlone(t *testing.T) {
	t.Parallel()
	in := json.RawMessage(`{"id":"m","parts":[{"type":"text","data":{"text":"x"}}]}`)
	if string(StripMessage(in)) != string(in) {
		t.Error("message without attachments was rewritten")
	}
	bad := json.RawMessage(`not json`)
	if string(StripMessage(bad)) != "not json" {
		t.Error("unparseable input changed")
	}
}

func TestDropBusy(t *testing.T) {
	t.Parallel()
	got := string(DropBusy(json.RawMessage(`{"id":"s1","is_busy":false,"title":"t"}`)))
	if got != `{"id":"s1","title":"t"}` {
		t.Fatalf("got %s", got)
	}
	in := `{"id":"s1"}`
	if got := string(DropBusy(json.RawMessage(in))); got != in {
		t.Fatalf("changed a session without is_busy: %s", got)
	}
}
