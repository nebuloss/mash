import type { Terminal } from '@xterm/xterm';
import { button, el } from './dom';
import { ICON } from './icons';
import { Toaster } from './toast';
import type { MashApp } from './app';

/** A terminal mash runs for the agent, as the server describes it. */
export interface TermInfo {
  id: string;
  ws: string;
  chat: string;
  command: string;
  dir: string;
  description?: string;
  title?: string;
  agent: boolean;
  exited: boolean;
  code: number;
  cols: number;
  rows: number;
  started: number;
}

interface Frame {
  kind: 'screen' | 'out' | 'state';
  data?: string;
  info?: TermInfo;
}

/**
 * What xterm.js answers by itself to a program's queries (where the
 * cursor is, what the terminal is): mash's own emulator already answers
 * those, so they must not be typed in as well.
 */
const REPLY = /^(\x1b\[[?>=]?[\d;]*[cRn]|\x1b\[\d+;\d+R|\x1b\][\d;]+[^\x07\x1b]*(\x07|\x1b\\)|\x1bP[\s\S]*\x1b\\|\x1b\[[IO])$/;

function decode(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/**
 * Terminals shows the agent's interactive terminals of the open chat,
 * docked above the message box: live, read-only while the agent drives,
 * and typed into once the user holds the keyboard.
 */
export class Terminals {
  private readonly list = new Map<string, TermInfo>();
  private readonly dock: HTMLElement;
  /** xterm.js, loaded when a terminal first shows. */
  private static xterm: Promise<typeof import('@xterm/xterm')> | null = null;
  private attaching: string | null = null;
  private view: { id: string; term: Terminal; es: EventSource; root: HTMLElement; body: HTMLElement; queue: Promise<unknown> } | null = null;
  private big = false;
  /** Terminals the user closed the panel of, still running. */
  private readonly hidden = new Set<string>();

  constructor(private readonly app: MashApp) {
    this.dock = el('section', 'term-dock');
    this.dock.hidden = true;
    app.ui.asks.before(this.dock);
    addEventListener('resize', () => this.fit());
  }

  /** Reads the terminals, as after a reconnect. */
  async load(): Promise<void> {
    try {
      const all = await this.app.api.get<TermInfo[]>('/api/terms');
      this.list.clear();
      for (const t of all) this.list.set(t.id, t);
    } catch {
      return;
    }
    this.render();
  }

  /** A terminal changed. */
  update(info: TermInfo): void {
    const before = this.list.get(info.id);
    if (info.exited && info.code === -1 && !info.command) {
      this.list.delete(info.id); // Forgotten.
    } else {
      this.list.set(info.id, info);
    }
    // The agent waits for the user: say so wherever they are.
    const now = this.list.get(info.id);
    if (now && !now.exited && !now.agent && (!before || before.agent)) this.needsUser(now);
    this.render();
  }

  private needsUser(t: TermInfo): void {
    const s = this.app.store.sessionOf(t.ws, t.chat);
    const here = this.app.store.isCur(t.ws, t.chat);
    this.hidden.delete(t.id);
    this.app.attention.ping(here ? 'here' : 'elsewhere', 'A terminal needs you', (t.description || t.command || 'Terminal') + (s ? ' · ' + (s.title || 'chat') : ''));
    if (!here) Toaster.show(`The agent hands you a terminal in “${s?.title || 'a chat'}”`);
  }

  /** The terminal the open chat shows: its running one, else its newest. */
  private current(): TermInfo | null {
    const cur = this.app.store.cur;
    if (!cur) return null;
    let pick: TermInfo | null = null;
    for (const t of this.list.values()) {
      if (t.ws !== cur.ws || t.chat !== cur.sid || this.hidden.has(t.id)) continue;
      if (!pick || (!t.exited && pick.exited) || (t.exited === pick.exited && t.started > pick.started)) pick = t;
    }
    return pick;
  }

  /** Shows the open chat's terminal, if it has one. */
  render(): void {
    const t = this.current();
    if (!t) {
      this.detach();
      this.dock.hidden = true;
      return;
    }
    if (this.view?.id !== t.id) {
      if (this.attaching === t.id) return;
      this.detach();
      void this.attach(t);
      return;
    }
    this.dock.hidden = false;
    this.renderHead(t);
  }

  private async attach(t: TermInfo): Promise<void> {
    this.attaching = t.id;
    Terminals.xterm ??= Promise.all([import('@xterm/xterm'), import('@xterm/xterm/css/xterm.css')]).then(([m]) => m);
    let Terminal: typeof import('@xterm/xterm').Terminal;
    try {
      ({ Terminal } = await Terminals.xterm);
    } catch {
      Terminals.xterm = null;
      this.attaching = null;
      Toaster.show('Could not load the terminal view', true);
      return;
    }
    // The chat may have changed meanwhile.
    if (this.attaching !== t.id) return;
    this.attaching = null;
    if (this.current()?.id !== t.id) {
      this.render();
      return;
    }
    const root = el('div', 'term-panel');
    const head = el('div', 'term-head');
    const body = el('div', 'term-body');
    root.append(head, body);
    this.dock.replaceChildren(root);
    const term = new Terminal({
      cols: t.cols,
      rows: t.rows,
      fontFamily: 'ui-monospace, "JetBrains Mono", "Cascadia Mono", Menlo, Consolas, monospace',
      fontSize: 13,
      cursorBlink: true,
      scrollback: 3000,
      allowProposedApi: false,
      theme: { background: '#16151a', foreground: '#e6e1e9', cursor: '#cfbdfe', selectionBackground: '#4f378a88' },
    });
    term.open(body);
    const es = new EventSource(`/api/terms/${encodeURIComponent(t.id)}/stream`);
    const view = { id: t.id, term, es, root, body, queue: Promise.resolve() as Promise<unknown> };
    this.view = view;
    es.onmessage = (e) => {
      let f: Frame;
      try {
        f = JSON.parse(e.data as string) as Frame;
      } catch {
        return;
      }
      if (f.kind === 'state' && f.info) {
        this.list.set(f.info.id, f.info);
        this.renderHead(f.info);
      } else if (f.kind === 'screen' && f.data) {
        term.reset();
        term.write(decode(f.data));
      } else if (f.kind === 'out' && f.data) {
        term.write(decode(f.data));
      }
    };
    term.onData((d) => {
      const info = this.list.get(t.id);
      if (!info || info.agent || info.exited || REPLY.test(d)) return;
      // In order, one after the other.
      view.queue = view.queue.then(() => this.app.api.post(`/api/terms/${encodeURIComponent(t.id)}/input`, { data: d }).catch((err: Error) => Toaster.show('Not typed: ' + err.message, true)));
    });
    this.dock.hidden = false;
    this.renderHead(this.list.get(t.id) || t);
    requestAnimationFrame(() => this.fit());
  }

  private detach(): void {
    this.attaching = null;
    if (!this.view) return;
    this.view.es.close();
    this.view.term.dispose();
    this.view = null;
    this.dock.replaceChildren();
  }

  /** Sizes the font so the terminal's columns fit the panel. */
  private fit(): void {
    const v = this.view;
    if (!v) return;
    const t = this.list.get(v.id);
    if (!t) return;
    const width = v.body.clientWidth - 16;
    if (width <= 0) return;
    // A monospace cell is about 0.6 of the font size wide. Below 9px it is
    // unreadable: the panel scrolls sideways instead.
    const size = Math.max(9, Math.min(this.big ? 16 : 13.5, Math.floor((width / (t.cols * 0.602)) * 2) / 2));
    if (v.term.options.fontSize !== size) v.term.options.fontSize = size;
    if (v.term.cols !== t.cols || v.term.rows !== t.rows) v.term.resize(t.cols, t.rows);
  }

  private renderHead(t: TermInfo): void {
    const v = this.view;
    if (!v || v.id !== t.id) return;
    const head = v.root.querySelector('.term-head')!;
    v.root.classList.toggle('mine', !t.agent && !t.exited);
    v.root.classList.toggle('exited', t.exited);
    this.dock.classList.toggle('big', this.big);
    v.term.options.disableStdin = t.agent || t.exited;
    v.term.options.cursorBlink = !t.agent && !t.exited;

    const icon = el('span', 'term-icon');
    icon.innerHTML = ICON.terminal;
    const what = el('div', 'term-what');
    what.append(el('span', 'term-cmd', t.command || 'shell'));
    if (t.description) what.append(el('span', 'term-desc', t.description));
    const state = el('span', 'term-state');
    if (t.exited) state.textContent = t.code ? `exited · code ${t.code}` : 'exited';
    else if (t.agent) state.textContent = 'the agent is typing';
    else state.textContent = 'your keyboard';

    const acts = el('div', 'term-acts');
    if (!t.exited) {
      const hand = button('text-btn small' + (t.agent ? '' : ' primary'), t.agent ? 'Take the keyboard' : 'Done: back to the agent');
      hand.title = t.agent ? 'Type into the terminal yourself; the agent waits' : 'Give the keyboard back; the agent goes on';
      hand.onclick = () => void this.keyboard(t, t.agent ? 'user' : 'agent');
      acts.append(hand);
    }
    const grow = button('icon-btn small');
    grow.innerHTML = this.big ? ICON.chevDown : ICON.open;
    grow.title = this.big ? 'Smaller' : 'Bigger';
    grow.onclick = () => {
      this.big = !this.big;
      this.renderHead(t);
      requestAnimationFrame(() => this.fit());
    };
    const close = button('icon-btn small');
    close.innerHTML = t.exited ? ICON.close : ICON.stop;
    close.title = t.exited ? 'Close' : 'End the program';
    close.onclick = () => void this.close(t);
    acts.append(grow, close);
    head.replaceChildren(icon, what, state, acts);
    if (!t.agent && !t.exited && document.activeElement !== v.term.textarea) {
      // Ready to type.
      v.term.focus();
    }
  }

  private async keyboard(t: TermInfo, to: 'agent' | 'user'): Promise<void> {
    try {
      await this.app.api.post(`/api/terms/${encodeURIComponent(t.id)}/keyboard`, { to });
    } catch (e) {
      Toaster.show('Could not hand over the keyboard: ' + (e as Error).message, true);
    }
  }

  private async close(t: TermInfo): Promise<void> {
    if (t.exited) {
      this.hidden.add(t.id);
      this.render();
      void this.app.api.delete(`/api/terms/${encodeURIComponent(t.id)}`).catch(() => {});
      return;
    }
    const yes = await this.app.dialogs.confirm({
      title: 'End the program?',
      text: `“${t.command || 'shell'}” stops, and the agent is told it ended.`,
      ok: 'End it',
      danger: true,
      icon: 'stop',
    });
    if (!yes) return;
    try {
      await this.app.api.delete(`/api/terms/${encodeURIComponent(t.id)}`);
    } catch (e) {
      Toaster.show('Could not end it: ' + (e as Error).message, true);
    }
  }
}
