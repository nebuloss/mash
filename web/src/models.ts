import { Api } from './api';
import { button, el } from './dom';
import { Fmt } from './format';
import type { MashApp } from './app';
import { Store } from './store';
import { Toaster } from './toast';
import type { ChatModel, Provider } from './types';

/** ModelPicker is the chat's model chip and its popover of models and efforts. */
export class ModelPicker {
  constructor(private readonly app: MashApp) {
    const ui = app.ui;
    ui.model.onclick = (e) => {
      e.stopPropagation();
      void this.open();
    };
    ui.modelPop.addEventListener('keydown', (e) => this.onKey(e));
    addEventListener('click', (e) => {
      if (!(e.target as Element).closest('#model-pop, #model')) this.close();
    });
  }

  isOpen(): boolean {
    return !this.app.ui.modelPop.hidden;
  }

  /** Reads the open chat's model. */
  async load(): Promise<void> {
    const store = this.app.store;
    store.model = null;
    const cur = store.cur;
    if (!cur || Store.isChild(cur.sid)) {
      this.renderChip();
      return;
    }
    try {
      const m = await this.app.api.get<ChatModel>(Api.session(cur.ws, cur.sid) + '/model');
      if (store.isCur(cur.ws, cur.sid)) {
        store.model = m;
        this.app.header.render();
      }
    } catch {
      /* A chat that never ran may have none yet. */
    }
  }

  private static label(m: ChatModel): string {
    return (m.name || m.model || '').split(' · ')[0] + (m.reasoning_effort ? ' · ' + m.reasoning_effort : '');
  }

  renderChip(): void {
    const { store, ui } = this.app;
    const show = !!(store.cur && !Store.isChild(store.cur.sid) && store.model);
    ui.model.hidden = !show;
    this.app.newSub.renderChips();
    if (show && store.model) ui.modelName.textContent = ModelPicker.label(store.model);
  }

  async open(): Promise<void> {
    const { store, ui } = this.app;
    const cur = store.cur;
    if (!cur || Store.isChild(cur.sid)) return;
    if (this.isOpen()) {
      this.close();
      return;
    }
    let list: Provider[];
    try {
      const c = store.models.get(cur.ws);
      list = c && Date.now() - c.at < 60000 ? c.list : await this.app.api.get<Provider[]>(`/api/ws/${cur.ws}/models`);
      store.models.set(cur.ws, { at: Date.now(), list });
    } catch (e) {
      Toaster.show('Could not list models: ' + (e as Error).message, true);
      return;
    }
    const model = store.model;
    const pop = ui.modelPop;
    pop.replaceChildren();
    for (const p of list) {
      if (list.length > 1) pop.append(el('div', 'pop-group', p.name));
      for (const m of p.models) {
        const on = model?.provider === p.id && model.model === m.id;
        const short = m.name.split(' · ')[0] || m.name;
        const row = el('div', 'pop-row' + (on ? ' sel' : ''));
        const name = button('pop-name');
        name.append(el('span', 'pop-check'), el('span', 'pop-label', short));
        name.title = `${m.name}${m.context_window ? ' · ' + Fmt.tokens(m.context_window) + ' context' : ''}`;
        name.onclick = () => void this.apply(p.id, m.id, on ? model?.reasoning_effort || '' : m.default_effort || '');
        row.append(name);
        if (m.efforts?.length) {
          const pills = el('div', 'pills');
          for (const effort of m.efforts) {
            const b = button('pill' + (on && model?.reasoning_effort === effort ? ' sel' : ''), effort);
            b.title = `${short}, ${effort} effort`;
            b.onclick = () => void this.apply(p.id, m.id, effort);
            pills.append(b);
          }
          row.append(pills);
        }
        pop.append(row);
      }
    }
    pop.hidden = false;
    ui.model.classList.add('open');
    (pop.querySelector<HTMLElement>('.pop-row.sel .pill.sel') || pop.querySelector<HTMLElement>('.pop-row.sel .pop-name') || pop.querySelector<HTMLElement>('.pop-name'))?.focus();
  }

  close(): void {
    this.app.ui.modelPop.hidden = true;
    this.app.ui.model.classList.remove('open');
  }

  private onKey(e: KeyboardEvent): void {
    const pop = this.app.ui.modelPop;
    const rows = [...pop.querySelectorAll<HTMLElement>('.pop-row')];
    const active = document.activeElement as HTMLElement | null;
    const row = active?.closest<HTMLElement>('.pop-row');
    if (!row) return;
    const ctrls = [...row.querySelectorAll<HTMLElement>('button')];
    const ci = ctrls.indexOf(active as HTMLElement);
    const ri = rows.indexOf(row);
    const toRow = (j: number): void => {
      const r = rows[(j + rows.length) % rows.length];
      const cs = r ? [...r.querySelectorAll<HTMLElement>('button')] : [];
      (cs[Math.min(ci, cs.length - 1)] || cs[0])?.focus();
    };
    if (e.key === 'ArrowDown') toRow(ri + 1);
    else if (e.key === 'ArrowUp') toRow(ri - 1);
    else if (e.key === 'ArrowRight') ctrls[Math.min(ci + 1, ctrls.length - 1)]?.focus();
    else if (e.key === 'ArrowLeft') ctrls[Math.max(ci - 1, 0)]?.focus();
    else if (e.key === 'Home') toRow(0);
    else if (e.key === 'End') toRow(rows.length - 1);
    else if (e.key === 'Escape') {
      this.close();
      this.app.ui.model.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  }

  private async apply(provider: string, model: string, effort: string): Promise<void> {
    const store = this.app.store;
    const cur = store.cur;
    if (!cur) return;
    this.close();
    try {
      store.model = await this.app.api.post<ChatModel>(Api.session(cur.ws, cur.sid) + '/model', { provider, model, reasoning_effort: effort });
      this.renderChip();
    } catch (e) {
      Toaster.show('Could not switch: ' + (e as Error).message, true);
    }
  }
}
