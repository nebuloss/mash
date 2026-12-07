import { Api } from './api';
import type { MashApp } from './app';
import { Store } from './store';
import { Toaster } from './toast';
import type { Pause } from './types';

/**
 * Pauser pauses a chat instead of stopping it for good. Crush has no pause:
 * mash stops the chat's turn and those of its busy subagents, then holds
 * them, stopping any turn that starts there, until the user resumes. A
 * resumed chat is told to carry on where it stopped; a paused subagent is
 * resumed by its parent. Sending a message to a paused chat resumes it
 * with that message.
 */
export class Pauser {
  private readonly paused = new Map<string, Pause>();

  constructor(private readonly app: MashApp) {}

  /** The paused chats, as the server keeps them. */
  setAll(list: Pause[] | undefined): void {
    this.paused.clear();
    for (const p of list || []) this.paused.set(p.sid, p);
    const app = this.app;
    app.sidebar.render();
    if (app.store.cur) app.renderChatState();
  }

  get(sid: string): Pause | undefined {
    return this.paused.get(sid);
  }

  isPaused(sid: string): boolean {
    return this.paused.has(sid);
  }

  /** Whether a chat has something to pause: its turn or a subagent's. */
  canPause(ws: string, sid: string): boolean {
    return !this.isPaused(sid) && this.app.store.busyTree(ws, sid).length > 0;
  }

  /** How a subagent is known to its parent: its title, and its label. */
  private nameOf(sid: string): string {
    const k = this.app.store.children.get(sid);
    const call = this.app.store.findCall(sid.split('$$')[1] || '');
    let label = '';
    try {
      label = call ? (JSON.parse(call.input) as { label?: string }).label || '' : '';
    } catch {
      /* No label. */
    }
    const title = k?.title || 'untitled';
    return label ? `"${title}" (dispatched with label "${label}")` : `"${title}"`;
  }

  async pause(ws: string, sid: string): Promise<void> {
    const store = this.app.store;
    const kids = store.busyTree(ws, sid).filter((x) => x !== sid && Store.isChild(x));
    const child = Store.isChild(sid);
    const body = {
      parent: child ? store.children.get(sid)?.parent_session_id || '' : '',
      name: child ? this.nameOf(sid) : '',
      subagents: kids.map((k) => ({ sid: k, name: this.nameOf(k) })),
    };
    if (child && !body.parent) {
      Toaster.show('Its main chat is not known yet: try again in a moment', true);
      return;
    }
    try {
      await this.app.api.post(Api.session(ws, sid) + '/pause', body);
      Toaster.show(kids.length ? `Paused, with ${kids.length} subagent${kids.length === 1 ? '' : 's'}` : 'Paused');
    } catch (e) {
      Toaster.show('Could not pause: ' + (e as Error).message, true);
    }
    for (const t of [700, 2500]) setTimeout(() => [sid, ...kids].forEach((id) => void this.app.refreshSession(ws, id)), t);
  }

  /** Resumes a chat, with what the user adds, or quietly for a message to follow. */
  async resume(ws: string, sid: string, text = '', quiet = false): Promise<boolean> {
    try {
      await this.app.api.post(Api.session(ws, sid) + '/resume', { text, quiet });
      if (!quiet) Toaster.show(Store.isChild(sid) ? 'Resuming: its main agent tells it to go on' : 'Resumed');
      return true;
    } catch (e) {
      Toaster.show('Could not resume: ' + (e as Error).message, true);
      return false;
    }
  }

  /** A short "paused 3m ago" for rows. */
  static ago(p: Pause): string {
    const s = Math.max(0, (Date.now() - p.at) / 1000);
    return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)}m ago` : `${Math.floor(s / 3600)}h ago`;
  }
}
