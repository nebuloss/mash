import { button, el } from './dom';
import type { MashApp } from './app';
import { Fmt } from './format';
import { ICON } from './icons';
import type { Session } from './types';

/**
 * ProjectView is a project's own page: its chats, newest first, a way to
 * start one by just writing, and its health. It opens as a chat would,
 * under a chat id that is no session's.
 */
export class ProjectView {
  static readonly SID = '@project';
  /** The overview of every project, at "/": no project's. */
  static readonly HOME = '@home';

  constructor(private readonly app: MashApp) {
    this.inPage(app.ui.home, () => this.openHome());
  }

  static is(sid: string): boolean {
    return sid === ProjectView.SID;
  }

  static isHome(sid: string): boolean {
    return sid === ProjectView.HOME;
  }

  /** Whether the overview of every project is shown. */
  home(): boolean {
    return ProjectView.isHome(this.app.store.cur?.sid || '');
  }

  /** Whether a page of this view, not a chat, is shown. */
  page(): boolean {
    return this.home() || !!this.current();
  }

  openHome(closeDrawer = true): void {
    this.app.select('', ProjectView.HOME, closeDrawer);
  }

  /** The project shown, if the page shows one. */
  current(): string | null {
    const cur = this.app.store.cur;
    return cur && ProjectView.is(cur.sid) ? cur.ws : null;
  }

  open(ws: string, closeDrawer = true): void {
    this.app.select(ws, ProjectView.SID, closeDrawer);
  }

  titles(): { title: string; sub: string } | null {
    if (this.home()) {
      const store = this.app.store;
      const n = store.workspaces.length;
      const busy = store.workspaces.reduce((a, w) => a + (store.sessions[w.id] || []).filter((s) => s.is_busy).length, 0);
      return { title: 'All projects', sub: `${n} project${n === 1 ? '' : 's'}` + (busy ? ` · ${busy} working` : '') };
    }
    const ws = this.current();
    if (!ws) return null;
    const w = this.app.store.workspace(ws);
    return { title: Fmt.base(w?.path), sub: w?.path || '' };
  }

  /** The overview: a card per project, with its latest chats. */
  homeNode(): HTMLElement {
    const app = this.app;
    const store = app.store;
    const box = el('div', 'project-view home-view');
    if (!store.workspaces.length) {
      box.append(el('p', 'project-none', store.running ? 'No project open. Start crush in a project on the machine.' : 'No crush is running. Start crush in a project on the machine; it shows up here by itself.'));
      return box;
    }
    const latest = (ws: string): number => Math.max(0, ...(store.sessions[ws] || []).map((s) => s.updated_at));
    const ws = [...store.workspaces].sort((a, b) => latest(b.id) - latest(a.id));
    const grid = el('div', 'home-grid');
    for (const w of ws) {
      const chats = (store.sessions[w.id] || []).filter((s) => !s.parent_session_id).sort((a, b) => b.updated_at - a.updated_at);
      const busy = chats.filter((s) => s.is_busy).length;
      const card = el('section', 'home-card' + (busy ? ' busy' : ''));
      const head = el('a', 'home-head') as HTMLAnchorElement;
      head.href = app.router.path(w.id, ProjectView.SID);
      head.title = 'Open ' + w.path;
      const go = this.go;
      this.inPage(head, () => go(w.id, ProjectView.SID));
      head.innerHTML = ICON.folder;
      const names = el('span', 'home-names');
      const meta = [`${chats.length} chat${chats.length === 1 ? '' : 's'}`];
      if (busy) meta.push(`${busy} working`);
      if (chats[0]) meta.push('active ' + Fmt.ago(chats[0].updated_at));
      names.append(el('span', 'label', Fmt.base(w.path)), el('span', 'meta', w.path), el('span', 'meta', meta.join(' · ')));
      head.append(names);
      const add = button('icon-btn', '');
      add.innerHTML = ICON.plus;
      add.title = 'New chat in ' + Fmt.base(w.path);
      add.onclick = () => void app.newSession(w.id);
      const top = el('div', 'home-top');
      top.append(head, add);
      card.append(top);
      const list = el('div', 'project-chats');
      for (const s of chats.slice(0, 4)) list.append(this.chatRow(w.id, s));
      if (chats.length > 4) {
        const more = el('a', 'home-more', `All ${chats.length} chats`) as HTMLAnchorElement;
        more.href = head.href;
        this.inPage(more, () => go(w.id, ProjectView.SID));
        list.append(more);
      }
      if (!chats.length) list.append(el('p', 'project-none', 'No chats yet.'));
      card.append(list);
      grid.append(card);
    }
    box.append(grid);
    if (this.withSystem) box.append(this.app.system.node(null));
    return box;
  }

  /** A plain click stays in the page; others open a tab, as links do. */
  private inPage(a: HTMLElement, go: () => void): void {
    a.onclick = (e) => {
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      go();
    };
  }

  private chatRow(ws: string, s: Session): HTMLElement {
    const app = this.app;
    const row = el('a', 'project-chat' + (s.is_busy ? ' busy' : '')) as HTMLAnchorElement;
    row.href = app.router.path(ws, s.id);
    const go = this.go;
    this.inPage(row, () => go(ws, s.id));
    row.innerHTML = ICON.chat;
    const kids = [...app.store.children.values()].filter((k) => k.parent_session_id === s.id).length;
    const meta = [Fmt.ago(s.updated_at)];
    if (kids) meta.push(`${kids} subagent${kids === 1 ? '' : 's'}`);
    if (s.cost) meta.push('$' + s.cost.toFixed(2));
    if (s.is_busy) meta.unshift('working');
    if (app.pauser.isPaused(s.id)) meta.unshift('paused');
    row.append(el('span', 'label', s.title || 'Untitled'), el('span', 'meta', meta.join(' · ')));
    return row;
  }

  /** The page: its chats, and what can be done in the project. */
  node(): HTMLElement | null {
    const cur = this.app.store.cur;
    return cur ? this.nodeFor(cur.ws, cur.sid) : null;
  }

  /** Where links in the page open: the main view, or the pane beside it. */
  private go: (ws: string, sid: string) => void = (ws, sid) => this.app.select(ws, sid);
  /** The system panel is one element: only the main view has it. */
  private withSystem = true;

  /**
   * The page of a view, the overview or a project's, for the main view
   * or, with open and no system panel, for the pane beside it.
   */
  nodeFor(ws: string, sid: string, open?: (ws: string, sid: string) => void): HTMLElement | null {
    const before = { go: this.go, sys: this.withSystem };
    if (open) {
      this.go = open;
      this.withSystem = false;
    }
    try {
      if (ProjectView.isHome(sid)) return this.homeNode();
      return ProjectView.is(sid) ? this.projectNode(ws) : null;
    } finally {
      this.go = before.go;
      this.withSystem = before.sys;
    }
  }

  private projectNode(ws: string): HTMLElement | null {
    if (!ws) return null;
    const app = this.app;
    const store = app.store;
    const box = el('div', 'project-view');
    const head = el('div', 'project-actions');
    const add = button('text-btn primary', '');
    add.innerHTML = ICON.plus + '<span>New chat</span>';
    add.onclick = () => void app.newSession(ws);
    const health = button('text-btn', '');
    health.innerHTML = ICON.tune + '<span>Project health</span>';
    health.onclick = () => app.health.open(ws);
    const link = button('text-btn', '');
    link.innerHTML = ICON.link + '<span>Copy link</span>';
    link.onclick = () => app.router.copy(ws, ProjectView.SID);
    const plans = button('text-btn', '');
    plans.innerHTML = ICON.plan + '<span>Saved plans</span>';
    plans.onclick = () => void app.plans.open(ws);
    head.append(add, health, plans, link);
    box.append(head);
    const chats = (store.sessions[ws] || []).filter((s) => !s.parent_session_id).sort((a, b) => b.updated_at - a.updated_at);
    if (!chats.length) {
      box.append(el('p', 'project-none', 'No chats yet. Write below to start one.'));
      if (this.withSystem) box.append(app.system.node(ws));
      return box;
    }
    const list = el('div', 'project-chats');
    for (const s of chats) list.append(this.chatRow(ws, s));
    box.append(list);
    if (this.withSystem) box.append(app.system.node(ws));
    return box;
  }
}
