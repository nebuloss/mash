import { Api } from './api';
import { Clipboard } from './clipboard';
import { button, el } from './dom';
import { Fmt } from './format';
import { ICON } from './icons';
import type { MashApp } from './app';
import type { MenuEntry } from './menu';
import { ProjectView } from './project';
import { SidePane } from './side';
import { Store } from './store';
import { Toaster } from './toast';
import type { Session, Workspace } from './types';
import { Ui } from './ui';

/** What a row of the tree shows, for the keyboard and the menus. */
type TreeInfo =
  | { kind: 'p'; w: Workspace; folded: boolean }
  | { kind: 'c'; ws: string; s: Session; kids: number; open: boolean }
  | { kind: 's'; ws: string; s: Session; parent: string };

/**
 * Sidebar is the drawer's tree: project > chats > subagents, with
 * selection by click, drag and keyboard, and the rows' menus.
 */
export class Sidebar {
  private readonly index = new Map<string, TreeInfo>();
  /** A drag selection just ended: the click that follows must not open a chat. */
  private dragJustEnded = false;

  constructor(private readonly app: MashApp) {
    app.ui.projects.addEventListener('keydown', (e) => this.onKey(e));
    app.ui.seldelete.onclick = () => void this.deleteSelected();
    app.ui.selclear.onclick = () => this.clearSelection();
    // Keep the "5m ago" times fresh.
    setInterval(() => {
      if (app.store.workspaces.length) this.render();
    }, 60000);
  }

  private get store(): Store {
    return this.app.store;
  }

  private readonly renderLater = (): void => this.render();

  render(): void {
    // Rows under a finger or a menu stay until it is done with them.
    if (this.app.menu.busy()) {
      this.app.menu.whenIdle(this.renderLater);
      return;
    }
    const nav = this.app.ui.projects;
    const store = this.store;
    // Unread chats count in the tab title.
    this.app.attention?.update();
    // Re-rendering replaces the rows: keep the keyboard focus on the same one.
    const focused = (document.activeElement as Element | null)?.closest?.('#projects .tree-row') as HTMLElement | null;
    const focusKey = focused?.dataset.key ?? null;
    this.index.clear();
    nav.replaceChildren();
    for (const w of store.ranked()) {
      const folded = store.folded.has(w.path);
      const box = el('div', 'tree-project' + (folded ? ' folded' : ''));
      const head = el('div', 'tree-row project-row state');
      head.dataset.key = 'p:' + w.id;
      head.tabIndex = -1;
      head.setAttribute('role', 'treeitem');
      head.setAttribute('aria-expanded', String(!folded));
      this.index.set(head.dataset.key, { kind: 'p', w, folded });
      head.innerHTML = ICON.caret + ICON.folder;
      head.title = w.path;
      // The caret folds; the rest of the row opens the project's page.
      head.onclick = (e) => {
        if ((e.target as Element).closest('.caret')) this.toggleFold(w);
        else {
          if (folded) this.toggleFold(w);
          this.app.projects.open(w.id);
        }
      };
      if (this.app.projects.current() === w.id) head.classList.add('active');
      const add = button('icon-btn add');
      add.title = 'New chat in ' + Fmt.base(w.path);
      add.innerHTML = ICON.plus;
      add.onclick = (e) => {
        e.stopPropagation();
        void this.app.newSession(w.id);
      };
      head.append(el('span', 'label', Fmt.base(w.path)));
      const working = (store.sessions[w.id] || []).filter((s) => s.is_busy).length;
      if (working) {
        const c = el('span', 'count live', `${working} working`);
        c.title = `${working} chat${working > 1 ? 's' : ''} at work`;
        head.append(c);
      }
      head.append(add);
      this.app.menu.bind(head, () => this.projectMenu(w));
      box.append(head);

      if (!folded) box.append(this.group(w));
      nav.append(box);
    }
    this.renderSelbar();
    // A page listing chats shows them as they change.
    if (this.app.projects.page()) {
      this.app.chat.renderEmpty();
      this.app.header.render();
    }
    // One row takes Tab; arrows move from there.
    const entry = nav.querySelector<HTMLElement>('.tree-row.active') || nav.querySelector<HTMLElement>('.tree-row');
    if (entry) entry.tabIndex = 0;
    if (focusKey) nav.querySelector<HTMLElement>(`.tree-row[data-key="${CSS.escape(focusKey)}"]`)?.focus({ preventScroll: true });
    this.app.tabs.render();
    this.app.side.refresh();
  }

  /** A project's chats, with the subagents of those unfolded. */
  private group(w: Workspace): HTMLElement {
    const store = this.store;
    const group = el('div', 'tree-group');
    const tops = this.ordered(w);
    const viewed = Object.values(store.views[w.id] || {});
    const limit = store.expanded.has(w.id) ? Infinity : 8;
    let shown = 0;
    for (const s of tops) {
      const kids = store.kids(s.id);
      const watching = store.isCur(w.id, s.id) || kids.some((k) => store.isCur(w.id, k.id));
      const important = s.is_busy || viewed.includes(s.id) || watching || kids.some((k) => k.is_busy);
      if (shown >= limit && !important) continue;
      shown++;
      const d = this.app.newSub.current();
      const drafting = !!d && d.ws === w.id && d.parent === s.id;
      const open = this.unfolded(w.id, s, kids) || drafting;
      group.append(this.chatRow(w.id, s, viewed, kids, open));
      this.index.set('c:' + s.id, { kind: 'c', ws: w.id, s, kids: kids.length, open });
      for (const k of kids) this.index.set('s:' + k.id, { kind: 's', ws: w.id, s: k, parent: s.id });
      if (open) {
        const sub = el('div', 'tree-group');
        // Finished subagents pile up: unless asked for, only the ones that
        // matter now are listed, the rest sit behind one row.
        const all = store.openChats.has(s.id) || store.pastKids.has(s.id);
        const live = all ? kids : kids.filter((k) => this.live(w.id, k));
        for (const k of live) sub.append(this.subRow(w.id, k));
        const past = kids.length - live.length;
        if (past) {
          const more = button('show-more sub-more', `${past} earlier ${past > 1 ? 'subagents' : 'subagent'}`);
          more.onclick = () => {
            store.pastKids.add(s.id);
            this.render();
          };
          sub.append(more);
        }
        if (drafting) {
          const row = el('div', 'tree-row sub-row state active draft');
          row.insertAdjacentHTML('beforeend', ICON.botSm);
          row.append(el('span', 'label', 'New subagent'));
          row.title = 'A subagent you are writing the task of';
          sub.append(row);
        }
        group.append(sub);
      }
    }
    if (tops.length > shown) {
      const more = button('show-more', `Show ${tops.length - shown} more`);
      more.onclick = () => {
        store.expanded.add(w.id);
        this.render();
      };
      group.append(more);
    }
    if (!tops.length) group.append(el('div', 'empty-note', 'No chats yet'));
    return group;
  }

  /** Whether a subagent matters now: working, looked at, or waiting. */
  private live(ws: string, k: Session): boolean {
    const store = this.store;
    return !!k.is_busy || store.isCur(ws, k.id) || this.app.pauser.isPaused(k.id) || this.app.prompts.waiting(ws, k.id) || store.unread.has(Store.key(ws, k.id));
  }

  /** Whether a chat shows its subagents: by hand, or while they matter. */
  private unfolded(ws: string, s: Session, kids: Session[]): boolean {
    const store = this.store;
    return !!(kids.length && !store.shutChats.has(s.id) && (store.openChats.has(s.id) || kids.some((k) => this.live(ws, k))));
  }

  private setUnfolded(sid: string, open: boolean): void {
    const store = this.store;
    if (open) {
      store.openChats.add(sid);
      store.shutChats.delete(sid);
    } else {
      store.shutChats.add(sid);
      store.openChats.delete(sid);
      store.pastKids.delete(sid);
    }
    this.render();
  }

  private chatRow(ws: string, s: Session, viewed: string[], kids: Session[], open: boolean): HTMLElement {
    const store = this.store;
    const key = Store.key(ws, s.id);
    const picked = this.app.sel.has(key);
    const b = el('div', 'tree-row chat-row state' + (store.isCur(ws, s.id) ? ' active' : '') + (picked ? ' selected' : ''));
    b.dataset.key = 'c:' + s.id;
    b.dataset.sid = s.id;
    b.setAttribute('aria-selected', String(picked));
    b.tabIndex = -1;
    b.setAttribute('role', 'treeitem');
    if (kids.length) {
      const t = button('twisty' + (open ? ' open' : ''));
      t.title = open ? 'Hide subagents' : 'Show subagents';
      t.innerHTML = ICON.caret;
      t.onclick = (e) => {
        e.stopPropagation();
        this.setUnfolded(s.id, !open);
      };
      b.append(t);
    } else b.append(el('span', 'twisty-space'));
    b.insertAdjacentHTML('beforeend', picked ? ICON.checkBox : ICON.chat);
    // The icon is the grip: dragging it moves the chat in its project.
    const grip = b.lastElementChild as HTMLElement;
    grip.classList.add('grip');
    grip.addEventListener('mousedown', (e) => this.reorderStart(e, ws, s));
    const label = el('span', 'label', s.title || 'New chat');
    label.ondblclick = (e) => {
      e.stopPropagation();
      this.app.rename(ws, s);
    };
    b.append(label);
    b.title = s.title || 'New chat';
    this.app.menu.bind(b, () => this.chatMenu(ws, s));
    if (kids.length) {
      // The count is of the subagents at work; idle ones only show as a total.
      const busy = kids.filter((k) => k.is_busy).length;
      const total = kids.length + (kids.length > 1 ? ' subagents' : ' subagent');
      const c = el('span', 'count' + (busy ? ' live' : ' idle'), busy ? `${busy} running` : String(kids.length));
      c.title = busy ? `${busy} of ${total} running` : total + ', none running';
      b.append(c);
    }
    if (this.app.prompts.waiting(ws, s.id)) {
      const w = el('span', 'badge needs', '!');
      w.title = 'Waiting for you: a permission or a question';
      b.append(w);
    }
    if (this.app.pauser.isPaused(s.id)) b.append(Sidebar.pausedBadge());
    const dot = el('span', 'dot' + (s.is_busy ? ' busy' : store.unread.has(key) ? ' unread' : ''));
    if (dot.className !== 'dot') b.append(dot);
    if (viewed.includes(s.id)) {
      const badge = el('span', 'badge', 'TUI');
      badge.title = 'Open in a crush terminal';
      b.append(badge);
    }
    b.append(el('span', 'meta', Fmt.ago(s.updated_at)));
    b.onclick = (e) => this.click(e, ws, s);
    b.addEventListener('mousedown', (e) => this.dragStart(e, ws, s));
    this.middleOpens(b, ws, s.id);
    return b;
  }

  private subRow(ws: string, k: Session): HTMLElement {
    const picked = this.app.sel.has(Store.key(ws, k.id));
    const b = el('div', 'tree-row sub-row state' + (this.store.isCur(ws, k.id) ? ' active' : '') + (picked ? ' selected' : ''));
    b.dataset.key = 's:' + k.id;
    b.dataset.sid = k.id;
    b.tabIndex = -1;
    b.setAttribute('role', 'treeitem');
    b.setAttribute('aria-selected', String(picked));
    b.insertAdjacentHTML('beforeend', picked ? ICON.checkBox : ICON.botSm);
    const label = el('span', 'label', k.title || 'Subagent');
    label.ondblclick = (e) => {
      e.stopPropagation();
      e.preventDefault();
      this.app.rename(ws, k);
    };
    b.append(label);
    b.title = k.title || 'Subagent';
    this.app.menu.bind(b, () => this.subMenu(ws, k));
    if (this.app.pauser.isPaused(k.id)) b.append(Sidebar.pausedBadge());
    if (k.is_busy) b.append(el('span', 'spinner'));
    b.onclick = (e) => this.click(e, ws, k);
    b.addEventListener('mousedown', (e) => this.dragStart(e, ws, k));
    this.middleOpens(b, ws, k.id);
    return b;
  }

  // ---- Selecting chats -------------------------------------------------

  /** The chats and subagents shown, in tree order, as "ws/sid". */
  private chatKeys(): string[] {
    const out: string[] = [];
    for (const r of document.querySelectorAll<HTMLElement>('#projects .chat-row, #projects .sub-row')) {
      const i = this.index.get(r.dataset.key || '');
      if (i && i.kind !== 'p') out.push(Store.key(i.ws, i.s.id));
    }
    return out;
  }

  private curKey(): string | null {
    const cur = this.store.cur;
    return cur ? Store.key(cur.ws, cur.sid) : null;
  }

  private click(e: MouseEvent, ws: string, s: Session): void {
    if (this.dragJustEnded) {
      this.dragJustEnded = false;
      return;
    }
    const sel = this.app.sel;
    const key = Store.key(ws, s.id);
    if (e.ctrlKey || e.metaKey || sel.mode) {
      // Starting a selection takes the chat you were on along, as file
      // managers do: click A, Ctrl+click B selects both.
      if (!sel.size && !sel.mode) {
        const from = sel.anchor || this.curKey();
        if (from && from !== key && this.chatKeys().includes(from)) sel.set.add(from);
      }
      sel.toggle(key);
      this.render();
      return;
    }
    if (e.shiftKey) {
      sel.range(this.chatKeys(), sel.anchor || this.curKey(), key, false);
      this.render();
      return;
    }
    if (sel.size) this.clearSelection();
    sel.anchor = key;
    this.app.select(ws, s.id);
  }

  /** A middle click opens the chat in a new tab, behind the one shown. */
  private middleOpens(b: HTMLElement, ws: string, sid: string): void {
    b.addEventListener('mousedown', (e) => {
      if (e.button === 1) e.preventDefault(); // No autoscroll.
    });
    b.addEventListener('auxclick', (e) => {
      if (e.button !== 1) return;
      e.preventDefault();
      this.app.tabs.openBehind(ws, sid);
    });
  }

  // ---- Order of the chats in a project --------------------------------------

  /**
   * A project's chats: in the order the user set, if any, with chats not in
   * it (new ones) first, newest first; else newest first.
   */
  private ordered(w: Workspace): Session[] {
    const tops = (this.store.sessions[w.id] || []).filter((s) => !s.parent_session_id).sort((a, b) => b.updated_at - a.updated_at);
    const order = Sidebar.orders()[w.path];
    if (!order?.length) return tops;
    const at = new Map(order.map((sid, i) => [sid, i]));
    const fresh = tops.filter((s) => !at.has(s.id));
    const placed = tops.filter((s) => at.has(s.id)).sort((a, b) => at.get(a.id)! - at.get(b.id)!);
    return [...fresh, ...placed];
  }

  private static orders(): Record<string, string[]> {
    try {
      return (JSON.parse(localStorage.getItem('order') || '{}') as Record<string, string[]>) || {};
    } catch {
      return {};
    }
  }

  private static setOrder(path: string, sids: string[] | null): void {
    const all = Sidebar.orders();
    if (sids) all[path] = sids;
    else delete all[path];
    localStorage.setItem('order', JSON.stringify(all));
  }

  /** Moves a chat before another (or to the end, with null) in its project. */
  move(ws: string, sid: string, before: string | null): void {
    const w = this.store.workspace(ws);
    if (!w || sid === before) return;
    const ids = this.ordered(w).map((s) => s.id).filter((x) => x !== sid);
    const at = before ? ids.indexOf(before) : -1;
    ids.splice(at < 0 ? ids.length : at, 0, sid);
    Sidebar.setOrder(w.path, ids);
    this.render();
  }

  /** Moves a chat one place up or down. */
  private nudge(ws: string, sid: string, dir: number): void {
    const w = this.store.workspace(ws);
    if (!w) return;
    const ids = this.ordered(w).map((s) => s.id);
    const i = ids.indexOf(sid);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    Sidebar.setOrder(w.path, ids);
    this.render();
  }

  /** Dragging a chat's icon: a line shows where it goes, among its project's chats. */
  private reorderStart(e: MouseEvent, ws: string, s: Session): void {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const y0 = e.clientY;
    let moving = false;
    let target: { sid: string | null; row: HTMLElement | null } = { sid: null, row: null };
    const clear = (): void => document.querySelectorAll('#projects .drop-before, #projects .drop-after').forEach((x) => x.classList.remove('drop-before', 'drop-after'));
    const move = (ev: MouseEvent): void => {
      if (!moving && Math.abs(ev.clientY - y0) < 4) return;
      if (!moving) {
        moving = true;
        document.body.classList.add('reordering');
      }
      clear();
      const row = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('#projects .chat-row');
      const info = row && this.index.get(row.dataset.key || '');
      if (!row || !info || info.kind !== 'c' || info.ws !== ws) {
        target = { sid: null, row: null };
        return;
      }
      const r = row.getBoundingClientRect();
      const after = ev.clientY > r.top + r.height / 2;
      row.classList.add(after ? 'drop-after' : 'drop-before');
      if (!after) target = { sid: info.s.id, row };
      else {
        // Before the next chat of the project, or last.
        const w = this.store.workspace(ws)!;
        const ids = this.ordered(w).map((x) => x.id);
        target = { sid: ids[ids.indexOf(info.s.id) + 1] ?? null, row };
      }
    };
    const up = (): void => {
      removeEventListener('mousemove', move);
      removeEventListener('mouseup', up);
      document.body.classList.remove('reordering');
      clear();
      if (moving) {
        this.dragJustEnded = true;
        if (target.row) this.move(ws, s.id, target.sid);
      }
    };
    addEventListener('mousemove', move);
    addEventListener('mouseup', up);
  }

  /** Hold the button on a chat and drag over others to select them. */
  private dragStart(e: MouseEvent, ws: string, s: Session): void {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || (e.target as Element).closest('.twisty, input, .grip')) return;
    const startKey = Store.key(ws, s.id);
    const y0 = e.clientY;
    let dragging = false;
    const move = (ev: MouseEvent): void => {
      if (!dragging && Math.abs(ev.clientY - y0) < 6) return;
      if (!dragging) {
        dragging = true;
        document.body.classList.add('drag-select');
      }
      const row = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('#projects .chat-row, #projects .sub-row');
      const info = row && this.index.get(row.dataset.key || '');
      if (!info || info.kind === 'p') return;
      this.app.sel.range(this.chatKeys(), startKey, Store.key(info.ws, info.s.id), false);
      this.app.sel.anchor = startKey;
      this.render();
    };
    const up = (): void => {
      removeEventListener('mousemove', move);
      removeEventListener('mouseup', up);
      document.body.classList.remove('drag-select');
      if (dragging) this.dragJustEnded = true;
    };
    addEventListener('mousemove', move);
    addEventListener('mouseup', up);
  }

  /** Alt+Shift+↑/↓: moves the open chat in its project. */
  nudgeCurrent(dir: number): void {
    const cur = this.store.cur;
    if (cur && !Store.isChild(cur.sid) && this.store.sessionOf(cur.ws, cur.sid)) this.nudge(cur.ws, cur.sid, dir);
  }

  clearSelection(): boolean {
    if (!this.app.sel.clear()) return false;
    this.render();
    return true;
  }

  private renderSelbar(): void {
    const ui = this.app.ui;
    const sel = this.app.sel;
    // Drop chats that went away.
    for (const k of [...sel.set]) {
      const [ws = '', sid = ''] = k.split('/');
      if (!this.store.sessionOf(ws, sid)) sel.set.delete(k);
    }
    ui.selbar.hidden = !sel.size && !sel.mode;
    if (ui.selbar.hidden) return;
    ui.selcount.textContent = sel.size ? `${sel.size} selected` : 'Tap chats to select';
    ui.seldelete.disabled = !sel.size;
  }

  async deleteSelected(): Promise<void> {
    const sel = this.app.sel;
    const picked: { ws: string; s: Session }[] = [];
    for (const k of sel.set) {
      const [ws = '', sid = ''] = k.split('/');
      const s = this.store.sessionOf(ws, sid);
      if (s) picked.push({ ws, s });
    }
    if (!picked.length) return;
    const kids = picked.filter((x) => x.s.parent_session_id).length;
    const names = picked.slice(0, 4).map((x) => '“' + (x.s.title || 'New chat') + '”').join(', ') + (picked.length > 4 ? ` and ${picked.length - 4} more` : '');
    const what = kids === picked.length ? 'subagent chat' : kids ? 'item' : 'chat';
    const yes = await this.app.dialogs.confirm({
      title: picked.length === 1 ? `Delete this ${what}?` : `Delete ${picked.length} ${what}s?`,
      text: `${names} will be deleted with all their messages. This cannot be undone.`,
      ok: picked.length === 1 ? 'Delete' : `Delete ${picked.length}`,
      icon: 'del',
      danger: true,
    });
    if (!yes) return;
    let failed = 0;
    for (const { ws, s } of picked) {
      try {
        await this.app.api.delete(Api.session(ws, s.id));
        this.app.forget(ws, s.id);
      } catch {
        failed++;
      }
    }
    sel.clear();
    this.app.afterClose();
    this.render();
    Toaster.show(failed ? `${picked.length - failed} deleted, ${failed} failed` : `${picked.length} deleted`, !!failed);
  }

  static pausedBadge(): HTMLElement {
    const b = el('span', 'badge paused', 'Paused');
    b.title = 'Paused: resume it from its menu or its page';
    return b;
  }

  toggleFold(w: Workspace): void {
    const f = this.store.folded;
    if (f.has(w.path)) f.delete(w.path);
    else f.add(w.path);
    this.store.saveFolded();
    this.render();
  }

  // ---- Menus -----------------------------------------------------------

  private selectToggle(key: string): MenuEntry {
    const sel = this.app.sel;
    return {
      icon: 'selectIcon',
      label: sel.has(key) ? 'Unselect' : 'Select',
      kbd: 'Ctrl+click',
      run: () => {
        sel.toggle(key);
        sel.mode = matchMedia('(hover: none)').matches && sel.size > 0;
        this.render();
      },
    };
  }

  chatMenu(ws: string, s: Session): MenuEntry[] {
    const key = Store.key(ws, s.id);
    if (this.app.sel.size > 1 && this.app.sel.has(key)) return this.selectionMenu();
    const app = this.app;
    const items: MenuEntry[] = [
      { icon: 'open', label: 'Open', kbd: 'Enter', run: () => app.select(ws, s.id) },
      {
        icon: 'open', label: 'Open in new tab',
        run: () => {
          app.tabs.openNew();
          app.select(ws, s.id);
        },
      },
      ...(SidePane.fits() ? [{ icon: 'split' as const, label: 'Open beside', run: () => app.side.show(ws, s.id) }] : []),
      { icon: 'edit', label: 'Rename…', kbd: 'F2', run: () => app.rename(ws, s) },
      {
        icon: 'tune', label: 'Switch model…', kbd: 'Alt+M',
        run: () => {
          if (!app.store.isCur(ws, s.id)) app.select(ws, s.id);
          setTimeout(() => void app.models.open(), 0);
        },
      },
      {
        icon: 'compress', label: 'Compact (summarize)',
        run: () => app.api.post(Api.session(ws, s.id) + '/command', { kind: 'builtin', id: 'compact' })
          .then(() => Toaster.show('Compacting…'), (e: Error) => Toaster.show(e.message, true)),
      },
      { icon: 'file', label: 'Files changed…', run: () => void app.files.open(ws, s.id) },
      { icon: 'bot', label: 'New subagent…', run: () => app.newSub.open(ws, s.id) },
    ];
    if (app.pauser.isPaused(s.id)) items.push({ icon: 'play', label: 'Resume', run: () => void app.pauser.resume(ws, s.id) });
    else if (app.pauser.canPause(ws, s.id)) items.push({ icon: 'pause', label: 'Pause (resume later)', run: () => void app.pauser.pause(ws, s.id) });
    if (app.stopper.running(ws, s.id).length) {
      items.push({
        icon: 'stop', label: app.store.busyTree(ws, s.id).length > 1 ? 'Stop the agent and its subagents' : 'Stop', kbd: 'Esc Esc',
        run: () => void app.stopper.stopAll(ws, s.id),
      });
    }
    items.push('-', this.selectToggle(key));
    items.push({ icon: 'chevDown', label: 'Move up', kbd: 'Alt+Shift+↑', run: () => this.nudge(ws, s.id, -1) });
    items.push({ icon: 'chevDown', label: 'Move down', kbd: 'Alt+Shift+↓', run: () => this.nudge(ws, s.id, 1) });
    items.push({ icon: 'link', label: 'Copy link', run: () => app.router.copy(ws, s.id) });
    items.push({ icon: 'open', label: 'Open in a browser tab', run: () => window.open(app.router.link(ws, s.id), '_blank', 'noopener') });
    items.push({ icon: 'copy', label: 'Copy title', run: () => Clipboard.copy(s.title || '') });
    items.push({ icon: 'del', label: 'Delete chat…', kbd: 'Del', danger: true, run: () => void app.deleteSession(ws, s) });
    return items;
  }

  subMenu(ws: string, k: Session): MenuEntry[] {
    const key = Store.key(ws, k.id);
    if (this.app.sel.size > 1 && this.app.sel.has(key)) return this.selectionMenu();
    const app = this.app;
    const items: MenuEntry[] = [{ icon: 'open', label: 'Watch', kbd: 'Enter', run: () => app.select(ws, k.id) }];
    if (app.pauser.isPaused(k.id)) items.push({ icon: 'play', label: 'Resume', run: () => void app.pauser.resume(ws, k.id) });
    else if (app.pauser.canPause(ws, k.id)) items.push({ icon: 'pause', label: 'Pause (resume later)', run: () => void app.pauser.pause(ws, k.id) });
    if (app.store.busyTree(ws, k.id).length) items.push({ icon: 'stop', label: 'Stop this subagent', run: () => void app.stopper.stopAll(ws, k.id) });
    items.push({ icon: 'edit', label: 'Rename…', kbd: 'F2', run: () => app.rename(ws, k) });
    items.push('-', this.selectToggle(key));
    items.push({ icon: 'link', label: 'Copy link', run: () => app.router.copy(ws, k.id) });
    items.push({ icon: 'copy', label: 'Copy title', run: () => Clipboard.copy(k.title || '') });
    items.push({ icon: 'del', label: 'Delete subagent chat…', kbd: 'Del', danger: true, run: () => void app.deleteSession(ws, k) });
    return items;
  }

  private selectionMenu(): MenuEntry[] {
    return [
      { icon: 'del', label: `Delete ${this.app.sel.size} selected…`, kbd: 'Del', danger: true, run: () => void this.deleteSelected() },
      { icon: 'close', label: 'Clear selection', kbd: 'Esc', run: () => this.clearSelection() },
    ];
  }

  private projectMenu(w: Workspace): MenuEntry[] {
    const folded = this.store.folded.has(w.path);
    return [
      { icon: 'edit', label: 'New chat', kbd: 'Alt+N', run: () => void this.app.newSession(w.id) },
      { icon: 'open', label: 'Open project page', run: () => this.app.projects.open(w.id) },
      { icon: 'open', label: folded ? 'Unfold' : 'Fold', kbd: folded ? '→' : '←', run: () => this.toggleFold(w) },
      '-',
      { icon: 'link', label: 'Copy link', run: () => this.app.router.copy(w.id, ProjectView.SID) },
      { icon: 'copy', label: 'Copy path', run: () => Clipboard.copy(w.path) },
      ...(Sidebar.orders()[w.path] ? [{ icon: 'tune' as const, label: 'Sort chats by recent activity', run: () => {
        Sidebar.setOrder(w.path, null);
        this.render();
      } }] : []),
      { icon: 'tune', label: 'Project health…', run: () => this.app.health.open(w.id) },
      { icon: 'plan', label: 'Saved plans…', run: () => void this.app.plans.open(w.id) },
      '-',
      ...this.app.modes.entries(w.id),
    ];
  }

  private menuFor(info: TreeInfo): MenuEntry[] {
    if (info.kind === 'p') return this.projectMenu(info.w);
    if (info.kind === 'c') return this.chatMenu(info.ws, info.s);
    return this.subMenu(info.ws, info.s);
  }

  // ---- Keyboard ----------------------------------------------------------

  /** Moves to the previous or next chat of the tree, and opens it. */
  step(dir: number): void {
    const rows = [...document.querySelectorAll<HTMLElement>('#projects .chat-row, #projects .sub-row')];
    if (!rows.length) return;
    const cur = this.store.cur;
    const curKey = cur && (Store.isChild(cur.sid) ? 's:' : 'c:') + cur.sid;
    let i = rows.findIndex((r) => r.dataset.key === curKey);
    i = i < 0 ? (dir > 0 ? 0 : rows.length - 1) : Math.max(0, Math.min(rows.length - 1, i + dir));
    const info = this.index.get(rows[i]?.dataset.key || '');
    if (info && info.kind !== 'p' && !this.store.isCur(info.ws, info.s.id)) this.app.select(info.ws, info.s.id, false);
  }

  /** Puts the keyboard in the tree. */
  focus(): void {
    if (Ui.narrow()) this.app.ui.setDrawer(true);
    this.app.ui.app.classList.remove('sidebar-hidden');
    (document.querySelector<HTMLElement>('#projects .tree-row.active') || document.querySelector<HTMLElement>('#projects .tree-row'))?.focus();
  }

  private onKey(e: KeyboardEvent): void {
    const target = e.target as Element;
    const row = target.closest<HTMLElement>('.tree-row');
    if (!row || target.closest('input')) return;
    const projects = this.app.ui.projects;
    const rows = [...projects.querySelectorAll<HTMLElement>('.tree-row')];
    const i = rows.indexOf(row);
    const info = this.index.get(row.dataset.key || '');
    if (!info) return;
    const sel = this.app.sel;
    const focus = (r: HTMLElement | null | undefined): void => {
      if (!r) return;
      r.focus();
      r.scrollIntoView({ block: 'nearest' });
    };
    const byKey = (k: string): HTMLElement | null => projects.querySelector<HTMLElement>(`.tree-row[data-key="${CSS.escape(k)}"]`);
    const chatKey = info.kind !== 'p' ? Store.key(info.ws, info.s.id) : null;
    const done = (): void => {
      e.preventDefault();
      e.stopPropagation();
    };

    if (e.shiftKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      const step = e.key === 'ArrowDown' ? 1 : -1;
      let j = i + step;
      while (rows[j] && !rows[j]!.matches('.chat-row, .sub-row')) j += step;
      const next = this.index.get(rows[j]?.dataset.key || '');
      if (next && next.kind !== 'p') {
        if (!sel.anchor && chatKey) sel.anchor = chatKey;
        sel.range(this.chatKeys(), sel.anchor, Store.key(next.ws, next.s.id), false);
        const k = rows[j]!.dataset.key || '';
        this.render();
        focus(byKey(k));
      }
      return done();
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 'a') {
      const ws = info.kind === 'p' ? info.w.id : info.ws;
      for (const s of this.store.sessions[ws] || []) if (!s.parent_session_id) sel.set.add(Store.key(ws, s.id));
      for (const r of projects.querySelectorAll<HTMLElement>('.sub-row')) {
        const i2 = this.index.get(r.dataset.key || '');
        if (i2 && i2.kind === 's' && i2.ws === ws) sel.set.add(Store.key(ws, i2.s.id));
      }
      this.render();
      return done();
    }
    switch (e.key) {
      case 'ArrowDown': focus(rows[i + 1]); break;
      case 'ArrowUp': focus(rows[i - 1]); break;
      case 'Home': focus(rows[0]); break;
      case 'End': focus(rows[rows.length - 1]); break;
      case 'ArrowRight':
        if (info.kind === 'p' && info.folded) this.toggleFold(info.w);
        else if (info.kind === 'c' && info.kids && !info.open) this.setUnfolded(info.s.id, true);
        else focus(rows[i + 1]);
        break;
      case 'ArrowLeft':
        if (info.kind === 'p') {
          if (!info.folded) this.toggleFold(info.w);
        } else if (info.kind === 'c') {
          if (info.open) this.setUnfolded(info.s.id, false);
          else focus(byKey('p:' + info.ws));
        } else focus(byKey('c:' + info.parent));
        break;
      case ' ':
        if (chatKey) {
          sel.toggle(chatKey);
          this.render();
        } else if (info.kind === 'p') this.toggleFold(info.w);
        break;
      case 'Enter':
        if (info.kind === 'p') this.toggleFold(info.w);
        else {
          this.app.select(info.ws, info.s.id);
          if (!Store.isChild(info.s.id)) this.app.ui.input.focus();
        }
        break;
      case 'F2':
        if (info.kind !== 'p') this.app.rename(info.ws, info.s);
        break;
      case 'Delete':
      case 'Backspace':
        if (sel.size && (!chatKey || sel.has(chatKey) || sel.size > 1)) void this.deleteSelected();
        else if (info.kind !== 'p') void this.app.deleteSession(info.ws, info.s);
        break;
      case 'ContextMenu':
        this.app.menu.at(row, this.menuFor(info));
        break;
      default:
        if (e.key === 'F10' && e.shiftKey) {
          this.app.menu.at(row, this.menuFor(info));
          break;
        }
        return;
    }
    done();
  }
}
