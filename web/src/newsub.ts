import { el } from './dom';
import type { MashApp } from './app';
import type { MenuEntry } from './menu';
import { Store } from './store';
import type { Provider } from './types';

/** A subagent being written: shown as a chat under its parent until sent. */
interface Draft {
  ws: string;
  parent: string;
  access: 'read' | 'write';
  /** Empty: the chat's own model. */
  model: string;
  provider: string;
  modelName: string;
}

/** A dispatch asked for, waiting for its subagent to appear. */
interface Waiting {
  ws: string;
  parent: string;
  at: number;
}

const PREFIX = 'new-sub:';

/**
 * NewSubagent lets the user start a subagent the way they start a chat: a
 * "New subagent" entry opens under the chat, empty, and the first message
 * is its task. Crush has no API to start one, so mash asks the chat's
 * agent to dispatch it with agent_dispatch, the task word for word, and
 * opens the subagent once it appears.
 */
export class NewSubagent {
  private draft: Draft | null = null;
  private waiting: Waiting | null = null;
  private models: Provider[] | null = null;

  constructor(private readonly app: MashApp) {
    const ui = app.ui;
    ui.subAccess.onclick = (e) => {
      e.stopPropagation();
      app.menu.toggleAbove(ui.subAccess, () => this.accessMenu());
    };
    ui.subModel.onclick = (e) => {
      e.stopPropagation();
      app.menu.toggleAbove(ui.subModel, () => this.modelMenu());
    };
  }

  static isDraft(sid: string): boolean {
    return sid.startsWith(PREFIX);
  }

  static parentOf(sid: string): string {
    return sid.slice(PREFIX.length);
  }

  /** The draft shown, if the open chat is one. */
  current(): Draft | null {
    const cur = this.app.store.cur;
    return cur && this.draft && NewSubagent.isDraft(cur.sid) && this.draft.ws === cur.ws ? this.draft : null;
  }

  /** Opens a new subagent under a chat. */
  open(ws: string, parent: string): void {
    if (Store.isChild(parent)) return;
    if (this.draft?.ws !== ws || this.draft.parent !== parent) {
      this.draft = { ws, parent, access: 'write', model: '', provider: '', modelName: '' };
    }
    this.app.select(ws, PREFIX + parent);
    this.app.composer.focus();
    void this.loadModels(ws);
  }

  /** Leaves the draft for its chat. */
  cancel(): void {
    const d = this.current();
    this.draft = null;
    if (d) this.app.select(d.ws, d.parent);
  }

  private async loadModels(ws: string): Promise<void> {
    if (this.models) return;
    try {
      this.models = await this.app.api.get<Provider[]>(`/api/ws/${ws}/models`);
    } catch {
      this.models = [];
    }
  }

  /** The draft's options, in the field, where the model chip is for a chat. */
  renderChips(): void {
    const ui = this.app.ui;
    const d = this.current();
    ui.subOpts.hidden = !d;
    if (!d) return;
    ui.subAccess.querySelector('span')!.textContent = d.access === 'write' ? 'Can edit' : 'Read only';
    ui.subModel.querySelector('span')!.textContent = d.modelName || "Chat's model";
  }

  private accessMenu(): MenuEntry[] {
    const d = this.current();
    if (!d) return [];
    const pick = (a: Draft['access']) => () => {
      d.access = a;
      this.renderChips();
    };
    return [
      { icon: d.access === 'write' ? 'checkBox' : 'selectIcon', label: 'Can edit files', run: pick('write') },
      { icon: d.access === 'read' ? 'checkBox' : 'selectIcon', label: 'Read only (looks and runs, no edits)', run: pick('read') },
    ];
  }

  private modelMenu(): MenuEntry[] {
    const d = this.current();
    if (!d) return [];
    const items: MenuEntry[] = [{
      icon: d.model ? 'selectIcon' : 'checkBox', label: "The chat's model",
      run: () => {
        d.model = d.provider = d.modelName = '';
        this.renderChips();
      },
    }];
    for (const p of this.models || []) {
      for (const m of p.models) {
        // Crush's names repeat the id after a " · ".
        const name = (m.name || m.id).split(' · ')[0] || m.id;
        items.push({
          icon: d.model === m.id && d.provider === p.id ? 'checkBox' : 'selectIcon',
          label: (this.models || []).length > 1 ? `${name} (${p.name || p.id})` : name,
          run: () => {
            d.model = m.id;
            d.provider = p.id;
            d.modelName = name;
            this.renderChips();
          },
        });
      }
    }
    return items;
  }

  /** A short label for the subagent, from its task. */
  private static label(task: string): string {
    const words = task.toLowerCase().normalize('NFKD').replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).filter((w) => w.length > 2).slice(0, 3);
    return words.join('-') || 'task';
  }

  /** What the chat's agent is asked: dispatch this, exactly, and nothing else. */
  instruction(task: string, withFiles: boolean): string {
    const d = this.current();
    if (!d) return task;
    const lines = [
      'Start one subagent now with the agent_dispatch tool, set up exactly as below. Do not do the task yourself and do not change it.',
      '',
      `- label: ${NewSubagent.label(task)}`,
      `- access: ${d.access}`,
    ];
    if (d.model) lines.push(`- model: ${d.model}`, `- provider: ${d.provider}`);
    lines.push(
      `- prompt: the text between the markers, word for word${withFiles ? ', followed by the list of files below with their paths' : ''}`,
      '',
      '<<<TASK',
      task,
      'TASK>>>',
      '',
      'Once it is started, say so in one line and end your turn: its report will come back to you.',
    );
    return lines.join('\n');
  }

  /** The draft went to its chat: show the chat, then the subagent when it starts. */
  sent(): void {
    const d = this.current();
    if (!d) return;
    this.draft = null;
    this.waiting = { ws: d.ws, parent: d.parent, at: Date.now() };
    this.app.select(d.ws, d.parent);
  }

  /** A subagent session appeared: open it if it is the one asked for. */
  seen(ws: string, sid: string, parent: string | undefined): void {
    const w = this.waiting;
    if (!w || w.ws !== ws || parent !== w.parent) return;
    if (Date.now() - w.at > 5 * 60_000) {
      this.waiting = null;
      return;
    }
    this.waiting = null;
    // Only if the user still looks at the chat that asked.
    if (this.app.store.isCur(ws, w.parent)) this.app.select(ws, sid);
  }

  /** The empty page of a draft. */
  emptyHTML(): string {
    const d = this.current();
    const parent = d && this.app.store.sessionOf(d.ws, d.parent);
    const p = el('p');
    p.textContent = `Write the task: the agent of "${parent?.title || 'this chat'}" starts a subagent with it, word for word, and gets its report when it is done.`;
    return '<h2>New subagent</h2>' + p.outerHTML + '<p>Choose its model and whether it may edit files next to the field. Esc goes back.</p>';
  }

  /** The draft's title and parent, for the top bar. */
  titles(): { title: string; sub: string } | null {
    const d = this.current();
    if (!d) return null;
    const parent = this.app.store.sessionOf(d.ws, d.parent);
    return { title: 'New subagent', sub: 'Subagent of ' + (parent?.title || 'this chat') };
  }
}
