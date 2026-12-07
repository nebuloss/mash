import { Api } from './api';
import { el } from './dom';
import { ICON } from './icons';
import { Toaster } from './toast';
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
    ui.menu.onclick = () => ui.setDrawer(true);
    ui.back.onclick = () => {
      if (app.newSub.current()) {
        app.newSub.cancel();
        return;
      }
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

  /** How full the context is, and a button to compact the chat. */
  private contextBox(ws: string, sid: string, busy?: boolean): HTMLElement {
    const box = el('div', 'ctx-box');
    const use = this.contextUse();
    if (use !== null) {
      const pct = Math.round(use * 100);
      const g = el('span', 'ctx-gauge' + (use > 0.85 ? ' full' : use > 0.6 ? ' mid' : ''));
      g.style.setProperty('--use', String(use));
      const info = el('span', 'ctx-info');
      info.append(g, el('span', 'ctx-label', `${pct}%`));
      info.title = `Context ${pct}% full (${Fmt.tokens((this.app.store.current()?.prompt_tokens || 0) + (this.app.store.current()?.completion_tokens || 0))} of ${Fmt.tokens(this.app.store.model?.context_window || 0)} tokens)`;
      box.append(info);
    }
    const c = el('button', 'ctx-compact' + (use !== null && use > 0.6 ? ' urge' : ''));
    c.type = 'button';
    c.innerHTML = ICON.compress;
    c.append(el('span', 'ctx-compact-label', 'Compact'));
    c.title = busy ? 'Compact once the agent is done' : 'Compact: summarize the chat so far to free the context';
    c.disabled = !!busy || this.compacting;
    c.onclick = () => void this.compact(ws, sid);
    box.append(c);
    return box;
  }

  private compacting = false;

  private async compact(ws: string, sid: string): Promise<void> {
    if (this.compacting) return;
    this.compacting = true;
    this.render();
    try {
      await this.app.api.post(Api.session(ws, sid) + '/command', { kind: 'builtin', id: 'compact' });
      Toaster.show('Compacting this chat…');
    } catch (e) {
      Toaster.show('Could not compact: ' + (e as Error).message, true);
    } finally {
      this.compacting = false;
      this.render();
    }
  }

  render(): void {
    const { store, ui } = this.app;
    const s = store.current();
    const w = store.cur ? store.workspace(store.cur.ws) : undefined;
    ui.title.textContent = s ? s.title || 'New Session' : 'mash';
    ui.title.classList.toggle('editable', !!s);
    ui.title.title = s ? (s.title || 'New chat') + ' (click or F2 to rename)' : '';
    this.app.models.renderChip();
    this.app.modes.renderChip();
    const child = !!s?.parent_session_id;
    ui.back.hidden = !child;
    ui.menu.classList.toggle('gone', child);
    ui.subtitle.replaceChildren();
    const page = this.app.projects.titles();
    const draft = page || this.app.newSub.titles();
    if (draft) {
      ui.title.textContent = draft.title;
      ui.title.classList.remove('editable');
      ui.title.title = '';
      ui.subtitle.textContent = draft.sub;
      ui.back.hidden = !!page;
      ui.menu.classList.toggle('gone', !page);
      ui.status.replaceChildren();
      ui.busybar.hidden = true;
      this.app.attention.setTitle(draft.title + (page ? ' · mash' : ' · crush'));
      return;
    }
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

    this.app.attention.setTitle(s ? `${s.title || 'Session'} · crush` : 'mash');
    ui.status.replaceChildren();
    if (s && store.cur && !child) ui.status.append(this.contextBox(store.cur.ws, s.id, s.is_busy));
    if (s?.is_busy) {
      const chip = el('span', 'chip-status');
      chip.append(el('span', 'spinner'), document.createTextNode('Working'));
      ui.status.append(chip);
    }
    ui.busybar.hidden = !s?.is_busy;
  }
}
