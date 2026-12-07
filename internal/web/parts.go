package web

import (
	"container/list"
	"context"
	"encoding/base64"
	"encoding/json"
	"strconv"
	"sync"

	"github.com/nebuloss/mash/internal/crush"
)

// Crush can only hand over a whole chat, attachments included, so showing
// one photo would read them all. partCache keeps the attachments of chats
// read recently: one read fills every attachment of the chat, and requests
// arriving meanwhile wait for it instead of reading the chat again. A sent
// message never changes, so entries need no invalidation; they leave when
// the cache is full, least recently used first.

type part struct {
	path, mime string
	data       []byte
}

type partCache struct {
	max int // bytes

	mu      sync.Mutex
	size    int
	order   *list.List               // of string keys, most recent first
	entries map[string]*list.Element // key -> element whose Value is *partEntry
	loading map[string]*partLoad     // ws/sid -> a read in progress
}

type partEntry struct {
	key  string
	part part
}

type partLoad struct {
	done chan struct{}
	err  error
}

func newPartCache(max int) *partCache {
	return &partCache{max: max, order: list.New(), entries: map[string]*list.Element{}, loading: map[string]*partLoad{}}
}

func partKey(ws, sid, mid string, i int) string {
	return ws + "/" + sid + "/" + mid + "/" + strconv.Itoa(i)
}

// get returns an attachment, reading the chat from crush if needed. found
// is false when the chat has no such attachment.
func (c *partCache) get(ctx context.Context, cl *crush.Client, ws, sid, mid string, i int) (p part, found bool, err error) {
	key := partKey(ws, sid, mid, i)
	if p, ok := c.lookup(key); ok {
		return p, true, nil
	}
	chat := ws + "/" + sid
	c.mu.Lock()
	ld, running := c.loading[chat]
	if !running {
		ld = &partLoad{done: make(chan struct{})}
		c.loading[chat] = ld
	}
	c.mu.Unlock()
	if running {
		select {
		case <-ld.done:
		case <-ctx.Done():
			return part{}, false, ctx.Err()
		}
		if ld.err != nil {
			return part{}, false, ld.err
		}
		p, ok := c.lookup(key)
		return p, ok, nil
	}
	// The read is shared: it must not end because this request did.
	ms, err := cl.Messages(context.WithoutCancel(ctx), ws, sid)
	found = false
	if err == nil {
		for _, raw := range ms {
			c.fill(ws, sid, raw, key, &p, &found)
		}
	}
	c.mu.Lock()
	delete(c.loading, chat)
	c.mu.Unlock()
	ld.err = err
	close(ld.done)
	return p, found, err
}

// fill caches the attachments of one message, and fills *want if it is
// the one asked for. The asked-for one is returned even if the cache is
// too small to hold it.
func (c *partCache) fill(ws, sid string, raw json.RawMessage, wantKey string, want *part, found *bool) {
	var m struct {
		ID    string `json:"id"`
		Parts []struct {
			Type string `json:"type"`
			Data struct {
				Path     string `json:"Path"`
				MIMEType string `json:"MIMEType"`
				Data     string `json:"Data"`
			} `json:"data"`
		} `json:"parts"`
	}
	if json.Unmarshal(raw, &m) != nil {
		return
	}
	for i, x := range m.Parts {
		if x.Type != "binary" {
			continue
		}
		b, err := base64.StdEncoding.DecodeString(x.Data.Data)
		if err != nil {
			continue
		}
		p := part{path: x.Data.Path, mime: x.Data.MIMEType, data: b}
		key := partKey(ws, sid, m.ID, i)
		if key == wantKey {
			*want, *found = p, true
		}
		c.put(key, p)
	}
}

func (c *partCache) lookup(key string) (part, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	e, ok := c.entries[key]
	if !ok {
		return part{}, false
	}
	c.order.MoveToFront(e)
	return e.Value.(*partEntry).part, true
}

func (c *partCache) put(key string, p part) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if _, ok := c.entries[key]; ok || len(p.data) > c.max {
		return
	}
	c.entries[key] = c.order.PushFront(&partEntry{key: key, part: p})
	c.size += len(p.data)
	for c.size > c.max {
		last := c.order.Back()
		e := last.Value.(*partEntry)
		c.order.Remove(last)
		delete(c.entries, e.key)
		c.size -= len(e.part.data)
	}
}
