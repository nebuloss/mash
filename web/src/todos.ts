import { el } from './dom';
import { ICON } from './icons';
import type { MashApp } from './app';
import type { Todo } from './types';

/** Past this many pixels, a press on the top bar is a drag, not a tap. */
const DRAG = 8;

/**
 * TodoStrip shows the agent's to-do list for the open chat as part of the
 * top bar: folded, how far it is and what it does now; unfolded, the whole
 * list, the bar growing down and the chat making room. A tap folds or
 * unfolds it, and so does dragging the top bar down or up, as on a phone.
 */
export class TodoStrip {
  private expanded = false;
  private last = '';
  private drawer: HTMLElement | null = null;
  /** A drag just ended: the click it makes is not a tap. */
  private dragged = false;

  constructor(private readonly app: MashApp) {
    const box = app.ui.todos;
    box.addEventListener('click', (e) => {
      if (this.dragged) return;
      // Inside the unfolded list, a click (to select text) keeps it open.
      if ((e.target as Element).closest('.todos-drawer')) return;
      this.toggle(!this.expanded);
    });
    // The same Esc must not count towards stopping the agent: first, and
    // only that.
    addEventListener('keydown', (e) => {
      if (!this.expanded || e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.toggle(false);
    }, true);
    const bar = box.previousElementSibling as HTMLElement | null;
    if (bar) this.draggable(bar);
    this.draggable(box);
  }

  private toggle(open: boolean): void {
    this.expanded = open;
    this.last = '';
    this.render();
  }

  /** The list's full height, as tall as half the screen at most. */
  private full(): number {
    const ol = this.drawer?.firstElementChild as HTMLElement | null;
    return ol ? Math.min(ol.scrollHeight, innerHeight * 0.5) : 0;
  }

  /** Pulling the top bar down unfolds the list with the finger; up folds it. */
  private draggable(target: HTMLElement): void {
    target.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !this.drawer || this.app.ui.todos.hidden) return;
      // Not from the list itself, which scrolls.
      if ((e.target as Element).closest('.todos-drawer')) return;
      const y0 = e.clientY;
      const from = this.expanded ? this.full() : 0;
      let moving = false;
      const move = (ev: PointerEvent): void => {
        const dy = ev.clientY - y0;
        if (!moving && Math.abs(dy) < DRAG) return;
        if (!moving) {
          moving = true;
          this.drawer?.classList.add('dragging');
        }
        ev.preventDefault();
        const h = Math.max(0, Math.min(this.full(), from + dy));
        if (this.drawer) this.drawer.style.height = h + 'px';
      };
      const up = (ev: PointerEvent): void => {
        removeEventListener('pointermove', move);
        removeEventListener('pointerup', up);
        removeEventListener('pointercancel', up);
        if (!moving) return;
        this.drawer?.classList.remove('dragging');
        // Past a third of the way, it goes the rest of it.
        const h = from + (ev.clientY - y0);
        const open = this.expanded ? h > this.full() * 0.66 : h > this.full() * 0.33;
        // The click this release makes, on the title or the list, is not one.
        this.dragged = true;
        const swallow = (c: Event): void => {
          c.stopPropagation();
          c.preventDefault();
        };
        addEventListener('click', swallow, { capture: true, once: true });
        setTimeout(() => {
          this.dragged = false;
          removeEventListener('click', swallow, { capture: true });
        }, 0);
        this.toggle(open);
      };
      addEventListener('pointermove', move, { passive: false });
      addEventListener('pointerup', up);
      addEventListener('pointercancel', up);
    });
  }

  render(): void {
    const box = this.app.ui.todos;
    const todos: Todo[] = this.app.store.current()?.todos || [];
    const key = JSON.stringify([todos, this.expanded]);
    if (key === this.last) return;
    this.last = key;
    box.replaceChildren();
    this.drawer = null;
    const done = todos.filter((t) => t.status === 'completed').length;
    // A finished list says nothing more once the agent moved on.
    box.hidden = !todos.length || (done === todos.length && !this.app.store.current()?.is_busy && !this.expanded);
    box.classList.toggle('open', this.expanded);
    if (box.hidden) return;
    const now = todos.find((t) => t.status === 'in_progress');
    const head = el('div', 'todos-head');
    head.insertAdjacentHTML('beforeend', ICON.assignment);
    head.append(el('span', 'todos-count', `${done}/${todos.length}`));
    const bar = el('span', 'todos-bar');
    const fill = el('span');
    fill.style.width = `${(100 * done) / todos.length}%`;
    bar.append(fill);
    head.append(bar, el('span', 'todos-now', now ? now.active_form || now.content : done === todos.length ? 'All done' : 'Next: ' + (todos.find((t) => t.status === 'pending')?.content || '')));
    head.insertAdjacentHTML('beforeend', this.expanded ? ICON.chevDown : ICON.chevRight);
    box.title = this.expanded ? 'Fold the list (or drag up)' : 'The whole list (or drag the top bar down)';
    // The list is always there, folded to nothing, so a drag can show it
    // bit by bit.
    const drawer = el('div', 'todos-drawer');
    const list = el('ol', 'todos-list');
    for (const t of todos) list.append(el('li', 'todo ' + t.status, t.status === 'in_progress' ? t.active_form || t.content : t.content));
    drawer.append(list);
    box.append(head, drawer, el('div', 'todos-grip'));
    this.drawer = drawer;
    drawer.style.height = '0px';
    if (this.expanded) requestAnimationFrame(() => (drawer.style.height = this.full() + 'px'));
  }
}
