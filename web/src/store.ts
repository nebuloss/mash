import { Saved } from './dom';
import type { ChatModel, Command, Message, Provider, Session, ToolCall, ToolResult, Workspace } from './types';

/** Tools that start a subagent; its session id is "<message id>$$<call id>". */
export const SUBAGENT_TOOLS = new Set(['agent', 'agent_dispatch']);

/** The chat open in the page. */
export interface Current {
  ws: string;
  sid: string;
}

/** What a subagent is doing now: its last tool call, or its last line. */
export interface Activity {
  tool?: string;
  arg?: string;
  text?: string;
}

/**
 * Store keeps what the page knows: the open projects, their chats and
 * subagents, the open chat's messages, and the page's own choices.
 */
export class Store {
  workspaces: Workspace[] = [];
  /** Per project, what each crush terminal shows: client id -> session id. */
  views: Record<string, Record<string, string>> = {};
  /** Per project, its chats. */
  sessions: Record<string, Session[]> = {};
  /** Subagent sessions, which crush's session list leaves out. */
  readonly children = new Map<string, Session>();
  /** Subagents asked for already, so a missing one is not asked every render. */
  readonly fetchedChild = new Set<string>();
  /** Whether a crush server runs at all. */
  running = false;
  connected = false;
  cur: Current | null = null;
  /** The open chat's messages, by id. */
  readonly msgs = new Map<string, Message>();
  /** The open chat's tool results, by tool call id. */
  readonly results = new Map<string, ToolResult>();
  /** Chats with news since last looked at, as "ws/sid". */
  readonly unread = new Set<string>();
  /** Keys of <details> the user opened, kept across re-renders. */
  readonly open = new Set<string>();
  /** Folds the user closed: a running command's live output stays closed. */
  readonly shut = new Set<string>();
  /** Live output of the open chat's running commands, by call id. */
  readonly progress = new Map<string, string>();
  /** Outputs shown in full rather than cut. */
  readonly full = new Set<string>();
  /** Projects showing all their chats. */
  readonly expanded = new Set<string>();
  /** Folded projects, by path, kept in this browser. */
  readonly folded = new Set<string>(JSON.parse(Saved.get('folded') || '[]') as string[]);
  /** Chats whose subagents are unfolded, or folded, by hand. */
  readonly openChats = new Set<string>();
  readonly shutChats = new Set<string>();
  /** Chats listing their finished subagents too. */
  readonly pastKids = new Set<string>();
  readonly activity = new Map<string, Activity>();
  readonly fetchedActivity = new Set<string>();
  /** Per project, the "/" menu and the models, with when they were read. */
  readonly commands = new Map<string, { at: number; list: Command[] }>();
  readonly models = new Map<string, { at: number; list: Provider[] }>();
  /** The open chat's model. */
  model: ChatModel | null = null;

  static key(ws: string, sid: string): string {
    return ws + '/' + sid;
  }

  static isChild(sid: string): boolean {
    return sid.includes('$$');
  }

  static childId(m: Message, call: ToolCall): string {
    return m.id + '$$' + call.id;
  }

  isCur(ws: string, sid: string): boolean {
    return !!this.cur && this.cur.ws === ws && this.cur.sid === sid;
  }

  workspace(id: string): Workspace | undefined {
    return this.workspaces.find((w) => w.id === id);
  }

  sessionOf(ws: string, sid: string): Session | undefined {
    return (this.sessions[ws] || []).find((x) => x.id === sid) || this.children.get(sid);
  }

  current(): Session | null {
    if (!this.cur) return null;
    return this.sessionOf(this.cur.ws, this.cur.sid) || null;
  }

  /** Adds a session to a project's list, or updates it if it is there. */
  upsert(ws: string, s: Session): void {
    const list = this.sessions[ws] || (this.sessions[ws] = []);
    const i = list.findIndex((x) => x.id === s.id);
    if (i >= 0) list[i] = { ...list[i], ...s } as Session;
    else list.push(s);
  }

  /** Stores a session read again, chat or subagent. */
  update(ws: string, s: Session): void {
    if (Store.isChild(s.id)) this.children.set(s.id, { ...this.children.get(s.id), ...s } as Session);
    else this.upsert(ws, s);
  }

  /**
   * Marks a session working or not; true when that changed. Crush's live
   * session events do not say, so the page follows the agent's messages
   * and run_complete, and checks over REST now and then.
   */
  setBusy(ws: string, sid: string, busy: boolean): boolean {
    const s = this.sessionOf(ws, sid);
    if (!s || !!s.is_busy === busy) return false;
    s.is_busy = busy;
    return true;
  }

  /** The projects, those at work first, then by their latest chat. */
  ranked(): Workspace[] {
    const busy = (w: Workspace): number => ((this.sessions[w.id] || []).some((s) => s.is_busy) ? 1 : 0);
    const latest = (w: Workspace): number => Math.max(0, ...(this.sessions[w.id] || []).map((s) => s.updated_at));
    return [...this.workspaces].sort((a, b) => busy(b) - busy(a) || latest(b) - latest(a));
  }

  /** The sessions shown as working in a project, subagents included. */
  busySessions(ws: string): string[] {
    const out = (this.sessions[ws] || []).filter((s) => s.is_busy).map((s) => s.id);
    for (const k of this.children.values()) if (k.is_busy) out.push(k.id);
    return out;
  }

  /** Forgets a deleted session everywhere, with its subagents. */
  forget(ws: string, sid: string): void {
    this.sessions[ws] = (this.sessions[ws] || []).filter((x) => x.id !== sid);
    this.children.delete(sid);
    for (const [cid, c] of this.children) if (c.parent_session_id === sid) this.children.delete(cid);
    if (this.isCur(ws, sid)) {
      this.cur = null;
      this.msgs.clear();
    }
  }

  /** A chat's subagents, oldest first. */
  kids(sid: string): Session[] {
    return [...this.children.values()].filter((k) => k.parent_session_id === sid).sort((a, b) => a.created_at - b.created_at);
  }

  /** The ids of what works under a chat: itself and its subagents, at any depth. */
  busyTree(ws: string, sid: string): string[] {
    const out: string[] = [];
    if (this.sessionOf(ws, sid)?.is_busy) out.push(sid);
    const walk = (parent: string): void => {
      for (const k of this.children.values()) {
        if (k.parent_session_id !== parent) continue;
        if (k.is_busy) out.push(k.id);
        walk(k.id);
      }
    };
    walk(sid);
    return out;
  }

  /** The user and assistant messages, in time order. */
  ordered(): Message[] {
    return [...this.msgs.values()]
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .sort((a, b) => a.created_at - b.created_at || 0);
  }

  /** Remembers the tool results a message carries. */
  indexResults(m: Message): void {
    if (m.role !== 'tool') return;
    for (const p of m.parts || []) if (p.type === 'tool_result') this.results.set(p.data.tool_call_id, p.data);
  }

  /** Replaces the open chat's messages. */
  setMessages(list: Message[]): void {
    this.msgs.clear();
    this.results.clear();
    for (const m of list) {
      this.msgs.set(m.id, m);
      this.indexResults(m);
    }
  }

  /** The message holding a tool call. */
  callOwner(id: string): Message | null {
    for (const m of this.msgs.values()) if (m.role === 'assistant' && (m.parts || []).some((p) => p.type === 'tool_call' && p.data.id === id)) return m;
    return null;
  }

  findCall(id: string): ToolCall | null {
    for (const m of this.msgs.values()) for (const p of m.parts || []) if (p.type === 'tool_call' && p.data.id === id) return p.data;
    return null;
  }

  saveFolded(): void {
    Saved.set('folded', JSON.stringify([...this.folded]));
  }

  /** The text of a message, as markdown. */
  static text(m: Message): string {
    return (m.parts || [])
      .filter((p) => p.type === 'text' && p.data.text)
      .map((p) => (p.type === 'text' ? p.data.text : ''))
      .join('\n\n')
      .trim();
  }

  /** Whether a message is still being written. */
  static streaming(m: Message): boolean {
    return !(m.parts || []).some((p) => p.type === 'finish');
  }

  /** The text the agent wrote in the turn that ends with m. */
  turnText(m: Message): string {
    const list = this.ordered();
    const parts: string[] = [];
    for (let i = list.findIndex((x) => x.id === m.id); i >= 0; i--) {
      const x = list[i];
      if (!x || x.role !== 'assistant') break;
      const t = Store.text(x);
      if (t) parts.unshift(t);
    }
    return parts.join('\n\n');
  }
}
