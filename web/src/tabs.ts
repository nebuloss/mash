import { el } from './dom';
import type { MashApp } from './app';
import { Fmt } from './format';
import { ICON } from './icons';
import type { MenuEntry } from './menu';
import { NewSubagent } from './newsub';
import { ProjectView } from './project';
import { Store } from './store';
import { SidePane } from './side';
import { Ui } from './ui';
import type { Message, ToolResult } from './types';

/** One open tab: a chat or a subagent, and the folder of its project. */
interface Tab {
  sid: string;
  path: string;
  /** Last shown, for closing the least used. */
  used: number;
  /** Split, the half of the strip it is in. */
  side?: Half;
}

type Half = 'left' | 'right';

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
  /** Whether the strip was split when last drawn. */
  private wasSplit = false;

  constructor(private readonly app: MashApp) {
    this.bindDropZones();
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
    if (ProjectView.isHome(t.sid)) return '';
    return this.app.store.workspaces.find((w) => w.path === t.path)?.id || null;
  }

  /** Every view but a subagent's draft has a tab. */
  private static real(sid: string): boolean {
    return !!sid && !NewSubagent.isDraft(sid);
  }

  /** A tab's identity: the chat, or the page; one page per project. */
  private static key(sid: string, path: string): string {
    return ProjectView.is(sid) ? 'p:' + path : sid;
  }

  private find(sid: string, path: string): Tab | undefined {
    const k = Tabs.key(sid, path);
    return this.tabs.find((t) => Tabs.key(t.sid, t.path) === k);
  }

  private static isPage(t: Tab): boolean {
    return ProjectView.is(t.sid) || ProjectView.isHome(t.sid);
  }

  /** The next chat opened goes to a new tab. */
  openNew(): void {
    this.fresh = true;
  }

  /** Opens a chat in a new tab behind the one shown (a middle click). */
  openBehind(ws: string, sid: string): void {
    if (!Tabs.real(sid)) return;
    const path = this.app.store.workspace(ws)?.path || '';
    if (!this.find(sid, path)) {
      const cur = this.app.store.cur;
      const curTab = cur ? this.find(cur.sid, this.app.store.workspace(cur.ws)?.path || '') : undefined;
      const at = curTab ? this.tabs.indexOf(curTab) : -1;
      this.tabs.splice(at < 0 ? this.tabs.length : at + 1, 0, { sid, path, used: Date.now() });
      this.trim(cur?.sid || '');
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
    const t = this.find(sid, path);
    const shown = this.tabs.findIndex((x) => Tabs.key(x.sid, x.path) === this.prev);
    // The tab of the pane beside is not the one to replace.
    const side = this.app.side.current();
    const shownIsSide = shown >= 0 && !!side && Tabs.key(side.sid, this.app.store.workspace(side.ws)?.path || '') === this.prev;
    if (t) {
      t.used = Date.now();
      t.path = path || t.path;
    } else if (shown >= 0 && !fresh && !shownIsSide) {
      // Where the shown chat was, as a link opens in a browser tab.
      this.cache.delete(this.tabs[shown]!.sid);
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
    this.prev = cur && Tabs.real(cur.sid) ? Tabs.key(cur.sid, this.app.store.workspace(cur.ws)?.path || '') : '';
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

  close(sid: string, path = ''): void {
    const t = ProjectView.is(sid) ? this.find(sid, path) : this.tabs.find((x) => x.sid === sid);
    if (!t) return;
    const app = this.app;
    const k = Tabs.keyOf(t);
    const i = this.tabs.indexOf(t);
    const wasMain = k === this.mainKey();
    const wasPane = k === this.paneKey();
    const split = app.side.isOpen();
    const half = this.half(t);
    this.tabs.splice(i, 1);
    this.cache.delete(sid);
    this.save();
    if (split && wasPane) {
      // The pane shows the next of its own tabs; with none left, it closes.
      const next = this.recent(half);
      if (next) this.showIn(next, 'pane');
      else app.side.close();
    } else if (split && wasMain) {
      const next = this.recent(half);
      const pane = app.side.current();
      if (next) this.showIn(next, 'main');
      else if (pane) {
        // Its half is empty: the other half takes the whole width.
        app.side.close();
        app.select(pane.ws, pane.sid);
      }
    } else if (wasMain) {
      // The neighbour takes its place, else the overview.
      const next = this.tabs[i] || this.tabs[i - 1];
      const ws = next && this.wsOf(next);
      if (next && ws !== null && ws !== undefined) app.select(ws, next.sid);
      else app.projects.openHome();
    }
    this.render();
  }

  // ---- The two halves of a split ----------------------------------------------

  private static keyOf(t: Tab): string {
    return Tabs.key(t.sid, t.path);
  }

  private viewKey(v: { ws: string; sid: string } | null): string {
    return v ? Tabs.key(v.sid, this.app.store.workspace(v.ws)?.path || '') : '';
  }

  /** The tab of the main view, and of the pane beside. */
  private mainKey(): string {
    return this.viewKey(this.app.store.cur);
  }

  private paneKey(): string {
    return this.viewKey(this.app.side.current());
  }

  /** Where the main view is, and the pane. */
  private mainHalf(): Half {
    return this.app.ui.app.classList.contains('side-left') ? 'right' : 'left';
  }

  private paneHalf(): Half {
    return this.mainHalf() === 'left' ? 'right' : 'left';
  }

  private half(t: Tab): Half {
    return t.side ?? this.mainHalf();
  }

  /** The last used tab of a half, other than the one it shows. */
  private recent(half: Half): Tab | undefined {
    const shown = new Set([this.mainKey(), this.paneKey()]);
    return this.tabs.filter((t) => this.half(t) === half && !shown.has(Tabs.keyOf(t))).sort((a, b) => b.used - a.used)[0];
  }

  /** Shows a tab in the main view or in the pane, nothing else moving. */
  private showIn(t: Tab, where: 'main' | 'pane'): void {
    const ws = this.wsOf(t);
    if (ws === null || ws === undefined) return;
    t.side = where === 'main' ? this.mainHalf() : this.paneHalf();
    if (where === 'main') this.app.select(ws, t.sid);
    else this.app.side.show(ws, t.sid);
  }

  /**
   * Split, each view keeps its own tabs. When the split opens, every tab
   * is the main view's but the pane's; the tab each view shows is in its
   * half, whichever way it got there.
   */
  private settle(): void {
    if (this.app.side.swapping) return;
    const split = this.app.side.isOpen();
    if (split) {
      const main = this.mainKey();
      const pane = this.paneKey();
      for (const t of this.tabs) {
        const k = Tabs.keyOf(t);
        if (k === pane) t.side = this.paneHalf();
        else if (k === main || !this.wasSplit || !t.side) t.side = this.mainHalf();
      }
      this.save();
    }
    this.wasSplit = split;
  }

  /** A tab picked: shown in its own half; the pane's half takes the focus. */
  private activate(t: Tab): void {
    const app = this.app;
    const k = Tabs.keyOf(t);
    if (k === this.mainKey()) return;
    if (k === this.paneKey()) return app.side.focus();
    if (app.side.isOpen() && this.half(t) === this.paneHalf()) {
      this.showIn(t, 'pane');
      app.side.focus();
      return;
    }
    this.showIn(t, 'main');
  }

  /** The pane is asked to give up its view to the main one: what it shows instead. */
  paneNext(): { ws: string; sid: string } | null {
    const t = this.recent(this.paneHalf());
    const ws = t ? this.wsOf(t) : null;
    return t && ws !== null && ws !== undefined ? { ws, sid: t.sid } : null;
  }

  /**
   * A tab dragged into a half moves there alone and shows there. The half
   * it left shows its next tab, or, empty, closes.
   */
  private moveTo(t: Tab, to: Half): void {
    const app = this.app;
    const k = Tabs.keyOf(t);
    const from = this.half(t);
    const toMain = to === this.mainHalf();
    if (from === to) return this.showIn(t, toMain ? 'main' : 'pane');
    if (toMain) {
      if (k === this.paneKey()) {
        const next = this.recent(from);
        if (next) this.showIn(next, 'pane');
        else app.side.close();
      }
      this.showIn(t, 'main');
      return;
    }
    if (k === this.mainKey()) {
      const next = this.recent(from);
      if (!next) {
        // Its half would be empty: one half left, showing it.
        const pane = app.side.current();
        app.side.close();
        t.side = undefined;
        if (pane) this.render();
        return;
      }
      this.showIn(next, 'main');
    }
    this.showIn(t, 'pane');
  }

  /** The drop zones over the chat area take a dragged tab. */
  bindDropZones(): void {
    for (const z of this.app.ui.dropzones.querySelectorAll<HTMLElement>('.dropzone')) {
      z.ondragover = (e) => {
        if (!this.dragged) return;
        e.preventDefault();
        z.classList.add('over');
      };
      z.ondragleave = () => z.classList.remove('over');
      z.ondrop = (e) => {
        e.preventDefault();
        const k = this.dragged;
        this.dragged = null;
        this.app.ui.dropzones.hidden = true;
        z.classList.remove('over');
        if (k) this.tile(k, z.dataset.side === 'left');
      };
    }
  }

  /**
   * A tab dropped on a half of the chat area shows there. Unsplit, the
   * view it leaves goes to the other half.
   */
  tile(key: string, left: boolean): void {
    const app = this.app;
    const t = this.tabs.find((x) => Tabs.keyOf(x) === key);
    if (!t || this.wsOf(t) === null) return;
    const to: Half = left ? 'left' : 'right';
    if (app.side.isOpen()) {
      this.moveTo(t, to);
      this.render();
      return;
    }
    const curKey = this.mainKey();
    // The pane goes on the side the tab is not shown on.
    if (key !== curKey) {
      app.side.setLeft(left);
      this.showIn(t, 'pane');
    } else {
      const other = this.tabs.filter((x) => Tabs.keyOf(x) !== curKey).sort((a, b) => b.used - a.used)[0];
      if (!other || this.wsOf(other) === null) {
        app.toast('Open another tab first, to show it beside');
        return;
      }
      app.side.setLeft(!left);
      this.showIn(other, 'pane');
    }
    this.render();
  }

  /** Closes every tab; the overview stays, as the one view left. */
  closeAll(): void {
    this.tabs = [];
    this.cache.clear();
    this.save();
    this.app.side.close();
    this.app.projects.openHome();
  }

  /** Alt+1…9 and Alt+[ / Alt+]: by position, or the one beside. */
  go(n: number): void {
    const t = this.tabs[n < 0 ? this.tabs.length - 1 : n];
    if (t && this.wsOf(t) !== null) this.activate(t);
  }

  step(dir: number): void {
    if (!this.tabs.length) return;
    const cur = this.app.store.cur;
    const t = cur ? this.find(cur.sid, this.app.store.workspace(cur.ws)?.path || '') : undefined;
    const i = t ? this.tabs.indexOf(t) : -1;
    this.go((i + dir + this.tabs.length) % this.tabs.length);
  }

  /** Alt+\ with one pane: the last used other tab opens beside. */
  besideRecent(): void {
    const cur = this.app.store.cur;
    const curKey = cur ? Tabs.key(cur.sid, this.app.store.workspace(cur.ws)?.path || '') : '';
    const t = this.tabs.filter((x) => Tabs.key(x.sid, x.path) !== curKey).sort((a, b) => b.used - a.used)[0];
    const ws = t ? this.wsOf(t) : null;
    if (t && ws !== null) this.app.side.show(ws, t.sid);
    else this.app.toast('Open another tab first: Alt+\\ shows it beside this one');
  }

  closeCurrent(): void {
    const cur = this.app.store.cur;
    if (cur) this.close(cur.sid, this.app.store.workspace(cur.ws)?.path || '');
  }

  // ---- What a tab shows ------------------------------------------------------

  private session(t: Tab) {
    if (Tabs.isPage(t)) return undefined;
    const ws = this.wsOf(t);
    if (!ws) return null;
    return Store.isChild(t.sid) ? this.app.store.children.get(t.sid) : this.app.store.sessionOf(ws, t.sid);
  }

  private busy(t: Tab): boolean {
    if (Tabs.isPage(t)) return false;
    const ws = this.wsOf(t);
    return !!ws && this.app.store.busyTree(ws, t.sid).length > 0;
  }

  private needs(t: Tab): boolean {
    if (Tabs.isPage(t)) return false;
    const ws = this.wsOf(t);
    return !!ws && this.app.prompts.waiting(ws, t.sid);
  }

  /** Drops tabs whose chat is gone, once every project's chats are read. */
  private prune(): void {
    const store = this.app.store;
    if (!store.workspaces.length || store.workspaces.some((w) => !store.sessions[w.id])) return;
    const before = this.tabs.length;
    this.tabs = this.tabs.filter((t) => {
      if (ProjectView.isHome(t.sid)) return true;
      const ws = this.wsOf(t);
      if (!ws) return false;
      if (ProjectView.is(t.sid)) return true;
      // Subagents are not listed: kept until known to be gone.
      return Store.isChild(t.sid) || (store.sessions[ws] || []).some((s) => s.id === t.sid);
    });
    if (this.tabs.length !== before) this.save();
  }

  render(): void {
    // Redrawn mid-drag, the dragged tab would be gone: its drag would never
    // end, and the next drop would carry it. The drop or its end redraws.
    if (this.dragged) return;
    const app = this.app;
    const bar = app.ui.tabs;
    this.prune();
    this.settle();
    const split = app.side.isOpen();
    const cur = app.store.cur;
    const curKey = cur ? Tabs.key(cur.sid, app.store.workspace(cur.ws)?.path || '') : '';
    const sv = app.side.current();
    const sideKey = sv ? Tabs.key(sv.sid, app.store.workspace(sv.ws)?.path || '') : '';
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
      const k = Tabs.key(t.sid, t.path);
      const active = k === curKey;
      const tab = el('div', 'tab' + (active ? ' active' : '') + (k === sideKey ? ' beside' : ''));
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      tab.draggable = true;
      const child = Store.isChild(t.sid);
      tab.insertAdjacentHTML('beforeend', ProjectView.isHome(t.sid) ? ICON.home : ProjectView.is(t.sid) ? ICON.folder : child ? ICON.botSm : ICON.chat);
      const title = ProjectView.isHome(t.sid) ? 'All projects' : ProjectView.is(t.sid) ? Fmt.base(t.path) : s?.title || (child ? 'Subagent' : 'Chat');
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
        this.close(t.sid, t.path);
      };
      tab.append(x);
      tab.onclick = () => {
        if (ws !== null && !active) this.activate(t);
      };
      tab.onauxclick = (e) => {
        if (e.button === 1) {
          e.preventDefault();
          this.close(t.sid, t.path);
        }
      };
      tab.onmousedown = (e) => {
        if (e.button === 1) e.preventDefault(); // No autoscroll.
      };
      app.menu.bind(tab, () => this.menu(t, ws));
      tab.ondragstart = (e) => {
        this.dragged = k;
        e.dataTransfer?.setData('text/plain', k);
        if (SidePane.fits()) app.ui.dropzones.hidden = false;
      };
      tab.ondragover = (e) => {
        if (this.dragged && this.dragged !== k) e.preventDefault();
      };
      tab.ondrop = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const d = this.dragged;
        this.dragged = null;
        app.ui.dropzones.hidden = true;
        const dt = this.tabs.find((x) => Tabs.keyOf(x) === d);
        if (!d || d === k || !dt) return this.render();
        // Within one half it reorders; into the other, it moves there.
        if (!split || this.half(dt) === this.half(t)) this.move(d, k);
        else {
          this.moveTo(dt, this.half(t));
          this.render();
        }
      };
      tab.ondragend = () => {
        this.dragged = null;
        app.ui.dropzones.hidden = true;
        app.ui.dropzones.querySelectorAll('.over').forEach((z) => z.classList.remove('over'));
        this.render();
      };
      nodes.push(tab);
    });
    const all = el('button', 'icon-btn small tabs-close-all') as HTMLButtonElement;
    all.type = 'button';
    all.title = 'Close all tabs';
    all.setAttribute('aria-label', 'Close all tabs');
    all.innerHTML = ICON.closeAll;
    all.onclick = () => this.closeAll();
    // Split, the strip is split too: each view has its tabs above it.
    if (!split) {
      const group = el('div', 'tab-group tg-main');
      const list = el('div', 'tab-list');
      list.append(...nodes);
      group.append(list, all);
      bar.replaceChildren(group);
    } else {
      const groups = (['left', 'right'] as Half[]).map((h) => {
        const group = el('div', 'tab-group ' + (h === this.mainHalf() ? 'tg-main' : 'tg-side'));
        const list = el('div', 'tab-list');
        list.append(...nodes.filter((_, i) => this.half(this.tabs[i]!) === h));
        group.append(list);
        // Dropped on the empty part of a half, a tab moves to its end.
        group.ondragover = (e) => {
          const dt = this.tabs.find((x) => Tabs.keyOf(x) === this.dragged);
          if (dt && this.half(dt) !== h) {
            e.preventDefault();
            group.classList.add('over');
          }
        };
        group.ondragleave = () => group.classList.remove('over');
        group.ondrop = (e) => {
          e.preventDefault();
          group.classList.remove('over');
          const dt = this.tabs.find((x) => Tabs.keyOf(x) === this.dragged);
          this.dragged = null;
          app.ui.dropzones.hidden = true;
          if (dt && this.half(dt) !== h) {
            // To the end of its new half.
            this.tabs.splice(this.tabs.indexOf(dt), 1);
            this.tabs.push(dt);
            this.moveTo(dt, h);
          }
          this.render();
        };
        return group;
      });
      groups[1]!.append(all);
      bar.replaceChildren(...groups);
    }
    bar.querySelectorAll('.tab.active, .tab.beside').forEach((t) => t.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
  }

  private move(from: string | null, to: string): void {
    if (!from) return;
    const a = this.tabs.findIndex((t) => Tabs.key(t.sid, t.path) === from);
    const b = this.tabs.findIndex((t) => Tabs.key(t.sid, t.path) === to);
    if (a < 0 || b < 0) return;
    const [t] = this.tabs.splice(a, 1);
    this.tabs.splice(b, 0, t!);
    this.save();
    this.render();
  }

  private menu(t: Tab, ws: string | null): MenuEntry[] {
    const app = this.app;
    const items: MenuEntry[] = [
      { icon: 'close', label: 'Close', kbd: 'Alt+W', run: () => this.close(t.sid, t.path) },
    ];
    if (ws !== null && SidePane.fits()) {
      items.push('-', { icon: 'split', label: 'Open beside', kbd: 'Alt+\\', run: () => app.side.show(ws, t.sid) });
    }
    if (ws && !Tabs.isPage(t)) {
      items.push('-');
      items.push({ icon: 'link', label: 'Copy link', run: () => app.router.copy(ws, t.sid) });
      items.push({ icon: 'open', label: 'Open in a browser tab', run: () => window.open(app.router.link(ws, t.sid), '_blank', 'noopener') });
    }
    return items;
  }
}
