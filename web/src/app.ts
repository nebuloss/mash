import { Updater } from './updater';
import { ImageViewer } from './viewer';
import { Api } from './api';
import { ChatView } from './chat';
import { Composer } from './composer';
import { Dialogs } from './dialogs';
import { Compactor } from './compact';
import { Plans } from './plans';
import { Terminals, type TermInfo } from './terminals';
import { el, Saved } from './dom';
import { Fmt } from './format';
import { Header } from './header';
import { Keyboard } from './keyboard';
import { LiveStream } from './live';
import { Markdown } from './markdown';
import { ContextMenu } from './menu';
import { ModelPicker } from './models';
import { ProcControls } from './procs';
import { Prompts } from './prompts';
import { Attention } from './attention';
import { ModeSwitch } from './mode';
import { TodoStrip } from './todos';
import { FilesChanged } from './files';
import { ProjectHealth } from './health';
import { Pwa } from './pwa';
import { NewSubagent } from './newsub';
import { ProjectView } from './project';
import { SystemPanel } from './system';
import { Pauser } from './pause';
import { Tabs } from './tabs';
import { SidePane } from './side';
import { Router } from './router';
import { Sheet } from './sheet';
import { QueueView } from './queue';
import { Selection } from './selection';
import { Sidebar } from './sidebar';
import { SlashMenu } from './slash';
import { Stopper } from './stopper';
import { Store } from './store';
import { Subagents } from './subagents';
import { Theme } from './theme';
import { Toaster } from './toast';
import type { AgentEvent, LiveEvent, Message, Session, Snapshot, Pause } from './types';
import { ICON } from './icons';
import { Ui } from './ui';

/** Events for the open chat that arrive while its messages are read. */
interface Loading {
  ws: string;
  sid: string;
  events: { op?: string; m: Message }[];
}

/**
 * MashApp runs the page: it keeps the store current from the event
 * stream, and owns the components that show it and act on it.
 */
export class MashApp {
  readonly ui = new Ui();
  readonly store = new Store();
  readonly md = new Markdown();
  readonly sel = new Selection();
  readonly api = new Api(() => this.showLogin());
  readonly menu = new ContextMenu();
  readonly dialogs = new Dialogs(this.ui);
  readonly compactor = new Compactor(this);
  readonly stopper = new Stopper(this);
  readonly sidebar = new Sidebar(this);
  readonly models = new ModelPicker(this);
  readonly header = new Header(this);
  readonly chat = new ChatView(this);
  readonly subagents = new Subagents(this);
  readonly slash = new SlashMenu(this);
  readonly composer = new Composer(this);
  readonly queue = new QueueView(this);
  readonly procs = new ProcControls(this);
  readonly attention = new Attention(this);
  readonly viewer = new ImageViewer();
  private updater: Updater | null = null;
  readonly prompts = new Prompts(this);
  readonly modes = new ModeSwitch(this);
  readonly todos = new TodoStrip(this);
  readonly files = new FilesChanged(this);
  readonly health = new ProjectHealth(this);
  readonly plans = new Plans(this);
  readonly terms = new Terminals(this);
  readonly pwa = new Pwa(this);
  readonly newSub = new NewSubagent(this);
  readonly projects = new ProjectView(this);
  readonly system = new SystemPanel(this);
  readonly pauser = new Pauser(this);
  readonly tabs = new Tabs(this);
  readonly side = new SidePane(this);
  readonly router = new Router(this);
  readonly keyboard = new Keyboard(this);
  readonly theme = new Theme(this.ui.theme);
  private readonly live = new LiveStream('/api/events', {
    snapshot: (m) => this.onSnapshot(m),
    event: (m) => this.onEvent(m),
    resync: () => this.resync(),
    connected: (on) => this.setConn(on),
    signedOut: () => this.showLogin(),
  });
  private loading: Loading | null = null;
  private creating = false;

  constructor() {
    this.ui.scrim.onclick = () => this.ui.setDrawer(false);
    this.ui.stop.onclick = () => this.stopper.stopCurrent();
    this.ui.logout.onclick = () => void this.signOut();
    setInterval(() => this.watchBusy(), 5000);
  }

  async start(): Promise<void> {
    try {
      if (!(await this.api.signedIn())) {
        this.showLogin();
        return;
      }
    } catch {
      /* Offline: the stream retries. */
    }
    this.chat.renderEmpty();
    this.live.connect();
  }

  toast(text: string, error = false): void {
    Toaster.show(text, error);
  }

  // ---- Live updates ------------------------------------------------------

  private setConn(on: boolean): void {
    this.store.connected = on;
    this.ui.conn.className = 'conn ' + (on ? 'on' : 'off');
    this.ui.conn.title = on ? 'Live' : 'Reconnecting…';
  }

  /** Reloads what the page shows, after a gap in the stream. */
  private resync(): void {
    for (const w of this.store.workspaces) void this.loadSessions(w.id);
    if (this.store.cur) void this.loadMessages();
  }

  private onSnapshot(m: Snapshot): void {
    // A fresh snapshot follows a reconnect, as after mash restarted for an
    // update: is this page still the server's?
    if (this.updater) void this.updater.check();
    else this.updater = new Updater(this);
    const store = this.store;
    store.running = m.running;
    const before = new Set(store.workspaces.map((w) => w.id));
    store.workspaces = (m.workspaces || []).slice().sort((a, b) => Fmt.base(a.path).localeCompare(Fmt.base(b.path)));
    store.views = m.views || {};
    this.prompts.setAll(m.prompts);
    this.pauser.setAll(m.paused);
    void this.terms.load();
    for (const w of store.workspaces) {
      if (before.has(w.id) && store.sessions[w.id]) continue;
      void this.loadSessions(w.id);
      void this.modes.load(w.id);
    }
    for (const id of Object.keys(store.sessions)) if (!store.workspace(id)) delete store.sessions[id];
    if (store.cur && !ProjectView.isHome(store.cur.sid) && !store.workspace(store.cur.ws)) {
      store.cur = null;
      store.msgs.clear();
      this.chat.clear();
      this.composer.render();
    }
    this.sidebar.render();
    this.header.render();
    if (!store.cur) this.pickDefault();
    this.chat.renderEmpty();
    if (this.projects.home()) this.header.render();
  }

  private onEvent(m: LiveEvent): void {
    const store = this.store;
    const d = m.data;
    if (!d) return;
    if (this.prompts.onEvent(m)) return;
    if (m.type === 'terminal') {
      this.terms.update(d as unknown as TermInfo);
      return;
    }
    if (m.type === 'tool_progress') {
      this.onProgress(m.ws, d as { session_id?: string; tool_call_id?: string; output?: string });
      return;
    }
    if (m.type === 'lsp_event' || m.type === 'mcp_event') {
      this.health.changed(m.ws);
      return;
    }
    if (m.type === 'agent_event') {
      this.onAgentEvent(m.ws, d as unknown as AgentEvent);
      return;
    }
    if (m.type === 'paused') {
      this.pauser.setAll(d as unknown as Pause[]);
      return;
    }
    if (m.type === 'permission_mode_changed') {
      this.modes.set(m.ws, (d as { mode?: string }).mode);
      return;
    }
    if (m.type === 'session') {
      const s = d as Session;
      // Merged: the event leaves out what only REST reads say (is_busy).
      if (Store.isChild(s.id)) {
        const fresh = !store.children.has(s.id);
        store.children.set(s.id, { ...store.children.get(s.id), ...s });
        if (fresh && m.op !== 'deleted') this.newSub.seen(m.ws, s.id, s.parent_session_id);
        if (fresh && store.isCur(m.ws, s.id)) this.router.refresh();
      }
      if (m.op === 'deleted') {
        const list = store.sessions[m.ws] || [];
        const i = list.findIndex((x) => x.id === s.id);
        if (i >= 0) list.splice(i, 1);
      } else store.upsert(m.ws, s);
      this.sidebar.render();
      if (store.isCur(m.ws, s.id)) this.renderChatState();
      else if (store.cur?.ws === m.ws && s.parent_session_id) this.composer.render();
      if (store.cur?.ws === m.ws && s.parent_session_id === store.cur.sid) this.subagents.update(s.id);
      if (!store.cur) this.pickDefault();
    } else if (m.type === 'message') {
      const msg = d as Message;
      this.side.onMessage(m.ws, m.op || '', msg);
      if (store.cur?.ws === m.ws && !store.isCur(m.ws, msg.session_id)) this.procs.noteOther(msg);
      // An answer being written: its session works.
      if (msg.role === 'assistant' && Store.streaming(msg) && store.setBusy(m.ws, msg.session_id, true)) this.busyChanged(m.ws, msg.session_id);
      if (!store.isCur(m.ws, msg.session_id)) {
        if (Store.isChild(msg.session_id)) {
          this.subagents.note(msg.session_id, msg);
          if (store.cur?.ws === m.ws) this.subagents.update(msg.session_id);
          return;
        }
        if (m.op === 'created' && msg.role === 'assistant') {
          store.unread.add(Store.key(m.ws, msg.session_id));
          this.sidebar.render();
        }
        return;
      }
      this.applyMessage(m.op, msg);
      if (this.loading && this.loading.ws === m.ws && this.loading.sid === msg.session_id) this.loading.events.push({ ...(m.op ? { op: m.op } : {}), m: msg });
      if (msg.role === 'tool') {
        // A result changes the call it answers: re-render just its message.
        for (const p of msg.parts || []) {
          if (p.type !== 'tool_result') continue;
          store.progress.delete(p.data.tool_call_id);
          const owner = store.callOwner(p.data.tool_call_id);
          this.chat.schedule(owner ? owner.id : null);
        }
      } else this.chat.schedule(msg.id);
    } else if (m.type === 'run_complete') {
      const sid = (d as { session_id?: string }).session_id;
      if (!sid) return;
      if (store.setBusy(m.ws, sid, false)) this.busyChanged(m.ws, sid);
      if (!store.isCur(m.ws, sid)) {
        store.unread.add(Store.key(m.ws, sid));
        this.sidebar.render();
      }
      if (!Store.isChild(sid)) {
        const rc = d as { text?: string; error?: string; cancelled?: boolean };
        const title = store.sessionOf(m.ws, sid)?.title || 'A chat';
        if (!rc.cancelled) this.attention.ping('done', (rc.error ? 'Failed: ' : 'Done: ') + title, (rc.error || rc.text || '').slice(0, 160));
      }
      // A follow-up may already have started: let crush say.
      setTimeout(() => void this.refreshSession(m.ws, sid), 800);
    }
  }

  /**
   * A running command's output so far (crush sends all of it each time,
   * up to its last 64 KiB). Only its text is updated, not the message.
   */
  private onProgress(ws: string, p: { session_id?: string; tool_call_id?: string; output?: string }): void {
    const store = this.store;
    if (!p.tool_call_id || !p.session_id || !store.isCur(ws, p.session_id) || store.results.has(p.tool_call_id)) return;
    const first = !store.progress.has(p.tool_call_id);
    store.progress.set(p.tool_call_id, p.output || '');
    const node = this.ui.messages.querySelector<HTMLElement>(`.tool[data-call="${CSS.escape(p.tool_call_id)}"]`);
    const pre = node?.querySelector<HTMLElement>('.t-live');
    if (pre && !first) {
      const atEnd = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 24;
      pre.textContent = p.output || '';
      if (atEnd) pre.scrollTop = pre.scrollHeight;
      return;
    }
    const msgId = node?.closest<HTMLElement>('[data-id]')?.dataset.id;
    if (msgId) this.chat.schedule(msgId);
  }

  /** Errors and sign-in requests from the agent, shown as a banner. */
  private onAgentEvent(ws: string, e: AgentEvent): void {
    const store = this.store;
    if (store.cur?.ws !== ws) return;
    if (e.session_id && !store.isCur(ws, e.session_id) && !Store.isChild(e.session_id)) {
      // Another chat's trouble: a note, not a banner.
      if (e.type === 'error' && e.error) this.toast(`${e.session_title || 'Another chat'}: ${e.error}`, true);
      return;
    }
    const b = this.ui.banner;
    const show = (text: string, link?: { href: string; label: string }): void => {
      b.replaceChildren();
      b.insertAdjacentHTML('beforeend', ICON.alert);
      b.append(el('span', 'banner-text', text));
      if (link && /^https:\/\//.test(link.href)) {
        const a = el('a', 'text-btn', link.label);
        a.href = link.href;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        b.append(a);
      }
      const x = el('button', 'icon-btn small');
      x.type = 'button';
      x.innerHTML = ICON.close;
      x.title = 'Dismiss';
      x.onclick = () => (b.hidden = true);
      b.append(x);
      b.hidden = false;
    };
    switch (e.type) {
      case 'error':
        if (e.error) show(e.error);
        break;
      case 're_authenticate':
        show(`${e.provider_id || 'The provider'} needs you to sign in again: run crush in a terminal to do it.`);
        break;
      case 'aws_sso_auth':
        if (e.aws_sso_url) show('AWS SSO sign-in needed.', { href: e.aws_sso_url, label: 'Open the sign-in page' });
        else show('AWS SSO sign-in needed' + (e.aws_sso_command ? `: ${e.aws_sso_command}` : '.'));
        break;
      case 'aws_sso_auth_result':
        if (e.error) show('AWS SSO sign-in failed: ' + e.error);
        else {
          b.hidden = true;
          this.toast('Signed in to AWS');
        }
        break;
    }
  }

  /** Shows a session starting or stopping work. */
  private busyChanged(ws: string, sid: string): void {
    const store = this.store;
    this.sidebar.render();
    if (store.isCur(ws, sid)) this.renderChatState();
    else if (store.cur?.ws === ws) this.composer.render();
    if (Store.isChild(sid) && store.cur?.ws === ws) this.subagents.update(sid);
  }

  /** Sessions shown as working are read again now and then, in case an end was missed. */
  private watchBusy(): void {
    const cur = this.store.cur;
    if (!cur || document.visibilityState !== 'visible') return;
    for (const sid of this.store.busySessions(cur.ws)) void this.refreshSession(cur.ws, sid);
  }

  private applyMessage(op: string | undefined, msg: Message): void {
    if (op === 'deleted') this.store.msgs.delete(msg.id);
    else this.store.msgs.set(msg.id, msg);
    this.store.indexResults(msg);
  }

  // ---- Sessions ------------------------------------------------------------

  private async loadSessions(ws: string): Promise<void> {
    try {
      this.store.sessions[ws] = await this.api.get<Session[]>(`/api/ws/${ws}/sessions`);
    } catch {
      this.store.sessions[ws] = [];
    }
    this.sidebar.render();
    // A URL names what to show; without one, or if it is gone, the default.
    if (this.router.waiting() && (this.router.takePending() || this.router.waiting())) return;
    if (!this.store.cur) this.pickDefault();
  }

  /** The default chat: the last one open here, one a terminal shows, else the newest. */
  private pickDefault(): void {
    const store = this.store;
    if (store.cur || this.router.waiting()) return;
    // The root URL is the overview of every project.
    this.projects.openHome(false);
  }

  select(ws: string, sid: string, closeDrawer = true): void {
    const store = this.store;
    this.side.taking(ws, sid);
    this.tabs.leaving();
    if (NewSubagent.isDraft(sid) || ProjectView.is(sid) || ProjectView.isHome(sid)) {
      // A project's page, or a subagent not started yet: no session's
      // messages, the field writes a new chat or the subagent's task.
      store.cur = { ws, sid };
      store.msgs.clear();
      store.results.clear();
      store.progress.clear();
      store.model = null;
      this.chat.clear();
      this.queue.reset();
      this.procs.reset();
      this.ui.banner.hidden = true;
      this.sidebar.render();
      this.renderChatState();
      this.chat.renderEmpty();
      this.prompts.render();
      this.composer.opened(ws, sid);
      this.attention.update();
      this.router.opened(ws, sid);
      this.tabs.opened(ws, sid);
      if (closeDrawer) this.ui.setDrawer(false);
      return;
    }
    store.cur = { ws, sid };
    const key = Store.key(ws, sid);
    store.unread.delete(key);
    Saved.set('cur', key);
    try {
      sessionStorage.setItem('cur', key);
    } catch {
      /* Not kept: fine. */
    }
    store.msgs.clear();
    store.results.clear();
    store.progress.clear();
    this.chat.clear();
    this.tabs.opened(ws, sid);
    // A tab coming back shows what it had at once; it is read again below.
    if (this.tabs.restore(sid)) this.chat.renderAll(true);
    this.sidebar.render();
    this.header.render();
    this.composer.render();
    this.chat.renderEmpty();
    this.queue.reset();
    void this.queue.load();
    this.procs.reset();
    this.ui.banner.hidden = true;
    this.todos.render();
    this.prompts.render();
    this.attention.update();
    void this.loadMessages();
    if (Store.isChild(sid)) void this.subagents.fetch(sid);
    void this.models.load();
    this.composer.opened(ws, sid);
    this.renderChatState();
    if (this.pwa.sharing && !Store.isChild(sid)) void this.pwa.takeShare();
    this.router.opened(ws, sid);
    if (closeDrawer) this.ui.setDrawer(false);
  }

  closeSheet(): void {
    Sheet.closeCurrent();
  }

  sheetOpen(): boolean {
    return Sheet.isOpen();
  }

  /** The header, the composer and the typing dots: what a session's state changes. */
  renderChatState(): void {
    this.header.render();
    this.todos.render();
    this.terms.render();
    void this.pwa.keepAwake(!!this.store.current()?.is_busy);
    this.composer.render();
    this.chat.renderTyping();
  }

  private async loadMessages(): Promise<void> {
    const store = this.store;
    const cur = store.cur;
    if (!cur) return;
    const { ws, sid } = cur;
    // Events that arrive while the list is read are newer than it: keep them.
    const loading: Loading = { ws, sid, events: [] };
    this.loading = loading;
    try {
      const list = await this.api.get<Message[]>(Api.session(ws, sid) + '/messages');
      if (!store.isCur(ws, sid)) return;
      store.setMessages(list);
      for (const e of loading.events) this.applyMessage(e.op, e.m);
      this.chat.renderAll(true);
      this.prompts.render();
      // Crush's session list omits subagents: learn this chat's from its calls.
      this.subagents.learn(list);
      this.router.messagesDrawn();
      this.router.messagesRead(list);
    } catch (e) {
      if (store.isCur(ws, sid)) this.toast('Could not load messages: ' + (e as Error).message, true);
    } finally {
      if (this.loading === loading) this.loading = null;
    }
  }

  /** Reads a session again and shows what changed. */
  async refreshSession(ws: string, sid: string): Promise<void> {
    try {
      this.store.update(ws, await this.api.get<Session>(Api.session(ws, sid)));
    } catch {
      return;
    }
    if (this.store.cur?.ws !== ws) return;
    if (Store.isChild(sid)) this.subagents.update(sid);
    this.sidebar.render();
    this.renderChatState();
  }

  async newSession(ws: string): Promise<void> {
    if (this.creating) return;
    this.creating = true;
    try {
      const s = await this.api.post<Session>(`/api/ws/${ws}/sessions`);
      // The live "created" event may have added it already.
      this.store.upsert(ws, s);
      this.tabs.openNew();
      this.select(ws, s.id);
      this.composer.focus();
    } catch (e) {
      this.toast('Could not start a session: ' + (e as Error).message, true);
    } finally {
      this.creating = false;
    }
  }

  /** Forgets a deleted session everywhere the page keeps it. */
  forget(ws: string, sid: string): void {
    const wasOpen = this.store.isCur(ws, sid);
    this.store.forget(ws, sid);
    this.sel.set.delete(Store.key(ws, sid));
    if (wasOpen) this.chat.clear();
  }

  /** After the open chat went away: show the empty page, then pick another. */
  afterClose(): void {
    if (this.store.cur) return;
    this.header.render();
    this.composer.render();
    this.chat.renderEmpty();
    this.pickDefault();
  }

  async deleteSession(ws: string, s: Session): Promise<void> {
    const child = !!s.parent_session_id;
    const yes = await this.dialogs.confirm({
      title: child ? 'Delete this subagent chat?' : 'Delete this chat?',
      text: `"${s.title || 'New chat'}" and all its messages will be deleted. This cannot be undone.`,
      ok: 'Delete',
      icon: 'del',
      danger: true,
    });
    if (!yes) return;
    try {
      await this.api.delete(Api.session(ws, s.id));
      const wasOpen = this.store.isCur(ws, s.id);
      this.forget(ws, s.id);
      // Deleting the subagent you watch takes you back to its chat.
      if (wasOpen && s.parent_session_id) this.select(ws, s.parent_session_id);
      else this.afterClose();
      this.sidebar.render();
    } catch (e) {
      this.toast('Could not delete: ' + (e as Error).message, true);
    }
  }

  // ---- Renaming --------------------------------------------------------------

  /** Renames in the tree if the row is shown, else in the top bar when it is the open chat. */
  rename(ws: string, s: Session): void {
    const label = document.querySelector<HTMLElement>(`.tree-row[data-sid="${CSS.escape(s.id)}"] .label`);
    if (label) MashApp.inlineEdit(label, s.title || '', (v) => void this.saveTitle(ws, s.id, v));
    else if (this.store.isCur(ws, s.id)) this.startRename();
  }

  startRename(): void {
    const s = this.store.current();
    const cur = this.store.cur;
    if (!s || !cur) return;
    MashApp.inlineEdit(this.ui.title, s.title || '', (v) => void this.saveTitle(cur.ws, cur.sid, v));
  }

  private async saveTitle(ws: string, sid: string, title: string): Promise<void> {
    try {
      this.store.update(ws, await this.api.patch<Session>(Api.session(ws, sid), { title }));
      this.sidebar.render();
      this.header.render();
    } catch (e) {
      this.toast('Could not rename: ' + (e as Error).message, true);
    }
  }

  /**
   * Renaming happens in place: the name becomes a field where it is.
   * Enter or leaving the field saves; Esc cancels.
   */
  private static inlineEdit(label: HTMLElement, value: string, save: (v: string) => void): void {
    if (label.dataset.editing) return;
    label.dataset.editing = '1';
    const input = el('input', 'inline-edit');
    input.value = value;
    input.maxLength = 200;
    label.hidden = true;
    label.after(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (ok: boolean): void => {
      if (done) return;
      done = true;
      const v = input.value.trim();
      input.remove();
      label.hidden = false;
      delete label.dataset.editing;
      if (ok && v && v !== value) save(v);
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        finish(false);
      }
    });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('click', (e) => e.stopPropagation());
  }

  // ---- Signing in and out --------------------------------------------------

  private showLogin(): void {
    this.live.stop();
    this.router.rememberForLogin();
    this.ui.login.hidden = false;
  }

  private async signOut(): Promise<void> {
    const yes = await this.dialogs.confirm({
      title: 'Sign out?',
      text: 'This device will need a new login link (!mash in crush) to come back.',
      ok: 'Sign out',
    });
    if (!yes) return;
    try {
      await this.api.post('/api/logout');
    } catch {
      /* Signed out anyway. */
    }
    this.showLogin();
  }
}
