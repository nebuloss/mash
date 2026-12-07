import { Api } from './api';
import { button, el } from './dom';
import { Diff } from './diff';
import { ICON } from './icons';
import type { MashApp } from './app';
import { Store } from './store';
import { Toaster } from './toast';
import type {
  GrantAction, LiveEvent, PendingPrompt, PermissionRequest, PinentryRequest,
  QuestionAnswer, QuestionItem, QuestionRequest, SSHRequest,
} from './types';

const REQUESTS = new Set(['permission_request', 'question_batch_request', 'pinentry_prompt_request', 'ssh_prompt_request']);
const NOTIFICATIONS = new Set(['permission_notification', 'question_batch_notification', 'pinentry_prompt_notification', 'ssh_prompt_notification']);

/**
 * Prompts shows what crush is waiting on the user for: permission for a
 * tool call, answers to the agent's questions, a GPG passphrase or an SSH
 * password. The open chat's requests (its subagents' included) are cards
 * above the field; chats elsewhere that wait get a badge in the list, and
 * a strip leads to them.
 *
 * Crush sends each request once; mash's server keeps the open ones and
 * puts them in every snapshot, so a page opened later still has them.
 */
export class Prompts {
  private list: PendingPrompt[] = [];
  /** Requests being answered: their cards are kept, disabled, until crush settles them. */
  private readonly sending = new Set<string>();
  /** Typed answers survive a re-render. */
  private readonly drafts = new Map<string, Map<string, unknown>>();

  /** Some question is partly answered: a reload would lose it. */
  hasDrafts(): boolean {
    return [...this.drafts.values()].some((d) => d.size > 0);
  }
  private readonly box: HTMLElement;

  constructor(private readonly app: MashApp) {
    this.box = app.ui.asks;
  }

  private static id(p: PendingPrompt): string {
    return p.type + ':' + String((p.data as { id?: string }).id || '');
  }

  private static session(p: PendingPrompt): string {
    return String((p.data as { session_id?: string }).session_id || '');
  }

  /** The requests of a snapshot replace those known. */
  setAll(list: PendingPrompt[] | undefined): void {
    this.list = list || [];
    this.changed();
  }

  /** Learns from a live event; true when it was about a request. */
  onEvent(m: LiveEvent): boolean {
    const d = (m.data || {}) as Record<string, unknown>;
    if (REQUESTS.has(m.type)) {
      const p: PendingPrompt = { ws: m.ws, type: m.type, data: d };
      this.list = this.list.filter((x) => Prompts.id(x) !== Prompts.id(p) || x.ws !== m.ws);
      this.list.push(p);
      this.changed();
      this.app.attention.ping(this.belongsHere(p) ? 'here' : 'elsewhere');
      return true;
    }
    if (NOTIFICATIONS.has(m.type)) {
      if (m.type === 'permission_notification') {
        if (!(d.granted || d.denied || d.cancelled)) return true;
        this.drop((p) => p.ws === m.ws && p.type === 'permission_request' && (p.data as PermissionRequest).tool_call_id === d.tool_call_id);
      } else {
        const id = String(d.batch_id || d.request_id || '');
        const typ = m.type.replace('_notification', '_request');
        this.drop((p) => p.ws === m.ws && p.type === typ && (p.data as { id?: string }).id === id);
      }
      return true;
    }
    if (m.type === 'run_complete') {
      const sid = String(d.session_id || '');
      if (sid) this.drop((p) => p.ws === m.ws && Prompts.session(p) === sid);
    }
    return false;
  }

  private drop(test: (p: PendingPrompt) => boolean): void {
    const before = this.list.length;
    this.list = this.list.filter((p) => {
      if (!test(p)) return true;
      this.sending.delete(Prompts.id(p));
      this.drafts.delete(Prompts.id(p));
      return false;
    });
    if (this.list.length !== before) this.changed();
  }

  private changed(): void {
    this.render();
    this.app.sidebar.render();
    this.app.attention.update();
  }

  /** How many requests wait, all projects together. */
  count(): number {
    return this.list.length;
  }

  /** Whether a chat, or one of its subagents, waits on the user. */
  waiting(ws: string, sid: string): boolean {
    return this.list.some((p) => p.ws === ws && this.ownedBy(ws, Prompts.session(p), sid));
  }

  /** Whether session `sub` is `sid` or one of its subagents. */
  private ownedBy(ws: string, sub: string, sid: string): boolean {
    if (!sub) return false;
    if (sub === sid) return true;
    if (!Store.isChild(sub)) return false;
    const store = this.app.store;
    const kid = store.children.get(sub);
    if (kid?.parent_session_id) return kid.parent_session_id === sid;
    // A subagent id starts with the id of the parent's message that made it.
    return store.isCur(ws, sid) && store.msgs.has(sub.split('$$')[0] || '');
  }

  /** Whether a request shows as a card in the open chat. */
  private belongsHere(p: PendingPrompt): boolean {
    const cur = this.app.store.cur;
    if (!cur || p.ws !== cur.ws) return false;
    const sid = Prompts.session(p);
    // GPG and SSH prompts belong to no chat: shown in every chat of the project.
    return !sid || this.ownedBy(cur.ws, sid, cur.sid);
  }

  render(): void {
    const app = this.app;
    const here = this.list.filter((p) => this.belongsHere(p));
    // Keep what has focus: re-rendering would lose typing.
    const active = document.activeElement;
    if (active && this.box.contains(active) && here.length && here.every((p) => this.box.querySelector(`[data-ask="${CSS.escape(Prompts.id(p))}"]`))) {
      this.renderElsewhere(here);
      return;
    }
    this.box.replaceChildren();
    for (const p of here) this.box.append(this.card(p));
    this.renderElsewhere(here);
    this.box.hidden = !this.box.childElementCount;
    if (here.length && app.chat.nearBottom()) requestAnimationFrame(() => app.chat.toBottom());
  }

  /** A strip naming the other chats that wait, to go to them. */
  private renderElsewhere(here: PendingPrompt[]): void {
    this.box.querySelector('.ask-elsewhere')?.remove();
    const store = this.app.store;
    const others = new Map<string, { ws: string; sid: string }>();
    for (const p of this.list) {
      if (here.includes(p)) continue;
      let sid = Prompts.session(p);
      if (!sid) continue;
      if (Store.isChild(sid)) sid = store.children.get(sid)?.parent_session_id || sid;
      others.set(Store.key(p.ws, sid), { ws: p.ws, sid });
    }
    if (!others.size) {
      this.box.hidden = !this.box.childElementCount;
      return;
    }
    const strip = el('div', 'ask-elsewhere');
    strip.insertAdjacentHTML('beforeend', ICON.alert);
    strip.append(el('span', null, others.size === 1 ? 'Another chat needs you:' : `${others.size} other chats need you:`));
    for (const { ws, sid } of others.values()) {
      const s = store.sessionOf(ws, sid);
      const b = button('text-btn', s?.title || 'a chat');
      b.onclick = () => this.app.select(ws, sid);
      strip.append(b);
    }
    this.box.prepend(strip);
    this.box.hidden = false;
  }

  private card(p: PendingPrompt): HTMLElement {
    const id = Prompts.id(p);
    const card = el('div', 'ask');
    card.dataset.ask = id;
    const busy = this.sending.has(id);
    switch (p.type) {
      case 'permission_request':
        this.permissionCard(card, p, p.data as PermissionRequest, busy);
        break;
      case 'question_batch_request':
        this.questionCard(card, p, p.data as QuestionRequest, busy);
        break;
      case 'pinentry_prompt_request':
        this.secretCard(card, p, 'pinentry', p.data as PinentryRequest, busy);
        break;
      case 'ssh_prompt_request':
        this.sshCard(card, p, p.data as SSHRequest, busy);
        break;
    }
    if (busy) card.classList.add('sending');
    return card;
  }

  private head(card: HTMLElement, icon: string, title: string, sub?: string): void {
    const h = el('div', 'ask-head');
    h.insertAdjacentHTML('beforeend', icon);
    const t = el('div', 'ask-title');
    t.append(el('div', 'ask-h', title));
    if (sub) t.append(el('div', 'ask-sub', sub));
    h.append(t);
    card.append(h);
  }

  private subagentNote(sid: string): string | undefined {
    if (!Store.isChild(sid)) return undefined;
    const k = this.app.store.children.get(sid);
    return 'Asked by subagent ' + (k?.title || '');
  }

  // ---- Permissions -------------------------------------------------------------

  private permissionCard(card: HTMLElement, p: PendingPrompt, r: PermissionRequest, busy: boolean): void {
    card.classList.add('ask-permission');
    this.head(card, ICON.bolt, `Allow ${r.tool_name}?`, [r.description, this.subagentNote(r.session_id)].filter(Boolean).join(' · ') || undefined);
    const params = (typeof r.params === 'string' ? { value: r.params } : r.params || {}) as Record<string, unknown>;
    const body = el('div', 'ask-body');
    const command = params.command;
    const file = params.file_path || params.path;
    if (typeof command === 'string') body.append(el('pre', 'ask-code', command));
    if (typeof file === 'string') body.append(el('div', 'ask-file', file));
    if (typeof params.old_content === 'string' || typeof params.new_content === 'string') {
      body.append(Diff.node(Diff.lines(String(params.old_content || ''), String(params.new_content || ''))));
    } else if (typeof command !== 'string') {
      const rest = Object.fromEntries(Object.entries(params).filter(([k]) => k !== 'file_path' && k !== 'path'));
      if (Object.keys(rest).length) body.append(el('pre', 'ask-code', JSON.stringify(rest, null, 2).slice(0, 4000)));
    }
    if (!body.childElementCount && r.path) body.append(el('div', 'ask-file', r.path));
    if (r.danger) body.append(el('div', 'ask-danger', r.danger));
    card.append(body);
    const act = el('div', 'ask-actions');
    const trust = button('text-btn', 'Trust this chat');
    trust.title = 'Allow this and every later request in this chat without asking';
    trust.onclick = () => void this.trust(p, r);
    const deny = button('text-btn danger', 'Deny');
    deny.onclick = () => void this.grant(p, r, 'deny');
    const session = button('text-btn', 'Allow for this chat');
    session.title = `Allow ${r.tool_name} like this for the rest of this chat`;
    session.onclick = () => void this.grant(p, r, 'allow_session');
    const allow = button('text-btn primary', 'Allow');
    allow.onclick = () => void this.grant(p, r, 'allow');
    for (const b of [trust, deny, session, allow]) b.disabled = busy;
    act.append(trust, el('span', 'grow'), deny, session, allow);
    card.append(act);
  }

  private async grant(p: PendingPrompt, r: PermissionRequest, action: GrantAction): Promise<void> {
    await this.answer(p, `/api/ws/${p.ws}/permissions/grant`, { permission: r, action });
  }

  private async trust(p: PendingPrompt, r: PermissionRequest): Promise<void> {
    const yes = await this.app.dialogs.confirm({
      title: 'Trust this chat?',
      text: 'The agent will run every tool in this chat without asking, until crush restarts. Other chats still ask.',
      ok: 'Trust',
      icon: 'bolt',
    });
    if (!yes) return;
    try {
      await this.app.api.post(Api.session(p.ws, r.session_id) + '/auto-approve');
    } catch (e) {
      Toaster.show('Could not trust this chat: ' + (e as Error).message, true);
      return;
    }
    await this.grant(p, r, 'allow');
  }

  // ---- Questions -----------------------------------------------------------------

  private questionCard(card: HTMLElement, p: PendingPrompt, r: QuestionRequest, busy: boolean): void {
    card.classList.add('ask-question');
    const id = Prompts.id(p);
    const draft = this.drafts.get(id) || new Map<string, unknown>();
    this.drafts.set(id, draft);
    const n = r.questions.length;
    this.head(card, ICON.chat, r.confirm_title || (n === 1 ? 'The agent asks' : `The agent asks ${n} questions`), [r.confirm_description, this.subagentNote(r.session_id)].filter(Boolean).join(' · ') || undefined);
    const form = el('form', 'ask-body ask-form');
    form.onsubmit = (e) => {
      e.preventDefault();
      void this.submitQuestions(p, r, draft);
    };
    for (const q of r.questions) form.append(this.questionField(id, q, draft, () => this.updateSubmit(card, r, draft)));
    card.append(form);
    const act = el('div', 'ask-actions');
    const skip = button('text-btn', 'Skip');
    skip.title = 'Answer nothing: the agent carries on without';
    skip.onclick = () => void this.answer(p, `/api/ws/${p.ws}/questions/cancel`, { batch_request_id: r.id });
    const send = button('text-btn primary ask-submit', 'Answer');
    send.onclick = () => form.requestSubmit();
    skip.disabled = busy;
    act.append(el('span', 'grow'), skip, send);
    card.append(act);
    this.updateSubmit(card, r, draft, busy);
  }

  private questionField(cardId: string, q: QuestionItem, draft: Map<string, unknown>, changed: () => void): HTMLElement {
    const f = el('fieldset', 'ask-q');
    f.append(el('legend', 'ask-qtext', q.question));
    if (q.description) f.append(el('div', 'ask-sub', q.description));
    const name = `${cardId}:${q.id}`;
    if (q.type === 'yes_no') {
      const row = el('div', 'ask-choices row');
      for (const [label, v] of [['Yes', true], ['No', false]] as const) {
        const b = button('chip-btn' + (draft.get(q.id) === v ? ' on' : ''), label);
        b.onclick = () => {
          draft.set(q.id, v);
          row.querySelectorAll('.chip-btn').forEach((x) => x.classList.toggle('on', x === b));
          changed();
        };
        row.append(b);
      }
      f.append(row);
    } else if (q.type === 'free_text') {
      const t = el('textarea', 'ask-text');
      t.rows = 2;
      t.value = String(draft.get(q.id) || '');
      t.oninput = () => {
        draft.set(q.id, t.value);
        changed();
      };
      t.onkeydown = (e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) t.form?.requestSubmit();
      };
      f.append(t);
    } else {
      const multi = q.type === 'multi_choice';
      const chosen = new Set<string>((draft.get(q.id) as string[] | undefined) || []);
      const list = el('div', 'ask-choices');
      for (const c of q.choices || []) {
        const lab = el('label', 'ask-choice');
        const inp = el('input');
        inp.type = multi ? 'checkbox' : 'radio';
        inp.name = name;
        inp.checked = chosen.has(c.id);
        inp.onchange = () => {
          if (!multi) chosen.clear();
          if (inp.checked) chosen.add(c.id);
          else chosen.delete(c.id);
          draft.set(q.id, [...chosen]);
          changed();
        };
        const txt = el('span', 'ask-choice-text');
        txt.append(el('span', null, c.label));
        if (c.description) txt.append(el('span', 'ask-sub', c.description));
        lab.append(inp, txt);
        list.append(lab);
      }
      f.append(list);
    }
    return f;
  }

  private static answered(q: QuestionItem, v: unknown): boolean {
    if (q.type === 'yes_no') return typeof v === 'boolean';
    if (q.type === 'free_text') return typeof v === 'string' && v.trim() !== '';
    return Array.isArray(v) && v.length > 0;
  }

  private updateSubmit(card: HTMLElement, r: QuestionRequest, draft: Map<string, unknown>, busy = false): void {
    const b = card.querySelector<HTMLButtonElement>('.ask-submit');
    if (b) b.disabled = busy || !r.questions.every((q) => Prompts.answered(q, draft.get(q.id)));
  }

  private async submitQuestions(p: PendingPrompt, r: QuestionRequest, draft: Map<string, unknown>): Promise<void> {
    if (!r.questions.every((q) => Prompts.answered(q, draft.get(q.id)))) return;
    const responses: QuestionAnswer[] = r.questions.map((q) => {
      const v = draft.get(q.id);
      if (q.type === 'yes_no') return { request_id: q.id, yes: v as boolean };
      if (q.type === 'free_text') return { request_id: q.id, fill_in_text: String(v).trim() };
      return { request_id: q.id, selected_ids: v as string[] };
    });
    await this.answer(p, `/api/ws/${p.ws}/questions/answer`, { batch_request_id: r.id, responses });
  }

  // ---- GPG and SSH -----------------------------------------------------------------

  /** Secrets only travel over HTTPS (or to this machine itself). */
  private static secretsSafe(): boolean {
    return window.isSecureContext;
  }

  private secretCard(card: HTMLElement, p: PendingPrompt, kind: 'pinentry' | 'ssh', r: PinentryRequest | SSHRequest, busy: boolean, title?: string): void {
    card.classList.add('ask-secret');
    const pin = kind === 'pinentry' ? (r as PinentryRequest) : null;
    const key = pin?.key;
    const keyText = key ? [key.holder, key.key_id || key.fingerprint, key.card_number && 'card ' + key.card_number].filter(Boolean).join(' · ') : (r as SSHRequest).key_info;
    this.head(card, ICON.tune, title || (kind === 'pinentry' ? (pin?.kind === 'pin' ? 'GPG card PIN' : 'GPG passphrase') : 'SSH password'), [r.prompt, keyText].filter(Boolean).join(' · ') || undefined);
    const form = el('form', 'ask-body ask-form');
    if (pin?.error) form.append(el('div', 'ask-danger', pin.error + (pin.retry_count ? ` (try ${pin.retry_count + 1})` : '')));
    const input = el('input', 'ask-text');
    input.type = 'password';
    input.autocomplete = 'off';
    input.placeholder = pin?.kind === 'pin' ? 'PIN' : kind === 'pinentry' ? 'Passphrase' : 'Password';
    input.onkeydown = (e) => e.stopPropagation();
    const safe = Prompts.secretsSafe();
    input.disabled = busy || !safe;
    form.append(input);
    if (!safe) form.append(el('div', 'ask-sub', 'Secrets are only sent over HTTPS: answer in the terminal, or open mash through HTTPS.'));
    form.onsubmit = (e) => {
      e.preventDefault();
      if (!input.value || !safe) return;
      void this.answer(p, `/api/ws/${p.ws}/${kind}/answer`, { request_id: r.id, secret: input.value });
      input.value = '';
    };
    card.append(form);
    const act = el('div', 'ask-actions');
    const cancel = button('text-btn', 'Cancel');
    cancel.onclick = () => void this.answer(p, `/api/ws/${p.ws}/${kind}/cancel`, { request_id: r.id });
    const ok = button('text-btn primary', 'Unlock');
    ok.onclick = () => form.requestSubmit();
    cancel.disabled = busy;
    ok.disabled = busy || !safe;
    act.append(el('span', 'grow'), cancel, ok);
    card.append(act);
  }

  private sshCard(card: HTMLElement, p: PendingPrompt, r: SSHRequest, busy: boolean): void {
    if (r.kind === 'password' || !r.kind) {
      this.secretCard(card, p, 'ssh', r, busy, r.title);
      return;
    }
    card.classList.add('ask-secret');
    const touch = r.kind === 'touch';
    this.head(card, ICON.tune, r.title || (touch ? 'Touch your security key' : 'SSH asks'), [r.message || r.prompt, r.key_info].filter(Boolean).join(' · ') || undefined);
    const act = el('div', 'ask-actions');
    const cancel = button('text-btn', touch ? 'Cancel' : 'No');
    cancel.onclick = () => void this.answer(p, `/api/ws/${p.ws}/ssh/cancel`, { request_id: r.id });
    cancel.disabled = busy;
    act.append(el('span', 'grow'), cancel);
    if (!touch) {
      // Confirming sends "yes", no secret: fine over plain HTTP.
      const yes = button('text-btn primary', 'Yes');
      yes.disabled = busy;
      yes.onclick = () => void this.answer(p, `/api/ws/${p.ws}/ssh/answer`, { request_id: r.id, secret: 'yes' });
      act.append(yes);
    }
    card.append(act);
  }

  // ---- Answering -----------------------------------------------------------------

  private async answer(p: PendingPrompt, path: string, body: unknown): Promise<void> {
    const id = Prompts.id(p);
    if (this.sending.has(id)) return;
    this.sending.add(id);
    this.render();
    try {
      await this.app.api.post(path, body);
      // Answered, here or (resolved: false) already elsewhere: either way done.
      this.drop((x) => x === p);
    } catch (e) {
      this.sending.delete(id);
      this.render();
      Toaster.show('Could not answer: ' + (e as Error).message, true);
    }
  }

  /** The open chat's first permission card, for keyboard answers. */
  firstPermission(): { allow: () => void; deny: () => void } | null {
    const p = this.list.find((x) => x.type === 'permission_request' && this.belongsHere(x) && !this.sending.has(Prompts.id(x)));
    if (!p) return null;
    const r = p.data as PermissionRequest;
    return { allow: () => void this.grant(p, r, 'allow'), deny: () => void this.grant(p, r, 'deny') };
  }
}
