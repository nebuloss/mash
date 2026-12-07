import { el } from './dom';
import { Fmt } from './format';
import type { MashApp } from './app';

/** Header is the top bar: the chat's title, where it runs, and its state. */
export class Header {
  /** Git branch per project, read now and then. */
  private readonly branches = new Map<string, { name: string; at: number }>();

  constructor(private readonly app: MashApp) {
    setInterval(() => {
      const ws = app.store.cur?.ws;
      if (ws && document.visibilityState === 'visible') void this.loadBranch(ws, true);
    }, 30000);
    const ui = app.ui;
    ui.title.onclick = () => app.startRename();
    ui.newchat.onclick = () => {
      const ws = app.store.cur?.ws;
      if (ws) void app.newSession(ws);
    };
    ui.menu.onclick = () => ui.setDrawer(true);
    ui.back.onclick = () => {
      const s = app.store.current();
      if (s?.parent_session_id && app.store.cur) app.select(app.store.cur.ws, s.parent_session_id);
    };
  }

  /** Reads a project's branch, unless read in the last 20s. */
  async loadBranch(ws: string, force = false): Promise<void> {
    const b = this.branches.get(ws);
    if (!force && b && Date.now() - b.at < 20000) return;
    try {
      const r = await this.app.api.get<{ branch?: string }>(`/api/ws/${ws}/git/branch`);
      const name = r.branch || '';
      const changed = this.branches.get(ws)?.name !== name;
      this.branches.set(ws, { name, at: Date.now() });
      if (changed && this.app.store.cur?.ws === ws) this.render();
    } catch {
      /* Not a repository, or crush is gone. */
    }
  }

  /** How full the chat's context is, 0..1, when the model's window is known. */
  private contextUse(): number | null {
    const s = this.app.store.current();
    const win = this.app.store.model?.context_window;
    if (!s || !win) return null;
    const used = (s.prompt_tokens || 0) + (s.completion_tokens || 0);
    return used ? Math.min(1, used / win) : null;
  }

  render(): void {
    const { store, ui } = this.app;
    const s = store.current();
    const w = store.cur ? store.workspace(store.cur.ws) : undefined;
    ui.title.textContent = s ? s.title || 'New Session' : 'mash';
    ui.title.classList.toggle('editable', !!s);
    ui.title.title = s ? (s.title || 'New chat') + ' (click or F2 to rename)' : '';
    this.app.models.renderChip();
    const child = !!s?.parent_session_id;
    ui.back.hidden = !child;
    ui.newchat.hidden = !store.cur;
    ui.menu.classList.toggle('gone', child);
    ui.subtitle.replaceChildren();
    if (child && store.cur) {
      const parent = (store.sessions[store.cur.ws] || []).find((x) => x.id === s?.parent_session_id);
      ui.subtitle.textContent = 'Subagent of ' + (parent?.title || 'the main agent');
    } else if (w) {
      const branch = this.branches.get(w.id)?.name;
      const parts: (string | Node)[] = [w.path];
      if (branch) parts.push(el('span', 'branch', '⎇ ' + branch));
      if (s?.prompt_tokens) parts.push(`${Fmt.tokens(s.prompt_tokens + (s.completion_tokens || 0))} tokens`);
      if (s?.cost) parts.push('$' + (s.cost < 0.01 ? s.cost.toFixed(4) : s.cost.toFixed(2)));
      parts.forEach((p, i) => {
        if (i) ui.subtitle.append('  ·  ');
        ui.subtitle.append(p);
      });
      ui.subtitle.title = w.path + (branch ? ` (${branch})` : '');
      if (store.cur) void this.loadBranch(store.cur.ws);
    }
    const use = child ? null : this.contextUse();
    if (use !== null) {
      const g = el('span', 'ctx-gauge' + (use > 0.85 ? ' full' : use > 0.6 ? ' mid' : ''));
      g.style.setProperty('--use', String(use));
      g.title = `Context ${Math.round(use * 100)}% full` + (use > 0.8 ? ': consider /compact' : '');
      g.append(el('span', 'ctx-num', Math.round(use * 100) + '%'));
      ui.subtitle.append('  ', g);
    }
    this.app.attention.setTitle(s ? `${s.title || 'Session'} · crush` : 'mash');
    ui.status.replaceChildren();
    const mode = store.cur && this.app.modes.chip(store.cur.ws);
    if (mode) ui.status.append(mode);
    if (s?.is_busy) {
      const chip = el('span', 'chip-status');
      chip.append(el('span', 'spinner'), document.createTextNode('Working'));
      ui.status.append(chip);
    }
    ui.busybar.hidden = !s?.is_busy;
  }
}
