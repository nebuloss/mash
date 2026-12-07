import { button, el } from './dom';
import { ICON } from './icons';

/**
 * Sheet is a panel over the page for longer lists: a title, a body the
 * caller fills, and ways out (Esc, the close button, a click outside).
 * One is open at a time.
 */
export class Sheet {
  private static current: Sheet | null = null;
  readonly body: HTMLElement;
  private readonly root: HTMLElement;
  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.close();
    }
  };

  constructor(title: string, sub?: string, private readonly onClose?: () => void) {
    Sheet.current?.close();
    Sheet.current = this;
    this.root = el('div', 'sheet-scrim');
    const panel = el('section', 'sheet');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', title);
    const head = el('div', 'sheet-head');
    const t = el('div', 'sheet-title');
    t.append(el('h2', null, title));
    if (sub) t.append(el('div', 'ask-sub', sub));
    const x = button('icon-btn');
    x.innerHTML = ICON.close;
    x.title = 'Close (Esc)';
    x.onclick = () => this.close();
    head.append(t, x);
    this.body = el('div', 'sheet-body');
    panel.append(head, this.body);
    this.root.append(panel);
    this.root.addEventListener('mousedown', (e) => {
      if (e.target === this.root) this.close();
    });
    document.body.append(this.root);
    addEventListener('keydown', this.onKey, true);
    x.focus();
  }

  static closeCurrent(): void {
    Sheet.current?.close();
  }

  static isOpen(): boolean {
    return !!Sheet.current;
  }

  close(): void {
    if (Sheet.current !== this) return;
    Sheet.current = null;
    removeEventListener('keydown', this.onKey, true);
    this.root.remove();
    this.onClose?.();
  }

  get open(): boolean {
    return Sheet.current === this;
  }

  /** Shows a line of text in place of the body, e.g. while loading. */
  note(text: string): void {
    this.body.replaceChildren(el('p', 'sheet-note', text));
  }
}
