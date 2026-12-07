import { el } from './dom';
import { Fmt } from './format';
import type { MashApp } from './app';

/** Header is the top bar: the chat's title, where it runs, and its state. */
export class Header {
  constructor(private readonly app: MashApp) {
    const ui = app.ui;
    ui.title.onclick = () => app.startRename();
    ui.menu.onclick = () => ui.setDrawer(true);
    ui.back.onclick = () => {
      const s = app.store.current();
      if (s?.parent_session_id && app.store.cur) app.select(app.store.cur.ws, s.parent_session_id);
    };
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
    ui.menu.classList.toggle('gone', child);
    ui.subtitle.replaceChildren();
    if (child && store.cur) {
      const parent = (store.sessions[store.cur.ws] || []).find((x) => x.id === s?.parent_session_id);
      ui.subtitle.textContent = 'Subagent of ' + (parent?.title || 'the main agent');
    } else if (w) {
      const used = s?.prompt_tokens ? `  ·  ${Fmt.tokens(s.prompt_tokens + (s.completion_tokens || 0))} tokens` : '';
      ui.subtitle.textContent = w.path + used;
      ui.subtitle.title = w.path;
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
