import { el } from './dom';
import { ICON } from './icons';
import type { MashApp } from './app';
import type { Todo } from './types';

/**
 * TodoStrip shows the agent's to-do list for the open chat under the top
 * bar: how far it is, and what it does now; a tap unfolds the whole list
 * over the chat.
 */
export class TodoStrip {
  private expanded = false;
  private last = '';

  constructor(private readonly app: MashApp) {
    app.ui.todos.addEventListener('click', (e) => {
      // Inside the unfolded list, a click (to select text) keeps it open.
      if ((e.target as Element).closest('.todos-list')) return;
      this.toggle(!this.expanded);
    });
    // A click elsewhere or Esc folds it back.
    document.addEventListener('pointerdown', (e) => {
      if (this.expanded && !app.ui.todos.contains(e.target as Node)) this.toggle(false);
    });
    // First, and only that: the same Esc must not count towards stopping
    // the agent.
    addEventListener('keydown', (e) => {
      if (!this.expanded || e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.toggle(false);
    }, true);
  }

  private toggle(open: boolean): void {
    this.expanded = open;
    this.last = '';
    this.render();
  }

  render(): void {
    const box = this.app.ui.todos;
    const todos: Todo[] = this.app.store.current()?.todos || [];
    const key = JSON.stringify([todos, this.expanded]);
    if (key === this.last) return;
    this.last = key;
    box.replaceChildren();
    const done = todos.filter((t) => t.status === 'completed').length;
    // A finished list says nothing more once the agent moved on.
    box.hidden = !todos.length || (done === todos.length && !this.app.store.current()?.is_busy && !this.expanded);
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
    box.append(head);
    box.title = this.expanded ? 'Hide the list' : 'Show the whole list';
    if (!this.expanded) return;
    const list = el('ol', 'todos-list');
    for (const t of todos) list.append(el('li', 'todo ' + t.status, t.status === 'in_progress' ? t.active_form || t.content : t.content));
    box.append(list);
  }
}
