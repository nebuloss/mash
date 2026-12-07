import { Api } from './api';
import { el } from './dom';
import { ICON } from './icons';
import type { MashApp } from './app';
import { MessageRenderer } from './messages';
import { Store, SUBAGENT_TOOLS } from './store';
import type { Message, Session } from './types';

/**
 * Subagents keeps the subagent cards in the chat current: their state,
 * and what each one is doing right now. Crush's session list leaves
 * subagents out, so their sessions are read one by one.
 */
export class Subagents {
  constructor(private readonly app: MashApp) {
    // Crush does not always say when a subagent ends: read the ones shown
    // as working again now and then.
    setInterval(() => {
      const cur = app.store.cur;
      if (!cur || document.visibilityState !== 'visible') return;
      for (const k of app.store.children.values()) if (k.is_busy) void app.refreshSession(cur.ws, k.id);
    }, 5000);
  }

  private get store(): Store {
    return this.app.store;
  }

  /** Reads a subagent's session, once, unless it failed a while ago. */
  async fetch(sid: string): Promise<void> {
    const store = this.store;
    if (!store.cur || store.fetchedChild.has(sid)) return;
    store.fetchedChild.add(sid);
    const ws = store.cur.ws;
    try {
      const s = await this.app.api.get<Session>(Api.session(ws, sid));
      store.children.set(sid, s);
      if (store.cur?.ws !== ws) return;
      this.update(sid);
      this.app.sidebar.render();
      if (store.cur.sid === sid) this.app.renderChatState();
    } catch {
      // Gone (deleted) or crush is busy: try again later, not every render.
      setTimeout(() => store.fetchedChild.delete(sid), 30000);
    }
  }

  /** The subagents a chat's messages started. */
  learn(list: Message[]): void {
    for (const m of list) for (const p of m.parts || []) if (p.type === 'tool_call' && SUBAGENT_TOOLS.has(p.data.name)) void this.fetch(Store.childId(m, p.data));
  }

  private session(sid: string): Session | undefined {
    const s = this.store.cur ? this.store.sessionOf(this.store.cur.ws, sid) : undefined;
    if (!s) void this.fetch(sid);
    return s;
  }

  /** Fills a card from what is known of its subagent. */
  fill(box: HTMLElement): void {
    const sid = box.dataset.child || '';
    const s = this.session(sid);
    const chip = box.querySelector('.sub-chip')!;
    const busy = !s || !!s.is_busy;
    chip.className = 'sub-chip' + (busy ? '' : ' done');
    chip.replaceChildren();
    if (!s) chip.append(el('span', 'spinner'), document.createTextNode('Starting'));
    else if (s.is_busy) chip.append(el('span', 'spinner'), document.createTextNode('Working'));
    else {
      chip.innerHTML = ICON.ok;
      chip.append(document.createTextNode('Done'));
    }
    (box.querySelector('.linear') as HTMLElement).hidden = !busy;

    const act = box.querySelector('.sub-act') as HTMLElement;
    const a = this.store.activity.get(sid);
    act.replaceChildren();
    if (a && s?.is_busy) {
      if (a.tool) act.append(el('b', null, a.tool), el('span', null, a.arg || ''));
      else if (a.text) act.append(el('span', null, a.text));
    }
    act.hidden = !act.childElementCount;
    if (s?.is_busy && !a) void this.fetchActivity(sid);
  }

  update(sid: string): void {
    const box = document.querySelector<HTMLElement>(`.sub[data-child="${CSS.escape(sid)}"]`);
    if (box) this.fill(box);
  }

  /** Notes what a subagent message shows it doing. */
  note(sid: string, msg: Message): void {
    if (msg.role !== 'assistant') return;
    const parts = msg.parts || [];
    const call = [...parts].reverse().find((p) => p.type === 'tool_call');
    if (call && call.type === 'tool_call') {
      this.store.activity.set(sid, { tool: call.data.name, arg: MessageRenderer.toolArg(call.data.name, call.data.input) });
      return;
    }
    const text = parts.map((p) => (p.type === 'text' ? p.data.text : '')).join('').trim();
    if (text) this.store.activity.set(sid, { text: (text.split('\n').filter(Boolean).pop() || '').slice(0, 200) });
  }

  /** A subagent already working when the chat opened: read it once. */
  private async fetchActivity(sid: string): Promise<void> {
    const store = this.store;
    if (store.fetchedActivity.has(sid) || !store.cur) return;
    store.fetchedActivity.add(sid);
    const ws = store.cur.ws;
    try {
      const list = await this.app.api.get<Message[]>(Api.session(ws, sid) + '/messages');
      for (const msg of list) this.note(sid, msg);
      if (store.cur?.ws === ws) this.update(sid);
    } catch {
      /* It may have ended meanwhile. */
    }
  }
}
