import type { MashApp } from './app';
import { Clipboard } from './clipboard';
import { Fmt } from './format';
import { NewSubagent } from './newsub';
import { ProjectView } from './project';
import { Store } from './store';
import type { Message } from './types';

/** Where a URL points, as written: names, not yet sessions. */
interface Route {
  project?: string;
  chat?: string;
  /** A subagent, by the call that started it. */
  call?: string;
  msg?: string;
  panel?: 'files' | 'health' | 'plans';
  newSub?: boolean;
}

/** Paths the server keeps for itself: no project is named so in a URL. */
const RESERVED = new Set(['api', 'assets', 'login', 'share', 'healthz', 'favicon.ico', 'icon.svg', 'theme.js', 'sw.js', 'manifest.webmanifest']);

/**
 * Router gives every view its URL: /<project> for a project's page,
 * /<project>/<chat> for a chat and /<project>/<chat>/<call> for one of its
 * subagents, with #m-<message> for a message and ?panel= for a panel.
 * A project is named by its folder, as crush's project ids change when it
 * restarts; chat and call ids last. Back and forward move between views
 * and close panels, and a link opened signed out opens after signing in.
 */
export class Router {
  /** What the page was opened at, until it can be shown. */
  private pending: Route | null = null;
  /** A subagent to open once its chat's messages are read. */
  private wantCall: { ws: string; chat: string; call: string } | null = null;
  /** A message to show once its chat's messages are drawn. */
  private wantMsg: { ws: string; sid: string; msg: string } | null = null;
  /** Set while the page follows its URL, so it does not push it again. */
  private applying = false;
  /** The panel's history step is ours to take back when it closes. */
  private panelStep = false;

  constructor(private readonly app: MashApp) {
    let start = Router.parse(location);
    // A link opened signed out, kept for after signing in.
    const saved = localStorage.getItem('route');
    if (saved) {
      localStorage.removeItem('route');
      if (!start.project) {
        start = Router.parse(new URL(saved, location.origin));
        history.replaceState(null, '', saved);
      }
    }
    if (start.project) {
      this.pending = start;
      setTimeout(() => this.giveUp(), 8000);
    }
    addEventListener('popstate', () => this.follow(Router.parse(location)));
  }

  static parse(l: { pathname: string; hash: string; search: string }): Route {
    const r: Route = {};
    const parts = l.pathname.split('/').filter(Boolean).map((p) => {
      try {
        return decodeURIComponent(p);
      } catch {
        return p;
      }
    });
    [r.project, r.chat, r.call] = parts;
    const h = /^#m-(.+)$/.exec(l.hash);
    if (h?.[1]) r.msg = decodeURIComponent(h[1]);
    const q = new URLSearchParams(l.search);
    const p = q.get('panel');
    if (p === 'files' || p === 'health' || p === 'plans') r.panel = p;
    if (q.get('new') === 'subagent') r.newSub = true;
    return r;
  }

  // ---- Names ---------------------------------------------------------------

  /** Each project's name in URLs: its folder, made unique. */
  private names(): Map<string, string> {
    const out = new Map<string, string>();
    const used = new Set<string>();
    const ws = [...this.app.store.workspaces].sort((a, b) => a.path.localeCompare(b.path));
    for (const w of ws) {
      const base = Fmt.base(w.path) || 'project';
      let name = RESERVED.has(base) ? base + '-project' : base;
      for (let n = 2; used.has(name); n++) name = `${base}-${n}`;
      used.add(name);
      out.set(w.id, name);
    }
    return out;
  }

  private wsNamed(name: string): string | null {
    for (const [id, n] of this.names()) if (n === name) return id;
    return null;
  }

  /** The path of a view: a project's page, a chat, or a subagent. */
  path(ws: string, sid: string): string {
    if (ProjectView.isHome(sid)) return '/';
    const project = '/' + encodeURIComponent(this.names().get(ws) || ws);
    if (ProjectView.is(sid)) return project;
    if (NewSubagent.isDraft(sid)) return project + '/' + encodeURIComponent(NewSubagent.parentOf(sid)) + '?new=subagent';
    if (Store.isChild(sid)) {
      const parent = this.app.store.children.get(sid)?.parent_session_id;
      const call = sid.split('$$')[1] || '';
      if (parent) return project + '/' + encodeURIComponent(parent) + '/' + encodeURIComponent(call);
      return project;
    }
    return project + '/' + encodeURIComponent(sid);
  }

  /** The full link to a view, or to a message in a chat. */
  link(ws: string, sid: string, msg?: string): string {
    return location.origin + this.path(ws, sid) + (msg ? '#m-' + encodeURIComponent(msg) : '');
  }

  copy(ws: string, sid: string, msg?: string): void {
    Clipboard.copy(this.link(ws, sid, msg), 'Link copied');
  }

  /** Keeps the URL for after signing in. */
  rememberForLogin(): void {
    if (location.pathname !== '/') localStorage.setItem('route', location.pathname + location.search + location.hash);
  }

  // ---- Opening what the URL says ------------------------------------------

  /** Whether the page waits to show what it was opened at. */
  waiting(): boolean {
    return !!this.pending;
  }

  /**
   * Shows what the page was opened at once its project's chats are read:
   * true when it did, or gave up and showed something near.
   */
  takePending(): boolean {
    const r = this.pending;
    if (!r?.project) return false;
    const store = this.app.store;
    const ws = this.wsNamed(r.project);
    const allRead = store.workspaces.length > 0 && store.workspaces.every((w) => store.sessions[w.id]);
    if (!ws || !store.sessions[ws]) {
      if (!allRead) return false;
      this.pending = null;
      this.app.toast(`No project "${r.project}" is open in crush right now`, true);
      history.replaceState(null, '', '/');
      return false;
    }
    this.pending = null;
    if (r.chat && !(store.sessions[ws] || []).some((s) => s.id === r.chat)) {
      this.app.toast('That chat is not in ' + r.project + ' any more', true);
      this.show(ws, { project: r.project });
      return true;
    }
    this.show(ws, r);
    return true;
  }

  /** Still waiting long after loading: show it if possible, else the default. */
  private giveUp(): void {
    if (!this.pending || this.takePending()) return;
    if (!this.pending) return;
    this.pending = null;
    this.app.toast('Could not open that link', true);
    history.replaceState(null, '', '/');
    this.app.projects.openHome(false);
  }

  /** Shows a route in a known project, without adding to history. */
  private show(ws: string, r: Route): void {
    const app = this.app;
    this.applying = true;
    try {
      if (!r.chat) {
        if (!ProjectView.is(app.store.cur?.sid || '') || app.store.cur?.ws !== ws) app.projects.open(ws, false);
      } else if (r.newSub) {
        app.newSub.open(ws, r.chat);
      } else if (r.call) {
        const child = [...app.store.children.keys()].find((k) => k.endsWith('$$' + r.call));
        if (child) {
          if (!app.store.isCur(ws, child)) app.select(ws, child, false);
        } else {
          // Its id holds the message that started it: read the chat first.
          this.wantCall = { ws, chat: r.chat, call: r.call };
          if (!app.store.isCur(ws, r.chat)) app.select(ws, r.chat, false);
          else this.messagesRead(app.store.ordered());
        }
      } else if (!app.store.isCur(ws, r.chat)) {
        app.select(ws, r.chat, false);
      }
      const cur = app.store.cur;
      if (r.msg && cur) {
        this.wantMsg = { ws: cur.ws, sid: cur.sid, msg: r.msg };
        if (app.store.msgs.size) this.messagesDrawn();
      }
      if (r.panel && cur) {
        if (r.panel === 'files' && !ProjectView.is(cur.sid)) void app.files.open(cur.ws, cur.sid);
        if (r.panel === 'health') app.health.open(cur.ws);
        if (r.panel === 'plans') void app.plans.open(cur.ws);
      }
    } finally {
      this.applying = false;
    }
  }

  /** Back or forward: show what the URL now says. */
  private follow(r: Route): void {
    this.panelStep = false;
    if (!r.panel) this.app.closeSheet();
    if (!r.project) {
      this.applying = true;
      try {
        if (!this.app.projects.home()) this.app.projects.openHome(false);
      } finally {
        this.applying = false;
      }
      return;
    }
    const ws = this.wsNamed(r.project);
    if (ws) this.show(ws, r);
  }

  /** A chat's messages were read: open the subagent a URL asked for. */
  messagesRead(list: Message[]): void {
    const w = this.wantCall;
    const cur = this.app.store.cur;
    if (!w || !cur || cur.ws !== w.ws || cur.sid !== w.chat) return;
    this.wantCall = null;
    for (const m of list) {
      for (const p of m.parts || []) {
        if (p.type === 'tool_call' && p.data.id === w.call) {
          const sid = Store.childId(m, p.data);
          this.applying = true;
          try {
            this.app.select(w.ws, sid, false);
          } finally {
            this.applying = false;
          }
          return;
        }
      }
    }
    this.app.toast('That subagent is not in this chat', true);
  }

  /** A chat's messages are drawn: go to the message a URL asked for. */
  messagesDrawn(): void {
    const w = this.wantMsg;
    if (!w || !this.app.store.isCur(w.ws, w.sid)) return;
    this.wantMsg = null;
    if (!this.app.chat.reveal(w.msg)) this.app.toast('That message is not in this chat any more', true);
  }

  // ---- Keeping the URL in step ---------------------------------------------

  /** A view opened: the URL follows, as a new step in history. */
  opened(ws: string, sid: string): void {
    if (this.applying || this.pending) return;
    this.panelStep = false;
    const url = this.path(ws, sid);
    if (location.pathname + location.search === url) return;
    history.pushState(null, '', url);
  }

  /** A subagent's parent became known: its URL can say where it is. */
  refresh(): void {
    const cur = this.app.store.cur;
    if (!cur || this.applying || this.pending) return;
    const url = this.path(cur.ws, cur.sid);
    if (location.pathname + location.search !== url && !location.search.includes('panel=')) history.replaceState(null, '', url + location.hash);
  }

  /** A panel opened or closed: the URL says so, so Back closes it. */
  panel(name: 'files' | 'health' | 'plans' | null): void {
    if (this.applying) return;
    const u = new URL(location.href);
    if (name) {
      u.searchParams.set('panel', name);
      const url = u.pathname + u.search + u.hash;
      if (this.panelStep) history.replaceState(null, '', url);
      else history.pushState(null, '', url);
      this.panelStep = true;
      return;
    }
    // Closed by hand: take the panel's step back, unless another panel
    // took its place in the meantime.
    queueMicrotask(() => {
      if (!this.panelStep || this.app.sheetOpen()) return;
      this.panelStep = false;
      history.back();
    });
  }
}
