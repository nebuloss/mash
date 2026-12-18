import { Diff, type DiffLine } from './diff';
import { Clipboard } from './clipboard';
import { el, parseJSON } from './dom';
import { Fmt } from './format';
import { ICON, iconNode } from './icons';
import type { MashApp } from './app';
import { Store, SUBAGENT_TOOLS } from './store';
import type { Binary, Message, Reasoning, Report, ShellCommand, ToolCall, ToolResult } from './types';

/** Image types shown inline; anything else is a download. */
const INLINE_IMAGE = /^image\/(png|jpeg|gif|webp|avif|bmp)$/;

/**
 * A picture's file named in an agent's text: a path, absolute, from home,
 * or the project's, ending in an image type. Not part of a URL.
 */
const PIC_PATH = /(?<![\w:/.~-])((?:~|\.{1,2})?\/?(?:[\w@%+=,.~-]+\/)*[\w@%+=,.~-]+\.(?:png|jpe?g|gif|webp|avif|bmp))(?![\w/])/gi;

/** The most pictures shown under one text, and the tiles of them. */
const MAX_PICS = 12;
const MAX_TILES = 4;

/** MessageRenderer turns crush messages into the chat's elements. */
export class MessageRenderer {
  /** With a store of its own, it draws the pane beside the main view. */
  constructor(private readonly app: MashApp, private readonly own?: Store) {}

  private get store(): Store {
    return this.own ?? this.app.store;
  }

  /** A short description of what a tool call works on. */
  static toolArg(name: string, input: string): string {
    const a = parseJSON(input) || {};
    const pick = (...ks: string[]): string => {
      for (const k of ks) if (a[k]) return String(a[k]);
      return '';
    };
    switch (name) {
      case 'bash': return pick('command');
      case 'view': case 'write': case 'edit': case 'multiedit': return pick('file_path', 'path');
      case 'grep': return pick('pattern') + (a.path ? '  in ' + String(a.path) : '');
      case 'glob': return pick('pattern');
      case 'ls': return pick('path') || '.';
      case 'fetch': case 'web_fetch': case 'download': case 'agentic_fetch': return pick('url', 'prompt');
      case 'agent': case 'agent_dispatch': return pick('label', 'prompt').split('\n')[0] || '';
      case 'agent_send': case 'agent_status': case 'agent_stop': return pick('label', 'message');
      case 'terminal': return [pick('action'), pick('command', 'description', 'text') || (Array.isArray(a.keys) ? (a.keys as string[]).join(' ') : '')].filter(Boolean).join(' · ');
      case 'todos': return Array.isArray(a.todos) ? a.todos.length + ' items' : '';
      case 'job_output': case 'job_kill': return pick('shell_id', 'id');
      default: {
        const v = Object.values(a).find((x): x is string => typeof x === 'string');
        return v ? v.split('\n')[0] || '' : '';
      }
    }
  }

  /** A tool's output as the user wants it: bash's own output, no cwd tag. */
  static toolOutput(call: ToolCall | null, r: ToolResult): string {
    let out = r.content || '';
    if (call?.name === 'bash') {
      const meta = parseJSON<{ output?: unknown }>(r.metadata);
      if (meta && typeof meta.output === 'string') out = meta.output || out;
      out = out.replace(/\n*<cwd>[^<]*<\/cwd>\s*$/, '');
    }
    return out;
  }

  private partURL(m: Message, i: number): string {
    const cur = this.store.cur!;
    return `/api/ws/${cur.ws}/sessions/${encodeURIComponent(cur.sid)}/messages/${m.id}/parts/${i}`;
  }

  render(m: Message): HTMLElement {
    const wrap = el('div', 'msg ' + m.role);
    wrap.dataset.id = m.id;
    return m.role === 'user' ? this.user(m, wrap) : this.assistant(m, wrap);
  }

  private user(m: Message, wrap: HTMLElement): HTMLElement {
    const parts = m.parts || [];
    const md = this.app.md;
    const atts = el('div', 'attachments');
    parts.forEach((p, i) => {
      if (p.type === 'binary') atts.append(this.attachment(p.data, this.partURL(m, i)));
      if (p.type === 'image_url' && p.data.url) atts.append(this.image(p.data.url));
    });
    if (atts.childElementCount) wrap.append(atts);
    // In a subagent's chat, the "user" is the main agent.
    if (this.store.cur && Store.isChild(this.store.cur.sid)) {
      const text = parts.map((p) => (p.type === 'text' ? p.data.text : '')).filter(Boolean).join('\n').trim();
      const card = el('div', 'task-card');
      const over = el('div', 'overline');
      over.innerHTML = ICON.assignment;
      over.append(document.createTextNode(this.store.ordered()[0]?.id === m.id ? 'Task from the main agent' : 'Message from the main agent'));
      card.append(over, md.node(text));
      wrap.className = 'msg task';
      wrap.append(card);
      return wrap;
    }
    // A subagent's report reaches the main agent as a message of its own.
    const reports = parts.filter((p) => p.type === 'sub_agent_report');
    if (reports.length) {
      wrap.className = 'msg assistant';
      for (const p of reports) if (p.type === 'sub_agent_report') wrap.append(this.report(p.data));
      wrap.append(el('div', 'msg-meta', Fmt.time(m.created_at)));
      return wrap;
    }
    for (const p of parts) {
      if (p.type === 'text' && p.data.text) {
        const b = el('div', 'bubble');
        const node = md.node(p.data.text);
        b.append(node);
        wrap.append(b);
        const pics = this.pictures(node, p.data.text);
        if (pics) wrap.append(pics);
      } else if (p.type === 'shell_command') wrap.append(this.shell(p.data));
    }
    const meta = el('div', 'msg-meta');
    meta.append(document.createTextNode(Fmt.time(m.created_at)));
    if (Store.text(m)) meta.append(Clipboard.button(() => Store.text(m), 'Copy message'));
    wrap.append(meta);
    return wrap;
  }

  /** Thinking, text, tool calls with their results, reports. */
  /**
   * A compaction's summary: folded, as it stands in for older messages
   * rather than saying anything new; the latest one can be undone.
   */
  private summary(m: Message, wrap: HTMLElement): HTMLElement {
    const text = (m.parts || []).map((p) => (p.type === 'text' ? p.data.text : '')).join('');
    const streaming = Store.streaming(m);
    wrap.classList.add('summary-msg');
    const head: Node[] = [iconNode('compress'), el('span', 't-name', streaming ? 'Summarizing the chat…' : 'Chat compacted'), el('span', 't-arg summary-note', 'from here on the agent reads this summary instead of the earlier messages')];
    if (streaming) {
      const st = el('span', 't-state');
      st.append(el('span', 'spinner'));
      head.push(st);
    }
    const body = el('div', 'summary-body');
    if (text) body.append(this.app.md.node(text, 'md', !streaming));
    const cur = this.store.cur;
    const s = cur ? this.store.sessionOf(cur.ws, cur.sid) : undefined;
    if (cur && !streaming && s?.summary_message_id === m.id) {
      const undo = el('button', 'text-btn small', 'Undo this compaction');
      undo.type = 'button';
      undo.disabled = !!s.is_busy;
      undo.onclick = () => void this.app.compactor.undo(cur.ws, cur.sid);
      body.append(undo);
    }
    wrap.append(this.details('summary:' + m.id, 'tool summary-card', head, body));
    return wrap;
  }

  private assistant(m: Message, wrap: HTMLElement): HTMLElement {
    if (m.is_summary_message) return this.summary(m, wrap);
    const parts = m.parts || [];
    const streaming = Store.streaming(m);
    let group: HTMLElement | null = null;
    for (const [i, p] of parts.entries()) {
      if (p.type !== 'tool_call') group = null;
      switch (p.type) {
        case 'reasoning':
          if (p.data.thinking?.trim()) wrap.append(this.thinking(m, p.data));
          break;
        case 'text':
          // Text still being written changes on every event: not worth caching.
          if (p.data.text) {
            const node = this.app.md.node(p.data.text, 'md', !streaming);
            wrap.append(node);
            // Pictures once the text is done: not fetched on every event.
            if (!streaming) {
              const pics = this.pictures(node, p.data.text);
              if (pics) wrap.append(pics);
            }
          }
          break;
        case 'tool_call':
          if (!group) {
            group = el('div', 'tool-group');
            wrap.append(group);
          }
          group.append(SUBAGENT_TOOLS.has(p.data.name) ? this.subagent(m, p.data) : this.tool(p.data));
          break;
        case 'sub_agent_report':
          wrap.append(this.report(p.data));
          break;
        case 'shell_command':
          wrap.append(this.shell(p.data));
          break;
        case 'binary':
          wrap.append(this.attachment(p.data, this.partURL(m, i)));
          break;
        case 'finish':
          // Stopped by the user, with or without a word for it: calm.
          if (p.data.reason === 'canceled' || /^user (canceled|cancelled)/i.test(p.data.message || '')) {
            wrap.append(el('div', 'notice info', 'Stopped.'));
          } else if (p.data.reason === 'error' || p.data.message) {
            const n = el('div', 'notice error');
            n.innerHTML = ICON.alert;
            n.append(el('span', null, [p.data.message, p.data.details].filter(Boolean).join(': ') || 'The run failed.'));
            wrap.append(n);
          }
          break;
        default:
          break;
      }
    }
    // Model and time once per turn: not after the steps that only call tools.
    const fin = parts.find((p) => p.type === 'finish');
    if (!wrap.childElementCount && fin) {
      wrap.hidden = true; // An empty step.
      return wrap;
    }
    if (fin && fin.type === 'finish' && fin.data.reason !== 'tool_use') {
      const meta = el('div', 'msg-meta');
      meta.append(document.createTextNode([m.model_name || m.model, Fmt.time(m.updated_at || m.created_at)].filter(Boolean).join(' · ')));
      // The copy button copies the whole turn's text, not just this step.
      if (this.store.turnText(m)) meta.append(Clipboard.button(() => this.store.turnText(m), 'Copy answer'));
      wrap.append(meta);
    }
    return wrap;
  }

  /** A <details> whose open state survives re-renders. */
  details(key: string, cls: string, summary: Node[], body: Node | null, openByDefault = false): HTMLDetailsElement {
    const d = el('details', cls);
    if (this.store.open.has(key) || (openByDefault && !this.store.shut.has(key))) d.open = true;
    d.ontoggle = () => {
      if (d.open) {
        this.store.open.add(key);
        this.store.shut.delete(key);
      } else {
        this.store.open.delete(key);
        this.store.shut.add(key);
      }
    };
    const s = el('summary');
    s.append(...summary);
    d.append(s);
    if (body) d.append(body);
    return d;
  }

  private thinking(m: Message, r: Reasoning): HTMLElement {
    const secs = r.finished_at && r.started_at ? Math.max(1, Math.round((r.finished_at - r.started_at) / 1000)) : 0;
    const label = r.finished_at ? `Thought${secs ? ` for ${secs}s` : ''}` : 'Thinking…';
    return this.details('think:' + m.id, 'think', [iconNode('chevDown'), document.createTextNode(label)], el('div', 'think-body', r.thinking.trim()));
  }

  /** The diff an edit, multiedit or write call made, from its result. */
  static toolDiff(call: ToolCall, r: ToolResult | undefined): DiffLine[] | null {
    if (!r || r.is_error || !['edit', 'multiedit', 'write'].includes(call.name)) return null;
    const meta = parseJSON<{ old_content?: string; new_content?: string; diff?: string }>(r.metadata);
    if (!meta) return null;
    if (typeof meta.diff === 'string' && meta.diff) return Diff.parseUnified(meta.diff);
    if (typeof meta.old_content === 'string' || typeof meta.new_content === 'string') return Diff.lines(meta.old_content || '', meta.new_content || '');
    return null;
  }

  /** A long output, cut unless the user asked for all of it. */
  private longPre(key: string, text: string): HTMLElement {
    const max = 20000;
    if (text.length <= max || this.store.full.has(key)) return el('pre', null, text);
    const wrap = el('div', 'long-out');
    wrap.append(el('pre', null, text.slice(0, max) + '\n…'));
    const more = el('button', 'text-btn small', `Show all (${Math.round(text.length / 1024)} KB)`);
    more.type = 'button';
    more.onclick = (e) => {
      e.preventDefault();
      this.store.full.add(key);
      wrap.replaceWith(el('pre', null, text));
    };
    wrap.append(more);
    return wrap;
  }

  /**
   * How a tool call was ended by the user rather than failing: crush 1.0
   * says so; older crush only words it.
   */
  static outcome(r: ToolResult | undefined): 'denied' | 'cancelled' | 'interrupted' | null {
    if (!r) return null;
    if (r.outcome) return r.outcome;
    if (!r.is_error) return null;
    const c = (r.content || '').trim();
    if (/^user (canceled|cancelled)/i.test(c)) return 'cancelled';
    if (/^(permission denied|user denied|the user denied)/i.test(c)) return 'denied';
    return null;
  }

  private tool(call: ToolCall): HTMLElement {
    const r = this.store.results.get(call.id);
    const live = r ? undefined : this.store.progress.get(call.id);
    const ended = MessageRenderer.outcome(r);
    const node = this.details('tool:' + call.id, 'tool' + (r ? (ended ? ' stopped' : r.is_error ? ' err' : ' ok') : ''), [], null, live !== undefined);
    node.dataset.call = call.id;
    const sum = node.querySelector('summary')!;
    const arg = el('span', 't-arg', MessageRenderer.toolArg(call.name, call.input));
    arg.title = arg.textContent || '';
    const state = el('span', 't-state');
    if (!r) state.append(el('span', 'spinner'));
    else if (ended) state.append(el('span', 't-ended', ended));
    else state.innerHTML = r.is_error ? ICON.err : ICON.ok;
    const diff = MessageRenderer.toolDiff(call, r);
    const stats = diff && Diff.stats(diff);
    const stat = el('span', 't-stat');
    if (stats) {
      if (stats.add) stat.append(el('span', 'plus', '+' + stats.add));
      if (stats.del) stat.append(el('span', 'minus', '−' + stats.del));
    }
    sum.append(iconNode('chevDown'), el('span', 't-name', call.name), arg, stat, el('span', 't-ctl'), state);
    if (!this.own) this.app.procs.fill(node, call.id);

    const body = el('div', 'tool-body');
    if (diff) {
      body.append(Diff.node(diff));
      node.append(body);
      return node;
    }
    if (live !== undefined) {
      body.append(el('div', 't-label', 'live output'));
      const pre = el('pre', 't-live', live);
      body.append(pre);
      requestAnimationFrame(() => (pre.scrollTop = pre.scrollHeight));
    }
    const input = parseJSON(call.input);
    const longInput = input && (input.content || input.new_string || input.prompt || input.command);
    if (longInput && String(longInput).length > 80) {
      const lab = el('div', 't-label', 'input');
      lab.append(Clipboard.button(() => String(longInput), 'Copy input'));
      body.append(lab, el('pre', null, String(longInput)));
    }
    if (r) {
      if (r.data && r.mime_type?.startsWith('image/')) {
        body.append(this.image(`data:${r.mime_type};base64,${r.data}`, 'Tool result', 'tool-img'));
      }
      const out = MessageRenderer.toolOutput(call, r);
      if (out.trim()) {
        const lab = el('div', 't-label', ended || (r.is_error ? 'error' : 'output'));
        lab.append(Clipboard.button(() => out, 'Copy output'));
        body.append(lab, this.longPre('out:' + call.id, out));
      }
    }
    if (body.childElementCount) node.append(body);
    return node;
  }

  /** A subagent this message started: its task, live state, and a way in. */
  private subagent(m: Message, call: ToolCall): HTMLElement {
    const sid = Store.childId(m, call);
    const input = parseJSON<{ label?: string; model?: string; access?: string; prompt?: string }>(call.input) || {};
    const box = el('div', 'sub');
    box.dataset.child = sid;
    box.tabIndex = 0;
    box.setAttribute('role', 'button');
    box.title = 'Watch this subagent';
    const open = (): void => {
      if (this.store.cur) {
      if (this.own) this.app.side.show(this.store.cur.ws, sid);
      else this.app.select(this.store.cur.ws, sid);
    }
    };
    box.onclick = open;
    box.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    };
    const head = el('div', 'sub-head');
    const av = el('span', 'avatar');
    av.innerHTML = ICON.bot;
    const titles = el('div', 'sub-titles');
    titles.append(
      el('div', 'sub-name', input.label || 'Subagent'),
      el('div', 'sub-model', [input.model || 'same model', input.access === 'write' ? 'can edit files' : 'read only'].join(' · ')),
    );
    head.append(av, titles, el('span', 'sub-chip'));
    head.insertAdjacentHTML('beforeend', ICON.chevRight);
    box.append(head);
    if (input.prompt) box.append(el('div', 'sub-task', input.prompt));
    box.append(el('div', 'sub-act'));
    const bar = el('div', 'linear');
    bar.append(el('div'));
    box.append(bar);
    this.app.subagents.fill(box);
    return box;
  }

  private report(r: Report): HTMLElement {
    // A subagent the user stopped did not fail: say so calmly.
    const stopped = r.failed && /^stopped:|cancel+ed by the user|interrupted/i.test((r.output || '').trim());
    const failed = r.failed && !stopped;
    const d = el('div', 'report' + (failed ? ' failed' : stopped ? ' stopped' : ''));
    const head = el('div', 'r-head');
    head.innerHTML = failed ? ICON.alert : ICON.botSm;
    head.append(document.createTextNode(`${r.label || 'Subagent'} ${failed ? 'failed' : stopped ? 'stopped' : 'reported'}${r.model ? ' · ' + r.model : ''}`));
    d.append(head, this.app.md.node(r.output || ''));
    return d;
  }

  private shell(s: ShellCommand): HTMLElement {
    const d = el('div', 'shell');
    d.append(el('span', 'cmd', '$ ' + (s.command || '')), document.createTextNode('\n' + (s.output || '')));
    if (s.exit_code) d.append(document.createTextNode(`\n[exit ${s.exit_code}]`));
    return d;
  }

  private attachment(b: Binary, url: string): HTMLElement {
    if (INLINE_IMAGE.test(b.mime)) return this.image(url, Fmt.base(b.path));
    const a = el('a', 'assist-chip');
    a.href = url;
    a.innerHTML = ICON.file;
    a.append(el('span', null, `${Fmt.base(b.path) || 'file'} · ${Fmt.size(b.size || 0)}`));
    return a;
  }

  /** A picture that opens in the viewer. */
  private image(src: string, name = '', cls = 'att-img'): HTMLElement {
    const img = el('img', cls) as HTMLImageElement;
    img.loading = 'lazy';
    img.src = src;
    img.alt = name;
    MessageRenderer.viewable(img, src, name);
    return img;
  }

  private static viewable(e: HTMLElement, src: string, name: string): void {
    e.dataset.view = '';
    e.dataset.src = src;
    e.dataset.name = name;
  }

  /** The URL of a picture file on the machine, as an agent named it. */
  private fileURL(path: string): string {
    return `/api/ws/${this.store.cur?.ws}/file?path=${encodeURIComponent(path)}`;
  }

  /**
   * An agent shows a picture by naming its file: written as a markdown
   * image, it shows in place; named in the text, it shows in a grid under
   * it. Paths that are not pictures, or not there, show nothing.
   */
  private pictures(node: HTMLElement, text: string): HTMLElement | null {
    if (!this.store.cur) return null;
    const placed = new Set<string>();
    node.querySelectorAll<HTMLImageElement>('img[data-path]').forEach((img) => {
      const path = img.dataset.path || '';
      placed.add(path);
      img.removeAttribute('data-path');
      img.loading = 'lazy';
      img.src = this.fileURL(path);
      MessageRenderer.viewable(img, img.src, Fmt.base(path));
      img.onerror = () => img.replaceWith(el('code', null, path));
    });
    const paths: string[] = [];
    for (const m of text.matchAll(PIC_PATH)) {
      const path = m[1]!;
      if (placed.has(path) || paths.includes(path)) continue;
      paths.push(path);
      if (paths.length >= MAX_PICS) break;
    }
    if (!paths.length) return null;
    const grid = el('div', 'pics');
    const tiles: HTMLElement[] = [];
    paths.forEach((path, i) => {
      const src = this.fileURL(path);
      if (i >= MAX_TILES) {
        // Past the tiles: still a step in the viewer.
        const more = el('span');
        more.hidden = true;
        MessageRenderer.viewable(more, src, Fmt.base(path));
        grid.append(more);
        return;
      }
      const tile = el('button', 'pic') as HTMLButtonElement;
      tile.type = 'button';
      tile.title = path;
      MessageRenderer.viewable(tile, src, Fmt.base(path));
      const img = el('img') as HTMLImageElement;
      img.loading = 'lazy';
      img.alt = Fmt.base(path);
      img.src = src;
      img.onload = () => grid.classList.add('ready');
      img.onerror = () => {
        tile.remove();
        tiles.splice(tiles.indexOf(tile), 1);
        grid.dataset.count = String(tiles.length);
        if (!tiles.length) grid.remove();
      };
      tile.append(img, el('span', 'pic-name', Fmt.base(path)));
      tiles.push(tile);
      grid.append(tile);
    });
    const extra = paths.length - MAX_TILES;
    if (extra > 0) tiles[tiles.length - 1]!.append(el('span', 'pic-more', `+${extra}`));
    grid.dataset.count = String(tiles.length);
    return grid;
  }
}
