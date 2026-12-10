import { button, el } from './dom';
import { Fmt } from './format';
import type { MashApp } from './app';
import { Sheet } from './sheet';
import { Toaster } from './toast';

interface PlanInfo {
  name: string;
  title: string;
  at: number;
  size: number;
}

/**
 * Plans lists the plans crush 1.0 saves from Plan mode, in the project's
 * .crush/plans, and shows one, ready to copy or to hand to the agent.
 */
export class Plans {
  constructor(private readonly app: MashApp) {}

  async open(ws: string): Promise<void> {
    const w = this.app.store.workspace(ws);
    const sheet = new Sheet('Saved plans', w ? Fmt.base(w.path) + '/.crush/plans' : '', () => this.app.router.panel(null));
    this.app.router.panel('plans');
    sheet.note('Loading…');
    let list: PlanInfo[];
    try {
      list = await this.app.api.get<PlanInfo[]>(`/api/ws/${ws}/plans`);
    } catch (e) {
      sheet.note('Could not list the plans: ' + (e as Error).message);
      return;
    }
    if (!sheet.open) return;
    if (!list.length) {
      sheet.note('No saved plans yet. A plan the agent finishes in Plan mode is saved here.');
      return;
    }
    sheet.body.replaceChildren(el('p', 'sheet-note', `${list.length} plan${list.length === 1 ? '' : 's'}, newest first`));
    for (const p of list) {
      const d = el('details', 'file-row plan-row');
      const sum = el('summary');
      sum.append(el('span', 'file-path', p.title), el('span', 'file-vers', Fmt.ago(p.at)));
      sum.title = p.name;
      d.append(sum);
      d.ontoggle = () => {
        if (!d.open || d.childElementCount > 1) return;
        void this.show(ws, p, d);
      };
      sheet.body.append(d);
    }
    if (list.length === 1) (sheet.body.querySelector('details') as HTMLDetailsElement).open = true;
  }

  private async show(ws: string, p: PlanInfo, d: HTMLDetailsElement): Promise<void> {
    const wait = el('p', 'sheet-note', 'Loading…');
    d.append(wait);
    let text: string;
    try {
      text = (await this.app.api.get<{ text: string }>(`/api/ws/${ws}/plans/${encodeURIComponent(p.name)}`)).text;
    } catch (e) {
      wait.textContent = 'Could not read it: ' + (e as Error).message;
      return;
    }
    const acts = el('div', 'plan-acts');
    const copy = button('text-btn small', 'Copy');
    copy.onclick = () => void navigator.clipboard?.writeText(text).then(() => Toaster.show('Plan copied'));
    const use = button('text-btn small primary', 'Ask the agent to carry it out');
    use.title = 'Puts a request in the message box; you send it';
    use.onclick = () => {
      Sheet.closeCurrent();
      const input = this.app.ui.input;
      input.value = `Carry out the plan saved in .crush/plans/${p.name}.`;
      this.app.composer.autoGrow();
      this.app.composer.updateSend();
      input.focus();
    };
    acts.append(copy, use);
    // Crush marks its plans with HTML comments: not for reading.
    const shown = text.replace(/^\s*<!--[\s\S]*?-->\s*$/gm, '').trim();
    wait.replaceWith(this.app.md.node(shown, 'md plan-text', true), acts);
  }
}
