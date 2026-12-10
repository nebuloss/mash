import { Api } from './api';
import { button, el } from './dom';
import { ICON, type IconName } from './icons';
import type { MashApp } from './app';
import { Store } from './store';
import { Toaster } from './toast';
import type { Command, CommandKind } from './types';

const KIND: Record<CommandKind, string> = { builtin: 'Chat', custom: 'Your commands', skill: 'Skills (attached to your message)', mcp: 'MCP prompts' };
const KIND_ICON: Record<CommandKind, IconName> = { builtin: 'bolt', custom: 'terminal', skill: 'puzzle', mcp: 'open' };

/** SlashMenu completes "/" commands in the message field. */
export class SlashMenu {
  private items: Command[] = [];
  private sel = 0;
  open = false;

  constructor(private readonly app: MashApp) {}

  /** The "/" menu of a project, read at most once a minute. */
  private async commands(ws: string): Promise<Command[]> {
    const c = this.app.store.commands.get(ws);
    if (c && Date.now() - c.at < 60000) return c.list;
    const list = await this.app.api.get<Command[]>(`/api/ws/${ws}/commands`);
    list.splice(1, 0, { kind: 'builtin', id: 'rename', name: 'rename', description: 'Rename this chat' });
    list.push({ kind: 'builtin', id: 'subagent', name: 'subagent', description: 'Start a subagent from this chat, with a task you write' });
    list.push({ kind: 'builtin', id: 'files', name: 'files', description: 'Files this chat changed, with diffs' });
    list.push({ kind: 'builtin', id: 'plans', name: 'plans', description: 'Plans saved by Plan mode in this project' });
    list.push({ kind: 'builtin', id: 'health', name: 'health', description: 'Language servers and MCP servers of this project' });
    list.splice(2, 0, { kind: 'builtin', id: 'note', name: 'note', description: 'Leave the agent a note for its next turn, without starting one' });
    this.app.store.commands.set(ws, { at: Date.now(), list });
    return list;
  }

  async update(): Promise<void> {
    const input = this.app.ui.input;
    const v = input.value;
    const cur = this.app.store.cur;
    const m = /^\/([\w:.-]*)$/.exec(v);
    if (!m || !cur || Store.isChild(cur.sid)) {
      this.close();
      return;
    }
    let list: Command[];
    try {
      list = await this.commands(cur.ws);
    } catch {
      this.close();
      return;
    }
    if (input.value !== v) return; // Typed on meanwhile.
    const q = (m[1] || '').toLowerCase();
    const score = (c: Command): number => {
      const n = c.name.toLowerCase();
      return n.startsWith(q) ? 0 : n.includes(q) ? 1 : (c.description || '').toLowerCase().includes(q) ? 2 : 9;
    };
    this.items = list.filter((c) => score(c) < 9).sort((a, b) => score(a) - score(b));
    this.sel = 0;
    this.open = true;
    this.render();
  }

  /** Opens the menu as if "/" were typed. */
  start(): void {
    this.app.ui.input.focus();
    this.app.ui.input.value = '/';
    void this.update();
  }

  private render(): void {
    const box = this.app.ui.slash;
    box.replaceChildren();
    box.hidden = !this.open;
    if (!this.open) return;
    if (!this.items.length) {
      box.append(el('div', 'slash-empty', 'No matching command'));
      return;
    }
    let group = '';
    this.items.forEach((c, i) => {
      if (c.kind !== group) {
        group = c.kind;
        box.append(el('div', 'slash-group', KIND[c.kind] || c.kind));
      }
      const b = button('slash-item' + (i === this.sel ? ' sel' : ''));
      b.setAttribute('role', 'option');
      b.innerHTML = ICON[KIND_ICON[c.kind]] || '';
      const t = el('div', 's-text');
      t.append(el('div', 's-name', '/' + c.name), el('div', 's-desc', c.description || (c.args?.length ? 'asks for ' + c.args.map((a) => a.id).join(', ') : '')));
      b.append(t);
      b.onmousedown = (e) => e.preventDefault(); // Keep the focus in the field.
      b.onclick = () => this.pick(c);
      box.append(b);
    });
    box.querySelector('.slash-item.sel')?.scrollIntoView({ block: 'nearest' });
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    this.render();
  }

  /** Handles a key in the field; true when the menu used it. */
  onKey(e: KeyboardEvent): boolean {
    if (!this.open || !this.items.length) {
      if (this.open && e.key === 'Escape') {
        this.close();
        return true;
      }
      return false;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      this.sel = (this.sel + (e.key === 'ArrowDown' ? 1 : -1) + this.items.length) % this.items.length;
      this.render();
      return true;
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      const c = this.items[this.sel];
      if (c) this.pick(c);
      return true;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      this.close();
      return true;
    }
    return false;
  }

  private pick(c: Command): void {
    const app = this.app;
    this.close();
    app.ui.input.value = '';
    app.composer.autoGrow();
    app.composer.updateSend();
    const cur = app.store.cur;
    if (!cur) return;
    if (c.kind === 'builtin') {
      if (c.id === 'new') void app.newSession(cur.ws);
      else if (c.id === 'model') setTimeout(() => void app.models.open(), 0);
      else if (c.id === 'rename') app.startRename();
      else if (c.id === 'subagent') app.newSub.open(cur.ws, cur.sid);
      else if (c.id === 'files') void app.files.open(cur.ws, cur.sid);
      else if (c.id === 'health') app.health.open(cur.ws);
      else if (c.id === 'compact') app.compactor.open(cur.ws, cur.sid);
      else if (c.id === 'plans') void app.plans.open(cur.ws);
      else if (c.id === 'note') app.dialogs.askFields('/note', 'The agent reads it at the start of its next turn; nothing runs now.', [{ id: 'text', label: 'Note', required: true }], (v) => void app.composer.note(v.text || ''));
      else void this.run(c, {});
      return;
    }
    if (c.kind === 'skill') {
      app.composer.addSkill(c.id, c.name);
      return;
    }
    if (c.args?.length) {
      app.dialogs.askFields(
        `/${c.name}`,
        c.description || '',
        c.args.map((a) => ({ id: a.id, label: a.title || a.id, ...(a.description ? { hint: a.description } : {}), required: !!a.required })),
        (vals) => void this.run(c, vals),
      );
      return;
    }
    void this.run(c, {});
  }

  private async run(c: Command, args: Record<string, string>): Promise<void> {
    const cur = this.app.store.cur;
    if (!cur) return;
    try {
      await this.app.api.post(Api.session(cur.ws, cur.sid) + '/command', { kind: c.kind, id: c.id, client_id: c.client_id, args });
    } catch (e) {
      Toaster.show(`/${c.name} failed: ${(e as Error).message}`, true);
    }
  }
}
