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
    const i = this.tabs.indexOf(t);
    const cur = this.app.store.cur;
    const shown = !!cur && cur.sid === sid && (!ProjectView.is(sid) || this.app.store.workspace(cur.ws)?.path === t.path);
    this.tabs.splice(i, 1);
    this.cache.delete(sid);
    const side = this.app.side.current();
    if (side && side.sid === sid && (!ProjectView.is(sid) || this.app.store.workspace(side.ws)?.path === t.path)) this.app.side.close();
    this.save();
    const beside = this.app.side.current();
    if (shown && beside) {
      // The view beside takes the whole width: picking a neighbour instead
      // would trade it into the pane, the closed tab with it.
      this.app.side.close();
      this.app.select(beside.ws, beside.sid);
    } else if (shown) {
      // The neighbour takes its place, else the project's page.
      const next = this.tabs[i] || this.tabs[i - 1];
      const ws = next && this.wsOf(next);
      if (next && ws !== null && ws !== undefined) this.app.select(ws, next.sid);
      else this.app.projects.openHome();
    }
    this.render();
  }

  /**
   * A tab dragged into the other half of the strip moves there alone:
   * into the pane beside, or into the main view, closing the pane.
   */
  private dropIn(half: 'main' | 'side', key: string): void {
    const app = this.app;
    const keyOf = (x: Tab): string => Tabs.key(x.sid, x.path);
    const t = this.tabs.find((x) => keyOf(x) === key);
    const ws = t ? this.wsOf(t) : null;
    if (!t || ws === null || ws === undefined) return;
    if (half === 'main') {
      app.side.close();
      app.select(ws, t.sid);
      return;
    }
    const cur = app.store.cur;
    const curKey = cur ? Tabs.key(cur.sid, app.store.workspace(cur.ws)?.path || '') : '';
    if (key !== curKey) {
      app.side.show(ws, t.sid);
      return;
    }
    // The main view's own tab: the main view takes its last used neighbour
    // in the main half, the pane's view only when there is none.
    const sv = app.side.current();
    const sideKey = sv ? Tabs.key(sv.sid, app.store.workspace(sv.ws)?.path || '') : '';
    const next = this.tabs.filter((x) => keyOf(x) !== key && keyOf(x) !== sideKey).sort((a, b) => b.used - a.used)[0] ?? this.tabs.find((x) => keyOf(x) === sideKey);
    const nws = next ? this.wsOf(next) : null;
    if (!next || nws === null || nws === undefined) return;
    app.side.close();
    app.select(nws, next.sid);
    app.side.show(ws, t.sid);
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
   * Shows a tab's view on one side, the other side keeping the main view,
   * or, for the main view itself, the pane's or the last used other tab.
   */
  tile(key: string, left: boolean): void {
    const app = this.app;
    const t = this.tabs.find((x) => Tabs.key(x.sid, x.path) === key);
    const ws = t ? this.wsOf(t) : null;
    if (!t || ws === null) return;
    const cur = app.store.cur;
    const curKey = cur ? Tabs.key(cur.sid, app.store.workspace(cur.ws)?.path || '') : '';
    if (key !== curKey) {
      app.side.show(ws, t.sid);
      app.side.setLeft(left);
    } else {
      // The main view moves to that side: something else goes opposite.
      if (!app.side.isOpen()) {
        const other = this.tabs.filter((x) => Tabs.key(x.sid, x.path) !== curKey).sort((a, b) => b.used - a.used)[0];
        const ows = other ? this.wsOf(other) : null;
        if (!other || ows === null) {
          app.toast('Open another tab first, to show it beside');
          return;
        }
        app.side.show(ows, other.sid);
      }
      app.side.setLeft(!left);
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
    const ws = t ? this.wsOf(t) : null;
    if (t && ws !== null) this.app.select(ws, t.sid);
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
        if (ws === null || active) return;
        if (k === sideKey) app.side.focus();
        else app.select(ws, t.sid);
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
        if (!d || d === k) return this.render();
        // Within one half of the strip it reorders; across, it moves there.
        if ((d === sideKey) === (k === sideKey)) this.move(d, k);
        else this.dropIn(k === sideKey ? 'side' : 'main', d);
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
    // Split, the strip is split too: the view beside has its tab above it.
    const mainGroup = el('div', 'tab-group tg-main');
    const list = el('div', 'tab-list');
    list.append(...nodes.filter((n) => !n.classList.contains('beside')));
    mainGroup.append(list);
    const besideTab = nodes.find((n) => n.classList.contains('beside'));
    if (besideTab && sv) {
      const sideGroup = el('div', 'tab-group tg-side');
      const sideList = el('div', 'tab-list');
      sideList.append(besideTab);
      sideGroup.append(sideList);
      // A tab dropped there replaces the view beside.
      sideGroup.ondragover = (e) => {
        if (this.dragged && this.dragged !== sideKey) {
          e.preventDefault();
          sideGroup.classList.add('over');
        }
      };
      sideGroup.ondragleave = () => sideGroup.classList.remove('over');
      sideGroup.ondrop = (e) => {
        e.preventDefault();
        sideGroup.classList.remove('over');
        const k = this.dragged;
        this.dragged = null;
        app.ui.dropzones.hidden = true;
        if (k && k !== sideKey) this.dropIn('side', k);
        else this.render();
      };
      mainGroup.ondragover = (e) => {
        if (this.dragged === sideKey) e.preventDefault();
      };
      mainGroup.ondrop = (e) => {
        e.preventDefault();
        const k = this.dragged;
        this.dragged = null;
        app.ui.dropzones.hidden = true;
        if (k === sideKey) this.dropIn('main', k);
        else this.render();
      };
      // The close-all button ends the strip, on whichever side that is.
      (app.ui.app.classList.contains('side-left') ? mainGroup : sideGroup).append(all);
      bar.replaceChildren(mainGroup, sideGroup);
    } else {
      mainGroup.append(all);
      bar.replaceChildren(mainGroup);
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
