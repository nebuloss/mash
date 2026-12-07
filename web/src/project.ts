import { button, el } from './dom';
import type { MashApp } from './app';
import { Fmt } from './format';
import { ICON } from './icons';

/**
 * ProjectView is a project's own page: its chats, newest first, a way to
 * start one by just writing, and its health. It opens as a chat would,
 * under a chat id that is no session's.
 */
export class ProjectView {
  static readonly SID = '@project';

  constructor(private readonly app: MashApp) {}

  static is(sid: string): boolean {
    return sid === ProjectView.SID;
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
    const ws = this.current();
    if (!ws) return null;
    const w = this.app.store.workspace(ws);
    return { title: Fmt.base(w?.path), sub: w?.path || '' };
  }

  /** The page: its chats, and what can be done in the project. */
  node(): HTMLElement | null {
    const ws = this.current();
    if (!ws) return null;
    const app = this.app;
    const store = app.store;
    const box = el('div', 'project-view');
    const head = el('div', 'project-actions');
    const add = button('text-btn primary', '');
    add.innerHTML = ICON.plus + '<span>New chat</span>';
    add.onclick = () => void app.newSession(ws);
    const health = button('text-btn', '');
    health.innerHTML = ICON.alert + '<span>Project health</span>';
    health.onclick = () => app.health.open(ws);
    const link = button('text-btn', '');
    link.innerHTML = ICON.link + '<span>Copy link</span>';
    link.onclick = () => app.router.copy(ws, ProjectView.SID);
    head.append(add, health, link);
    box.append(head);
    const chats = (store.sessions[ws] || []).filter((s) => !s.parent_session_id).sort((a, b) => b.updated_at - a.updated_at);
    if (!chats.length) {
      box.append(el('p', 'project-none', 'No chats yet. Write below to start one.'));
      return box;
    }
    const list = el('div', 'project-chats');
    for (const s of chats) {
      const row = el('a', 'project-chat' + (s.is_busy ? ' busy' : ''));
      (row as HTMLAnchorElement).href = app.router.path(ws, s.id);
      row.onclick = (e) => {
        // A plain click stays in the page; others open a tab as links do.
        if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
        e.preventDefault();
        app.select(ws, s.id);
      };
      row.innerHTML = ICON.chat;
      const kids = [...store.children.values()].filter((k) => k.parent_session_id === s.id).length;
      const meta = [Fmt.ago(s.updated_at)];
      if (kids) meta.push(`${kids} subagent${kids === 1 ? '' : 's'}`);
      if (s.cost) meta.push('$' + s.cost.toFixed(2));
      if (s.is_busy) meta.unshift('working');
      row.append(el('span', 'label', s.title || 'Untitled'), el('span', 'meta', meta.join(' · ')));
      list.append(row);
    }
    box.append(list);
    return box;
  }
}
