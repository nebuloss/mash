import { Api } from './api';
import { button, el } from './dom';
import type { MashApp } from './app';
import { Toaster } from './toast';

/**
 * QueueView shows the messages waiting for the agent's turn to end, with
 * "Send now" and "Discard". Crush sends no events about its queue, so it
 * is read while the agent works.
 */
export class QueueView {
  private items: string[] = [];
  private busy = false;

  constructor(private readonly app: MashApp) {
    setInterval(() => {
      const s = app.store.current();
      if (s && (s.is_busy || this.items.length) && document.visibilityState === 'visible') void this.load();
    }, 2000);
  }

  /** Forgets the queue shown, for another chat. */
  reset(): void {
    this.items = [];
    this.render();
  }

  async load(): Promise<void> {
    const store = this.app.store;
    const cur = store.cur;
    if (!cur) return;
    try {
      const q = await this.app.api.get<string[]>(Api.session(cur.ws, cur.sid) + '/queue');
      if (!store.isCur(cur.ws, cur.sid)) return;
      if (JSON.stringify(q) !== JSON.stringify(this.items)) {
        this.items = q;
        this.render();
      }
    } catch {
      /* A subagent or a closed project has no queue. */
    }
  }

  private render(): void {
    const app = this.app;
    const box = app.ui.queued;
    box.replaceChildren();
    box.hidden = !this.items.length;
    if (!this.items.length) return;
    const head = el('div', 'queued-head');
    const n = this.items.length;
    head.append(el('span', 'queued-label', n === 1 ? 'Queued, sent when the agent finishes' : `${n} queued, sent when the agent finishes`));
    const now = button('text-btn primary', 'Send now');
    now.title = 'Stop the agent and send now (Ctrl+Enter)';
    now.disabled = this.busy;
    now.onclick = () => void this.sendNow();
    const drop = button('text-btn', 'Discard');
    drop.disabled = this.busy;
    drop.onclick = () => void this.clear();
    head.append(drop, now);
    box.append(head);
    for (const t of this.items) {
      const m = el('div', 'msg user queued');
      const b = el('div', 'bubble');
      b.append(app.md.node(t));
      m.append(b);
      box.append(m);
    }
    if (app.chat.nearBottom()) app.chat.toBottom();
  }

  /** Stops the agent and sends what was waiting, at once. */
  async sendNow(): Promise<void> {
    const cur = this.app.store.cur;
    if (!cur || this.busy) return;
    this.busy = true;
    this.render();
    Toaster.show('Stopping the agent and sending…');
    try {
      await this.app.api.post(Api.session(cur.ws, cur.sid) + '/queue/send-now');
      this.items = [];
    } catch (e) {
      Toaster.show('Could not send now: ' + (e as Error).message, true);
    } finally {
      this.busy = false;
      this.render();
      void this.load();
    }
  }

  private async clear(): Promise<void> {
    const cur = this.app.store.cur;
    if (!cur) return;
    try {
      await this.app.api.post(Api.session(cur.ws, cur.sid) + '/queue/clear');
      this.reset();
    } catch (e) {
      Toaster.show('Could not discard: ' + (e as Error).message, true);
    }
  }
}
