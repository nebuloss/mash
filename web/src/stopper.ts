import { Api } from './api';
import type { MashApp } from './app';
import { Toaster } from './toast';

/** What runs under a chat, as session ids, plus "shell" for a "!" command. */
export type Running = string[];

/**
 * Stopper stops everything running under a chat: its own turn, its
 * subagents at any depth (crush leaves them running when the chat's turn
 * is cancelled), and a "!" command started from this page.
 */
export class Stopper {
  constructor(private readonly app: MashApp) {}

  running(ws = this.app.store.cur?.ws, sid = this.app.store.cur?.sid): Running {
    if (!ws || !sid) return [];
    const out = this.app.store.busyTree(ws, sid);
    const shell = this.app.composer.shell;
    if (shell && shell.ws === ws && shell.sid === sid) out.push('shell');
    return out;
  }

  /** What the stop button says it stops. */
  title(what: Running): string {
    const cur = this.app.store.cur?.sid;
    const subs = what.filter((x) => x !== 'shell' && x !== cur).length;
    const parts: string[] = [];
    if (what.includes('shell')) parts.push('the shell command');
    if (cur && what.includes(cur)) parts.push('the agent');
    if (subs) parts.push(subs === 1 ? '1 subagent' : `${subs} subagents`);
    return 'Stop ' + (parts.join(', ') || 'the agent') + ' (Esc Esc)';
  }

  stopCurrent(): void {
    const cur = this.app.store.cur;
    if (cur) void this.stopAll(cur.ws, cur.sid);
  }

  async stopAll(ws: string, sid: string): Promise<void> {
    const what = this.running(ws, sid);
    if (!what.length) return;
    const shell = this.app.composer.shell;
    if (what.includes('shell') && shell) shell.abort.abort();
    const ids = what.filter((x) => x !== 'shell');
    const res = await Promise.allSettled(ids.map((id) => this.app.api.post(Api.session(ws, id) + '/cancel')));
    const failed = res.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed) Toaster.show('Could not stop: ' + (failed.reason as Error).message, true);
    else Toaster.show(ids.length > 1 ? `Stopped ${ids.length} agents.` : 'Stopped.');
    // Crush sends no event when a subagent stops: read them again.
    for (const t of [700, 2500, 6000]) setTimeout(() => ids.forEach((id) => void this.app.refreshSession(ws, id)), t);
  }
}
