import { el } from './dom';
import { ICON, type IconName } from './icons';
import type { Ui } from './ui';

export interface ConfirmOptions {
  title: string;
  text: string;
  ok: string;
  icon?: IconName;
  danger?: boolean;
}

export interface Field {
  id: string;
  label: string;
  hint?: string;
  required?: boolean;
  value?: string;
}

/** Dialogs shows Material dialogs: confirmations, fields to fill, help. */
export class Dialogs {
  private pendingCancel: (() => void) | null = null;
  private fieldsDone: ((vals: Record<string, string>) => void) | null = null;

  constructor(private readonly ui: Ui) {
    ui.argsCancel.onclick = () => this.close();
    ui.argsDialog.addEventListener('submit', (e) => {
      e.preventDefault();
      const vals: Record<string, string> = {};
      for (const i of ui.argsFields.querySelectorAll('input')) vals[i.name] = i.value;
      const done = this.fieldsDone;
      this.close();
      done?.(vals);
    });
    ui.dialogScrim.addEventListener('click', (e) => {
      if (e.target === ui.dialogScrim) this.close();
    });
    ui.helpClose.onclick = () => this.close();
  }

  isOpen(): boolean {
    return !this.ui.dialogScrim.hidden;
  }

  show(id: string): void {
    this.ui.dialogScrim.hidden = false;
    for (const d of this.ui.dialogScrim.children) (d as HTMLElement).hidden = d.id !== id;
  }

  close(): void {
    this.ui.dialogScrim.hidden = true;
    const c = this.pendingCancel;
    this.pendingCancel = null;
    if (c && !this.ui.confirmDialog.hidden) c();
  }

  /** A confirmation in place of the browser's confirm(); true when confirmed. */
  confirm(o: ConfirmOptions): Promise<boolean> {
    const ui = this.ui;
    return new Promise((resolve) => {
      ui.confirmTitle.textContent = o.title;
      ui.confirmText.textContent = o.text;
      ui.confirmIcon.innerHTML = o.icon ? ICON[o.icon] : '';
      ui.confirmIcon.hidden = !o.icon;
      const okBtn = ui.confirmOk;
      const cancelBtn = ui.confirmCancel;
      okBtn.textContent = o.ok;
      okBtn.classList.toggle('danger', !!o.danger);
      ui.confirmDialog.classList.toggle('danger', !!o.danger);
      let settled = false;
      const done = (v: boolean): void => {
        if (settled) return;
        settled = true;
        okBtn.onclick = cancelBtn.onclick = null;
        document.removeEventListener('keydown', onKey, true);
        // Clear the cancel hook first: close() would otherwise call it and
        // turn a confirmation into a cancel.
        this.pendingCancel = null;
        this.close();
        resolve(v);
      };
      // The keys stay in the dialog: arrows and Tab move between the two
      // buttons, Enter presses the focused one, Esc cancels.
      const onKey = (e: KeyboardEvent): void => {
        const other = document.activeElement === okBtn ? cancelBtn : okBtn;
        if (e.key === 'Escape') done(false);
        else if (e.key === 'Enter' || e.key === ' ') done(document.activeElement !== cancelBtn);
        else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Tab'].includes(e.key)) other.focus();
        else return;
        e.preventDefault();
        e.stopPropagation();
      };
      okBtn.onclick = () => done(true);
      cancelBtn.onclick = () => done(false);
      document.addEventListener('keydown', onKey, true);
      this.pendingCancel = () => done(false);
      this.show('confirm-dialog');
      okBtn.focus(); // Del then Enter deletes.
    });
  }

  /** Asks for some fields; done gets their values by id. */
  askFields(title: string, desc: string, fields: Field[], done: (vals: Record<string, string>) => void): void {
    const ui = this.ui;
    ui.argsTitle.textContent = title;
    ui.argsDesc.textContent = desc;
    ui.argsDesc.hidden = !desc;
    ui.argsFields.replaceChildren();
    for (const f of fields) {
      const wrap = el('div', 'field-outlined');
      const lab = el('label', null, f.label + (f.required ? ' *' : ''));
      const inp = el('input');
      inp.name = f.id;
      inp.value = f.value || '';
      inp.required = !!f.required;
      inp.id = 'arg-' + f.id;
      lab.htmlFor = inp.id;
      wrap.append(lab, inp);
      if (f.hint) wrap.append(el('div', 'hint', f.hint));
      ui.argsFields.append(wrap);
    }
    this.fieldsDone = done;
    this.show('args-dialog');
    const first = ui.argsFields.querySelector('input');
    if (first) {
      first.focus();
      first.select();
    }
  }

  /** The keyboard shortcuts, by group. */
  help(groups: [string, [string, string][]][]): void {
    const box = this.ui.helpBody;
    box.replaceChildren();
    for (const [group, rows] of groups) {
      box.append(el('div', 'help-group', group));
      for (const [keys, what] of rows) {
        const r = el('div', 'help-row');
        const k = el('div', 'help-keys');
        for (const part of keys.split('  ')) k.append(el('kbd', null, part));
        r.append(k, el('div', 'help-what', what));
        box.append(r);
      }
    }
    this.show('help-dialog');
    this.ui.helpClose.focus();
  }
}
