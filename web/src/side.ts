import { button, el } from './dom';
import type { MashApp } from './app';
import { Fmt } from './format';
import { ICON } from './icons';
import { MessageRenderer } from './messages';
import { ProjectView } from './project';
import { Store } from './store';
import type { Message, Session } from './types';

/** What a pane shows: a chat, a project's page, or the overview. */
export interface View {
  ws: string;
  sid: string;
}

/**
 * SidePane shows a second view beside the main one, on wide screens: a
 * chat, live, or a project's page or the overview. Only the main view has
 * the composer and the controls; clicking into the pane, or Alt+\, makes
 * its view the main one and puts the other here, each staying on its side.
 */
export class SidePane {
  private view: View | null = null;
  private readonly store = new Store();
  private readonly renderer: MessageRenderer;
  private readonly root: HTMLElement;
  private readonly head: HTMLElement;
  private readonly body: HTMLElement;
  private readonly foot: HTMLElement;
  private dirty = 0;
  /** Bumped by each view shown, so a slow read is not shown over a newer one. */
  private seq = 0;

  constructor(private readonly app: MashApp) {
    this.renderer = new MessageRenderer(app, this.store);
    this.root = app.ui.side;
    this.head = el('div', 'side-head');
    this.body = el('div', 'side-body');
    this.foot = el('button', 'side-foot') as HTMLButtonElement;
    (this.foot as HTMLButtonElement).type = 'button';
    this.foot.onclick = () => this.focus();
    this.root.append(this.head, this.body, this.foot);
    // A click on what is not a link or a button there makes it the main view.
    this.body.addEventListener('click', (e) => {
      const t = e.target as Element;
      if (this.isChat() && !t.closest('a, button, summary, details, pre, code, img, .sub, input')) this.focus();
    });
    this.resizer();
    addEventListener('resize', () => {
      if (!SidePane.fits() && this.view) this.close();
    });
  }

  /** The window is wide enough for two views. */
  static fits(): boolean {
    return matchMedia('(min-width: 1000px)').matches;
  }

  current(): View | null {
    return this.view;
  }

  isOpen(): boolean {
    return !!this.view;
  }

  shows(ws: string, sid: string): boolean {
    return !!this.view && this.view.ws === ws && this.view.sid === sid;
  }

  private isChat(): boolean {
    return !!this.view && !ProjectView.is(this.view.sid) && !ProjectView.isHome(this.view.sid);
  }

  /** Shows a view in the pane, opening it. */
  show(ws: string, sid: string): void {
    if (!SidePane.fits()) {
      // No room: a new tab instead.
      this.app.tabs.openBehind(ws, sid);
      return;
    }
    const cur = this.app.store.cur;
    if (cur && cur.ws === ws && cur.sid === sid) return;
    this.view = { ws, sid };
    this.app.tabs.openBehind(ws, sid);
    this.seq++;
    this.store.cur = { ws, sid };
    this.store.msgs.clear();
    this.store.results.clear();
    this.root.hidden = false;
    this.app.ui.splitter.hidden = false;
    this.app.ui.app.classList.add('split');
    this.render();
    if (this.isChat()) void this.load(this.seq);
  }

  close(): void {
    if (!this.view) return;
    this.view = null;
    this.seq++;
    this.root.hidden = true;
    this.app.ui.splitter.hidden = true;
    this.body.replaceChildren();
    this.app.ui.app.classList.remove('split', 'side-left');
    this.app.tabs.render();
  }

  /** Puts the pane on the left or the right of the main view. */
  setLeft(left: boolean): void {
    this.app.ui.app.classList.toggle('side-left', left);
  }

  /** Makes the pane's view the main one, and the main one the pane's. */
  focus(): void {
    const v = this.view;
    if (!v) return;
    const main = this.app.store.cur;
    // The main view moves here, on the other side.
    this.app.ui.app.classList.toggle('side-left');
    this.swapping = true;
    try {
      this.view = null;
      this.app.select(v.ws, v.sid, false);
      if (main && !(main.ws === v.ws && main.sid === v.sid)) this.show(main.ws, main.sid);
      else this.close();
    } finally {
      this.swapping = false;
    }
    this.app.tabs.render();
  }

  /** The two views are trading places: the split is not closing. */
  swapping = false;

  /**
   * The main view is about to show the pane's view: the pane shows the
   * next of its own tabs instead, or closes, so one view is never on both
   * sides and no other tab moves.
   */
  taking(ws: string, sid: string): void {
    if (!this.shows(ws, sid)) return;
    const next = this.app.tabs.paneNext();
    if (next) this.show(next.ws, next.sid);
    else this.close();
  }

  private async load(seq: number): Promise<void> {
    const v = this.view;
    if (!v) return;
    try {
      const list = await this.app.api.get<Message[]>(`/api/ws/${v.ws}/sessions/${encodeURIComponent(v.sid)}/messages`);
      if (seq !== this.seq) return;
      this.store.setMessages(list);
      this.renderMessages(true);
    } catch (e) {
      if (seq === this.seq) this.body.replaceChildren(el('p', 'project-none', 'Could not read this chat: ' + (e as Error).message));
    }
  }

  /** A message event: the pane follows its chat live. */
  onMessage(ws: string, op: string, m: Message): void {
    if (!this.view || this.view.ws !== ws || this.view.sid !== m.session_id) return;
    if (op === 'deleted') this.store.msgs.delete(m.id);
    else {
      this.store.msgs.set(m.id, m);
      for (const p of m.parts || []) if (p.type === 'tool_result') this.store.results.set(p.data.tool_call_id, p.data);
    }
    // Streaming sends many: draw at most a few times a second.
    if (!this.dirty) this.dirty = window.setTimeout(() => {
      this.dirty = 0;
      this.renderMessages(false);
    }, 150);
  }

  /** Something about sessions changed: titles and pages follow. */
  refresh(): void {
    if (!this.view) return;
    this.renderHead();
    if (!this.isChat()) this.renderPage();
  }

  private session(): Session | undefined {
    const v = this.view;
    if (!v) return undefined;
    return Store.isChild(v.sid) ? this.app.store.children.get(v.sid) : this.app.store.sessionOf(v.ws, v.sid);
  }

  private render(): void {
    this.renderHead();
    if (this.isChat()) this.body.replaceChildren(el('p', 'project-none', 'Loading…'));
    else this.renderPage();
    this.foot.hidden = !this.isChat();
    this.foot.textContent = 'Write in this chat (Alt+\\)';
  }

  private renderHead(): void {
    const v = this.view;
    if (!v) return;
    const w = this.app.store.workspace(v.ws);
    let title: string;
    let sub: string;
    if (ProjectView.isHome(v.sid)) [title, sub] = ['All projects', `${this.app.store.workspaces.length} projects`];
    else if (ProjectView.is(v.sid)) [title, sub] = [Fmt.base(w?.path), w?.path || ''];
    else {
      const s = this.session();
      title = s?.title || (Store.isChild(v.sid) ? 'Subagent' : 'Chat');
      sub = Fmt.base(w?.path) + (s?.is_busy ? ' · working' : '') + (this.app.pauser.isPaused(v.sid) ? ' · paused' : '');
    }
    const t = el('div', 'side-title');
    t.append(el('div', 'side-name', title), el('div', 'side-sub', sub));
    t.title = 'Make this the main view (Alt+\\)';
    t.onclick = () => this.focus();
    const swap = button('icon-btn small', '');
    swap.innerHTML = ICON.open;
    swap.title = 'Make this the main view (Alt+\\)';
    swap.onclick = () => this.focus();
    const x = button('icon-btn small', '');
    x.innerHTML = ICON.close;
    x.title = 'Close this pane';
    x.onclick = () => this.close();
    this.head.replaceChildren(t, swap, x);
  }

  private renderPage(): void {
    const v = this.view;
    if (!v) return;
    const node = this.app.projects.nodeFor(v.ws, v.sid, (ws, sid) => this.show(ws, sid));
    this.body.replaceChildren(...(node ? [node] : []));
  }

  private renderMessages(bottom: boolean): void {
    const b = this.body;
    const stick = bottom || b.scrollHeight - b.scrollTop - b.clientHeight < 80;
    const all = this.store.ordered();
    const shown = all.slice(-80);
    const nodes: Node[] = [];
    if (all.length > shown.length) nodes.push(el('p', 'project-none', `${all.length - shown.length} earlier messages: open it here to see them`));
    for (const m of shown) nodes.push(this.renderer.render(m));
    if (!all.length) nodes.push(el('p', 'project-none', 'No messages yet.'));
    const box = el('div', 'messages side-messages');
    box.append(...nodes);
    b.replaceChildren(box);
    if (stick) b.scrollTop = b.scrollHeight;
  }

  /** The line between the panes moves. */
  private resizer(): void {
    const grip = this.app.ui.splitter;
    grip.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const panes = this.app.ui.panes.getBoundingClientRect();
      document.body.classList.add('resizing');
      const move = (ev: PointerEvent): void => {
        let frac = (ev.clientX - panes.left) / panes.width;
        if (!this.app.ui.app.classList.contains('side-left')) frac = 1 - frac;
        frac = Math.min(0.75, Math.max(0.25, frac));
        this.app.ui.workarea.style.setProperty('--side', (frac * 100).toFixed(1) + '%');
      };
      const up = (): void => {
        removeEventListener('pointermove', move);
        removeEventListener('pointerup', up);
        removeEventListener('pointercancel', up);
        document.body.classList.remove('resizing');
        const w = this.app.ui.workarea.style.getPropertyValue('--side');
        if (w) localStorage.setItem('side-width', w);
      };
      // On the window, not the grip: the pointer leaves it as it moves.
      addEventListener('pointermove', move);
      addEventListener('pointerup', up);
      addEventListener('pointercancel', up);
    });
    const w = localStorage.getItem('side-width');
    if (w) this.app.ui.workarea.style.setProperty('--side', w);
  }
}
