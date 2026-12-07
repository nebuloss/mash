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
  /** A long press is being held. */
  private pressing = false;
  /** Called once no press is held and no menu is open. */
  private idle: (() => void)[] = [];

  constructor() {
    addEventListener('click', (e) => {
      if (!(e.target as Element).closest('.ctx-menu')) this.close(false);
    });
    addEventListener('scroll', () => this.close(false), true);
  }

  isOpen(): boolean {
    return !!document.querySelector('.ctx-menu');
  }

  /** Whether a press is held or a menu open: what is under it should stay put. */
  busy(): boolean {
    return this.pressing || this.isOpen();
  }

  /** Runs fn once nothing is pressed and no menu is open. */
  whenIdle(fn: () => void): void {
    if (!this.busy()) fn();
    else if (!this.idle.includes(fn)) this.idle.push(fn);
  }

  private settle(): void {
    if (this.busy()) return;
    const fns = this.idle;
    this.idle = [];
    fns.forEach((f) => f());
  }

  /** Opens items' menu on right click, or a long press on touch screens. */
  bind(node: HTMLElement, items: () => MenuEntry[]): void {
    node.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.open(e.clientX, e.clientY, items());
    });
    this.onLongPress(node, (x, y) => this.open(x, y, items()));
  }

  /**
   * Calls fn on a long press (550ms without moving): touch screens, iOS
   * above all, send no contextmenu event for it.
   */
  onLongPress(node: HTMLElement, fn: (x: number, y: number, target: Element) => void): void {
    let t: ReturnType<typeof setTimeout> | null = null;
    let start = { x: 0, y: 0 };
    node.addEventListener('touchstart', (e) => {
      const p = e.touches[0];
      if (!p || e.touches.length > 1) return;
      start = { x: p.clientX, y: p.clientY };
      const target = e.target as Element;
      this.pressing = true;
      t = setTimeout(() => {
        t = null;
        this.pressing = false;
        fn(p.clientX, p.clientY, target);
        navigator.vibrate?.(10);
      }, 550);
    }, { passive: true });
    const cancel = (): void => {
      if (t) clearTimeout(t);
      t = null;
      if (this.pressing) {
        this.pressing = false;
        this.settle();
      }
    };
    node.addEventListener('touchend', (e) => {
      if (!t && this.isOpen()) e.preventDefault();
      cancel();
    });
    node.addEventListener('touchmove', (e) => {
      const p = e.touches[0];
      // A finger wobbles: only a real move cancels.
      if (!p || Math.hypot(p.clientX - start.x, p.clientY - start.y) > 10) cancel();
    }, { passive: true });
    node.addEventListener('touchcancel', cancel, { passive: true });
  }

  /**
   * Opens a menu just above a button, or closes it if that button's menu
   * is the one open: a second click on the button puts it away.
   */
  toggleAbove(anchor: HTMLElement, items: () => MenuEntry[]): void {
    if (this.isOpen() && this.anchor === anchor) {
      this.close(false);
      return;
    }
    const r = anchor.getBoundingClientRect();
    this.open(r.left, r.top, items(), r);
    this.anchor = anchor;
  }

  private anchor: HTMLElement | null = null;

  open(x: number, y: number, items: MenuEntry[], above?: DOMRect): void {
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
    // Above its button, never over it.
    const top = above ? above.top - r.height - 6 : y;
    m.style.top = Math.max(8, Math.min(top, innerHeight - r.height - 8)) + 'px';
    m.querySelector<HTMLElement>('.ctx-item')?.focus();
  }

  /** Opens a menu under an element, for the keyboard. */
  at(node: Element, items: MenuEntry[]): void {
    const r = node.getBoundingClientRect();
    this.open(r.left + Math.min(48, r.width / 3), r.bottom - 4, items);
  }

  close(restore: boolean): void {
    const had = this.isOpen();
    this.anchor = null;
    document.querySelectorAll('.ctx-menu').forEach((m) => m.remove());
    if (had && restore && this.opener instanceof HTMLElement && this.opener.isConnected) this.opener.focus();
    if (had) this.settle();
  }
}
