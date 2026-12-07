import { el } from './dom';
import type { MashApp } from './app';
import { Fmt } from './format';
import { ICON } from './icons';
import type { MenuEntry } from './menu';
import { NewSubagent } from './newsub';
import { ProjectView } from './project';
import { Store } from './store';
import { Ui } from './ui';
import type { Message, ToolResult } from './types';

/** One open tab: a chat or a subagent, and the folder of its project. */
interface Tab {
  sid: string;
  path: string;
  /** Last shown, for closing the least used. */
  used: number;
}

/** A tab's messages, kept to show it at once when it comes back. */
interface Cached {
  msgs: Map<string, Message>;
  results: Map<string, ToolResult>;
}

const MAX = 10;

/**
 * Tabs keeps the chats being worked on in a strip above the chat, with
 * what each is doing: working, waiting for the user, unread, paused.
 * A chat opens in the tab shown, as a link does in a browser; a middle
 * click, or a new chat, opens a new tab. Past ten, the least used idle
 * one closes.
 * A tab's messages stay in memory, so switching back shows them at once
 * while they are read again. Tabs are kept by chat id and project folder,
 * as crush's project ids change when it restarts.
 */
export class Tabs {
  private tabs: Tab[] = [];
  private readonly cache = new Map<string, Cached>();
  private dragged: string | null = null;
  /** The chat shown before the one opening: its tab is the one replaced. */
  private prev = '';
  /** The next chat opens in a new tab rather than the one shown. */
  private fresh = false;

  constructor(private readonly app: MashApp) {
    try {
      const raw = JSON.parse(localStorage.getItem('tabs') || '[]') as Tab[];
      if (Array.isArray(raw)) this.tabs = raw.filter((t) => t && typeof t.sid === 'string').slice(0, MAX);
    } catch {
      this.tabs = [];
    }
  }

  private save(): void {
    localStorage.setItem('tabs', JSON.stringify(this.tabs));
  }

  private wsOf(t: Tab): string | null {
    return this.app.store.workspaces.find((w) => w.path === t.path)?.id || null;
  }

  private static real(sid: string): boolean {
    return !!sid && !ProjectView.is(sid) && !ProjectView.isHome(sid) && !NewSubagent.isDraft(sid);
  }

  /** The next chat opened goes to a new tab. */
  openNew(): void {
    this.fresh = true;
  }

  /** Opens a chat in a new tab behind the one shown (a middle click). */
  openBehind(ws: string, sid: string): void {
    if (!Tabs.real(sid)) return;
    if (!this.tabs.some((t) => t.sid === sid)) {
      const cur = this.app.store.cur?.sid || '';
      const at = this.tabs.findIndex((x) => x.sid === cur);
      this.tabs.splice(at < 0 ? this.tabs.length : at + 1, 0, { sid, path: this.app.store.workspace(ws)?.path || '', used: Date.now() });
      this.trim(cur);
      this.save();
    }
    this.render();
  }

  /** A chat opened: its tab comes forward, else it takes the tab shown. */
  opened(ws: string, sid: string): void {
    const fresh = this.fresh;
    this.fresh = false;
    if (!Tabs.real(sid)) {
      this.render();
      return;
    }
    const path = this.app.store.workspace(ws)?.path || '';
    const t = this.tabs.find((x) => x.sid === sid);
    const shown = this.tabs.findIndex((x) => x.sid === this.prev);
    if (t) {
      t.used = Date.now();
      t.path = path || t.path;
    } else if (shown >= 0 && !fresh) {
      // Where the shown chat was, as a link opens in a browser tab.
      this.cache.delete(this.prev);
      this.tabs[shown] = { sid, path, used: Date.now() };
    } else {
      this.tabs.splice(shown < 0 ? this.tabs.length : shown + 1, 0, { sid, path, used: Date.now() });
      this.trim(sid);
    }
    this.save();
    this.render();
  }

  /** Past the limit, closes the least used tabs that need nothing. */
  private trim(keep: string): void {
    while (this.tabs.length > MAX) {
      const idle = this.tabs
        .filter((t) => t.sid !== keep && !this.busy(t) && !this.needs(t))
        .sort((a, b) => a.used - b.used)[0];
      const victim = idle || this.tabs.filter((t) => t.sid !== keep).sort((a, b) => a.used - b.used)[0];
      if (!victim) return;
      this.drop(victim.sid);
    }
  }

  private drop(sid: string): void {
    this.tabs = this.tabs.filter((t) => t.sid !== sid);
    this.cache.delete(sid);
  }

  /** Keeps the open chat's messages before another is shown. */
  leaving(): void {
    const cur = this.app.store.cur;
    this.prev = cur && Tabs.real(cur.sid) ? cur.sid : '';
    if (!cur || !this.tabs.some((t) => t.sid === cur.sid) || !this.app.store.msgs.size) return;
    this.cache.set(cur.sid, { msgs: new Map(this.app.store.msgs), results: new Map(this.app.store.results) });
  }

  /** A tab's kept messages, put back in the store: true if there were any. */
  restore(sid: string): boolean {
    const c = this.cache.get(sid);
    if (!c) return false;
    const store = this.app.store;
    for (const [k, v] of c.msgs) store.msgs.set(k, v);
    for (const [k, v] of c.results) store.results.set(k, v);
    return true;
  }

  close(sid: string): void {
    const i = this.tabs.findIndex((t) => t.sid === sid);
    if (i < 0) return;
    const cur = this.app.store.cur;
    this.drop(sid);
    this.save();
    if (cur?.sid === sid) {
      // The neighbour takes its place, else the project's page.
      const next = this.tabs[i] || this.tabs[i - 1];
      const ws = next && this.wsOf(next);
      if (next && ws) this.app.select(ws, next.sid);
      else this.app.projects.open(cur.ws);
    }
    this.render();
  }

  private closeOthers(sid: string, rightOnly = false): void {
    const i = this.tabs.findIndex((t) => t.sid === sid);
    const keep = rightOnly ? this.tabs.slice(0, i + 1) : this.tabs.filter((t) => t.sid === sid);
    for (const t of this.tabs) if (!keep.includes(t)) this.cache.delete(t.sid);
    this.tabs = keep;
    this.save();
    const cur = this.app.store.cur;
    if (cur && Tabs.real(cur.sid) && !this.tabs.some((t) => t.sid === cur.sid)) {
      const ws = this.wsOf({ sid, path: '', used: 0 }) || this.wsOf(this.tabs.find((t) => t.sid === sid)!);
      if (ws) this.app.select(ws, sid);
    }
    this.render();
  }

  /** Alt+1…9 and Alt+[ / Alt+]: by position, or the one beside. */
  go(n: number): void {
    const t = this.tabs[n < 0 ? this.tabs.length - 1 : n];
    const ws = t && this.wsOf(t);
    if (t && ws) this.app.select(ws, t.sid);
  }

  step(dir: number): void {
    if (!this.tabs.length) return;
    const i = this.tabs.findIndex((t) => t.sid === this.app.store.cur?.sid);
    this.go((i + dir + this.tabs.length) % this.tabs.length);
  }

  closeCurrent(): void {
    const sid = this.app.store.cur?.sid;
    if (sid) this.close(sid);
  }

  // ---- What a tab shows ------------------------------------------------------

  private session(t: Tab) {
    const ws = this.wsOf(t);
    if (!ws) return null;
    return Store.isChild(t.sid) ? this.app.store.children.get(t.sid) : this.app.store.sessionOf(ws, t.sid);
  }

  private busy(t: Tab): boolean {
    const ws = this.wsOf(t);
    return !!ws && this.app.store.busyTree(ws, t.sid).length > 0;
  }

  private needs(t: Tab): boolean {
    const ws = this.wsOf(t);
    return !!ws && this.app.prompts.waiting(ws, t.sid);
  }

  /** Drops tabs whose chat is gone, once every project's chats are read. */
  private prune(): void {
    const store = this.app.store;
    if (!store.workspaces.length || store.workspaces.some((w) => !store.sessions[w.id])) return;
    const before = this.tabs.length;
    this.tabs = this.tabs.filter((t) => {
      const ws = this.wsOf(t);
      if (!ws) return false;
      // Subagents are not listed: kept until known to be gone.
      return Store.isChild(t.sid) || (store.sessions[ws] || []).some((s) => s.id === t.sid);
    });
    if (this.tabs.length !== before) this.save();
  }

  render(): void {
    const app = this.app;
    const bar = app.ui.tabs;
    this.prune();
    const cur = app.store.cur;
    // A single tab on a phone is only noise.
    bar.hidden = !this.tabs.length || (Ui.narrow() && this.tabs.length < 2);
    if (bar.hidden) {
      bar.replaceChildren();
      return;
    }
    const nodes: HTMLElement[] = [];
    this.tabs.forEach((t, i) => {
      const ws = this.wsOf(t);
      const s = this.session(t);
      const active = cur?.sid === t.sid;
      const tab = el('div', 'tab' + (active ? ' active' : ''));
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      tab.draggable = true;
      const child = Store.isChild(t.sid);
      tab.insertAdjacentHTML('beforeend', child ? ICON.botSm : ICON.chat);
      const title = s?.title || (child ? 'Subagent' : 'Chat');
      tab.append(el('span', 'tab-label', title));
      tab.title = `${title}\n${Fmt.base(t.path)}${i < 9 ? ` · Alt+${i + 1}` : ''}`;
      // What it is doing, most urgent first.
      let state = '';
      if (this.needs(t)) state = 'needs';
      else if (app.pauser.isPaused(t.sid)) state = 'paused';
      else if (this.busy(t)) state = 'busy';
      else if (ws && app.store.unread.has(Store.key(ws, t.sid))) state = 'unread';
      if (state) {
        const d = el('span', 'tab-state ' + state, state === 'needs' ? '!' : '');
        d.title = { needs: 'Waiting for you', paused: 'Paused', busy: 'Working', unread: 'New messages' }[state] || '';
        tab.append(d);
      }
      const x = el('button', 'tab-close') as HTMLButtonElement;
      x.type = 'button';
      x.title = 'Close tab (Alt+W)';
      x.innerHTML = ICON.close;
      x.onclick = (e) => {
        e.stopPropagation();
        this.close(t.sid);
      };
      tab.append(x);
      tab.onclick = () => {
        if (ws && !active) app.select(ws, t.sid);
      };
      tab.onauxclick = (e) => {
        if (e.button === 1) {
          e.preventDefault();
          this.close(t.sid);
        }
      };
      tab.onmousedown = (e) => {
        if (e.button === 1) e.preventDefault(); // No autoscroll.
      };
      app.menu.bind(tab, () => this.menu(t, ws));
      tab.ondragstart = (e) => {
        this.dragged = t.sid;
        e.dataTransfer?.setData('text/plain', t.sid);
      };
      tab.ondragover = (e) => {
        if (this.dragged && this.dragged !== t.sid) e.preventDefault();
      };
      tab.ondrop = (e) => {
        e.preventDefault();
        this.move(this.dragged, t.sid);
        this.dragged = null;
      };
      tab.ondragend = () => (this.dragged = null);
      nodes.push(tab);
    });
    bar.replaceChildren(...nodes);
    bar.querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  private move(from: string | null, to: string): void {
    if (!from) return;
    const a = this.tabs.findIndex((t) => t.sid === from);
    const b = this.tabs.findIndex((t) => t.sid === to);
    if (a < 0 || b < 0) return;
    const [t] = this.tabs.splice(a, 1);
    this.tabs.splice(b, 0, t!);
    this.save();
    this.render();
  }

  private menu(t: Tab, ws: string | null): MenuEntry[] {
    const app = this.app;
    const items: MenuEntry[] = [
      { icon: 'close', label: 'Close', kbd: 'Alt+W', run: () => this.close(t.sid) },
      { icon: 'close', label: 'Close others', run: () => this.closeOthers(t.sid) },
      { icon: 'close', label: 'Close to the right', run: () => this.closeOthers(t.sid, true) },
    ];
    if (ws) {
      items.push('-');
      items.push({ icon: 'link', label: 'Copy link', run: () => app.router.copy(ws, t.sid) });
      items.push({ icon: 'open', label: 'Open in a browser tab', run: () => window.open(app.router.link(ws, t.sid), '_blank', 'noopener') });
    }
    return items;
  }
}
