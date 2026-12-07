import { button, el, parseJSON, sleep } from './dom';
import { ICON, type IconName } from './icons';
import type { MashApp } from './app';
import { Toaster } from './toast';
import type { Message, Proc, ProcAction } from './types';

/** A bash call, as far as matching it to a process goes. */
interface Call {
  id: string;
  /** Session that made it. */
  sid: string;
  /** Earliest a process it started can have begun, in ms. */
  t0: number;
  /** Program names the command may run. */
  words: Set<string>;
}

/**
 * ProcControls gives each running bash call suspend, resume and stop
 * buttons. Crush runs each command as its own process group; mash lists
 * those of the open project, and they are matched to the chat's bash calls
 * by start time and command name.
 *
 * Crush does not say which chat started a process, so the calls of the
 * project's other chats, seen in live events, are matched too: a process
 * goes to the one call across the project that fits it best, and a chat
 * only shows buttons for its own.
 *
 * Crush's shell runs scripts inside crush: their loops and builtins have no
 * process, only the programs they start, one after another. An action
 * applies to the call's current processes, looked up again when they ended
 * meanwhile; stopping keeps killing what the call starts for a few seconds,
 * so a loop runs out instead of carrying on.
 */
export class ProcControls {
  private procs: Proc[] = [];
  private byCall = new Map<string, Proc[]>();
  /** Call id -> until when what it starts is killed. */
  private readonly stopping = new Map<string, number>();
  /** Recent bash calls of the project's other chats, by id. */
  private others = new Map<string, Call>();
  private othersWs = '';

  constructor(private readonly app: MashApp) {
    setInterval(() => {
      if (!app.store.cur || document.visibilityState !== 'visible') return;
      if (app.stopper.running().length || this.procs.length) void this.load();
    }, 2000);
  }

  /** Forgets the processes shown, for another chat. */
  reset(): void {
    this.procs = [];
    this.byCall = new Map();
    const ws = this.app.store.cur?.ws || '';
    if (ws !== this.othersWs) {
      this.others = new Map();
      this.othersWs = ws;
    }
    // The chat now open is no longer another one.
    for (const [id, c] of this.others) if (this.app.store.isCur(ws, c.sid)) this.others.delete(id);
    setTimeout(() => void this.load(), 500);
  }

  async load(): Promise<void> {
    const cur = this.app.store.cur;
    if (!cur?.ws) return;
    const ws = cur.ws;
    try {
      const l = await this.app.api.get<Proc[]>(`/api/ws/${ws}/procs`);
      if (this.app.store.cur?.ws !== ws) return;
      this.procs = l;
    } catch {
      this.procs = [];
    }
    this.attribute();
    for (const [id, until] of this.stopping) {
      const ps = this.byCall.get(id);
      if (until > Date.now() && ps?.length) void this.signal(ws, ps, 'stop');
    }
  }

  /** The bash calls in a message. */
  private static calls(m: Message): Call[] {
    const t0 = (m.created_at < 1e12 ? m.created_at * 1000 : m.created_at) - 2000;
    const out: Call[] = [];
    for (const p of m.parts || []) {
      if (p.type !== 'tool_call' || p.data.name !== 'bash') continue;
      const input = parseJSON<{ command?: string }>(p.data.input) || {};
      const words = new Set(String(input.command || '').split(/[^\w./+@-]+/).filter(Boolean).map((w) => w.split('/').pop() || w));
      out.push({ id: p.data.id, sid: m.session_id, t0, words });
    }
    return out;
  }

  /** Learns the bash calls of a message from another chat of the project. */
  noteOther(m: Message): void {
    const ws = this.app.store.cur?.ws || '';
    if (ws !== this.othersWs) {
      this.others = new Map();
      this.othersWs = ws;
    }
    for (const c of ProcControls.calls(m)) this.others.set(c.id, c);
    // Commands run for hours at most; keep the newest few hundred calls.
    if (this.others.size > 300) {
      const old = [...this.others.values()].sort((a, b) => a.t0 - b.t0).slice(0, this.others.size - 300);
      for (const c of old) this.others.delete(c.id);
    }
  }

  /** Matches each process to the latest bash call that could have started it. */
  private attribute(): void {
    const own = new Set<string>();
    const calls: Call[] = [];
    for (const m of this.app.store.msgs.values()) {
      for (const c of ProcControls.calls(m)) {
        own.add(c.id);
        calls.push(c);
      }
    }
    for (const c of this.others.values()) if (!own.has(c.id)) calls.push(c);
    calls.sort((a, b) => b.t0 - a.t0);
    const map = new Map<string, Proc[]>();
    for (const pr of this.procs) {
      const names = pr.argv.slice(0, 3).map((a) => a.split('/').pop() || a);
      const c = calls.find((x) => x.t0 <= pr.start && names.some((n) => x.words.has(n)));
      // Another chat's, or nobody's: no buttons here.
      if (!c || !own.has(c.id)) continue;
      const list = map.get(c.id) || [];
      list.push(pr);
      map.set(c.id, list);
    }
    this.byCall = map;
    for (const node of document.querySelectorAll<HTMLElement>('#messages .tool[data-call]')) this.fill(node, node.dataset.call || '');
  }

  /** Puts the buttons for a call's processes in its row. */
  fill(node: HTMLElement, id: string): void {
    const ctl = node.querySelector(':scope > summary .t-ctl');
    if (!ctl) return;
    const ps = this.byCall.get(id) || [];
    const suspended = ps.some((p) => p.suspended);
    ctl.replaceChildren();
    node.classList.toggle('suspended', suspended);
    if (!ps.length) return;
    const desc = ps.map((p) => `${p.argv.join(' ').slice(0, 80)} (pid ${p.pid}${p.count > 1 ? `, ${p.count} processes` : ''})`).join('\n');
    if (suspended) ctl.append(el('span', 't-badge', 'suspended'));
    const btn = (icon: IconName, label: string, action: ProcAction, cls = ''): HTMLButtonElement => {
      const b = button('icon-btn small ' + cls);
      b.innerHTML = ICON[icon];
      b.title = label + '\n' + desc;
      b.setAttribute('aria-label', label);
      b.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        void this.act(id, action);
      };
      return b;
    };
    ctl.append(suspended ? btn('play', 'Resume', 'resume') : btn('pause', 'Suspend', 'suspend'), btn('stop', 'Stop this command', 'stop', 'danger'));
  }

  private signal(ws: string, ps: Proc[], action: ProcAction): Promise<PromiseSettledResult<unknown>[]> {
    return Promise.allSettled(ps.map((p) => this.app.api.post(`/api/ws/${ws}/procs/${p.pid}`, { action })));
  }

  private async act(id: string, action: ProcAction): Promise<void> {
    const cur = this.app.store.cur;
    if (!cur) return;
    if (action === 'stop') this.stopping.set(id, Date.now() + 5000);
    let bad: PromiseRejectedResult | undefined;
    for (let i = 0; i < 3; i++) {
      const ps = this.byCall.get(id) || [];
      if (!ps.length) {
        bad = undefined;
        break;
      }
      const res = await this.signal(cur.ws, ps, action);
      bad = res.find((r): r is PromiseRejectedResult => r.status === 'rejected');
      if (!bad) break;
      await this.load(); // It moved on to its next program: catch that one.
    }
    if (bad && action !== 'stop') Toaster.show((bad.reason as Error).message, true);
    else Toaster.show({ suspend: 'Suspended.', resume: 'Resumed.', stop: 'Stopped the command.' }[action]);
    setTimeout(() => void this.load(), 200);
    if (action === 'stop') void this.sweep();
  }

  private async sweep(): Promise<void> {
    while (this.app.store.cur && [...this.stopping.values()].some((t) => t > Date.now())) {
      await sleep(300);
      await this.load();
    }
    this.stopping.clear();
    setTimeout(() => void this.load(), 1000);
  }
}
