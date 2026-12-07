import { button, el } from './dom';
import { ICON, type IconName } from './icons';

export interface MenuItem {
  icon: IconName;
  label: string;
  kbd?: string;
  danger?: boolean;
  run: () => void;
}

/** A menu entry, or "-" for a separator. */
export type MenuEntry = MenuItem | '-';

/** ContextMenu shows right-click and long-press menus. */
export class ContextMenu {
  private opener: Element | null = null;

  constructor() {
    addEventListener('click', (e) => {
      if (!(e.target as Element).closest('.ctx-menu')) this.close(false);
    });
    addEventListener('scroll', () => this.close(false), true);
  }

  isOpen(): boolean {
    return !!document.querySelector('.ctx-menu');
  }

  /** Opens items' menu on right click, or a long press on touch screens. */
  bind(node: HTMLElement, items: () => MenuEntry[]): void {
    node.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.open(e.clientX, e.clientY, items());
    });
    let t: ReturnType<typeof setTimeout> | null = null;
    node.addEventListener('touchstart', (e) => {
      const p = e.touches[0];
      if (!p) return;
      t = setTimeout(() => {
        t = null;
        this.open(p.clientX, p.clientY, items());
      }, 550);
    }, { passive: true });
    const cancel = (): void => {
      if (t) clearTimeout(t);
      t = null;
    };
    node.addEventListener('touchend', (e) => {
      if (!t && this.isOpen()) e.preventDefault();
      cancel();
    });
    node.addEventListener('touchmove', cancel, { passive: true });
  }

  open(x: number, y: number, items: MenuEntry[]): void {
    this.close(false);
    this.opener = document.activeElement;
    const m = el('div', 'ctx-menu');
    m.setAttribute('role', 'menu');
    for (const it of items) {
      if (it === '-') {
        m.append(el('div', 'ctx-sep'));
        continue;
      }
      const b = button('ctx-item' + (it.danger ? ' danger' : ''));
      b.setAttribute('role', 'menuitem');
      b.innerHTML = ICON[it.icon];
      b.append(el('span', 'ctx-label', it.label));
      if (it.kbd) b.append(el('kbd', null, it.kbd));
      b.onclick = () => {
        this.close(false);
        it.run();
      };
      m.append(b);
    }
    m.addEventListener('keydown', (e) => {
      const all = [...m.querySelectorAll<HTMLElement>('.ctx-item')];
      const i = all.indexOf(document.activeElement as HTMLElement);
      const go = (j: number): void => all[(j + all.length) % all.length]?.focus();
      if (e.key === 'ArrowDown') go(i + 1);
      else if (e.key === 'ArrowUp') go(i - 1);
      else if (e.key === 'Home') go(0);
      else if (e.key === 'End') go(all.length - 1);
      else if (e.key === 'Escape' || e.key === 'Tab') this.close(true);
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
    document.body.append(m);
    const r = m.getBoundingClientRect();
    m.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px';
    m.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + 'px';
    m.querySelector<HTMLElement>('.ctx-item')?.focus();
  }

  /** Opens a menu under an element, for the keyboard. */
  at(node: Element, items: MenuEntry[]): void {
    const r = node.getBoundingClientRect();
    this.open(r.left + Math.min(48, r.width / 3), r.bottom - 4, items);
  }

  close(restore: boolean): void {
    const had = this.isOpen();
    document.querySelectorAll('.ctx-menu').forEach((m) => m.remove());
    if (had && restore && this.opener instanceof HTMLElement && this.opener.isConnected) this.opener.focus();
  }
}
