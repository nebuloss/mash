import { Api } from './api';
import { button, el, Saved } from './dom';
import { Fmt } from './format';
import { ICON } from './icons';
import type { MashApp } from './app';
import { Pauser } from './pause';
import { Store } from './store';
import { Toaster } from './toast';
import { Ui } from './ui';
import type { Session } from './types';

/** A file waiting to be sent, with a preview for images. */
interface Pending {
  file: File;
  url: string | null;
}

/** A skill picked in the "/" menu, attached to the next message. */
export interface PickedSkill {
  id: string;
  name: string;
}

/** A "!" command running from this page, which Stop can abort. */
export interface RunningShell {
  ws: string;
  sid: string;
  abort: AbortController;
}

/**
 * Composer is the message field: text, attachments and skills, sending
 * (with upload progress), "!" commands, the history of what was sent, and
 * per-chat drafts.
 */
export class Composer {
  pending: Pending[] = [];
  skills: PickedSkill[] = [];
  sending = false;
  shell: RunningShell | null = null;
  /** Ctrl+Enter while the agent works: stop it and send right away. */
  sendNowAfter = false;
  private readonly hist = { idx: -1, draft: '' };
  /** What was sent in each project's other chats, oldest first. */
  private readonly projectHist = new Map<string, string[]>();

  constructor(private readonly app: MashApp) {
    const ui = app.ui;
    const input = ui.input;
    ui.composer.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.send();
    });
    input.addEventListener('input', () => {
      this.hist.idx = -1;
      this.autoGrow();
      this.updateSend();
      void app.slash.update();
      const cur = app.store.cur;
      if (cur) Saved.set('draft:' + Store.key(cur.ws, cur.sid), input.value);
    });
    input.addEventListener('keydown', (e) => this.onKey(e));
    input.addEventListener('blur', () => setTimeout(() => app.slash.close(), 150));
    input.addEventListener('paste', (e) => {
      const files = [...(e.clipboardData?.files || [])];
      if (files.length) {
        e.preventDefault();
        this.addFiles(files);
      }
    });
    ui.files.addEventListener('change', () => {
      this.addFiles([...(ui.files.files || [])]);
      ui.files.value = '';
    });
    this.wireDrop();
  }

  /** Drag and drop anywhere on the page. */
  private wireDrop(): void {
    const ui = this.app.ui;
    let depth = 0;
    const hasFiles = (e: DragEvent): boolean => [...(e.dataTransfer?.types || [])].includes('Files');
    addEventListener('dragenter', (e) => {
      if (hasFiles(e) && this.app.store.cur) {
        depth++;
        ui.drop.hidden = false;
      }
    });
    addEventListener('dragleave', () => {
      if (--depth <= 0) {
        depth = 0;
        ui.drop.hidden = true;
      }
    });
    addEventListener('dragover', (e) => {
      if (hasFiles(e)) e.preventDefault();
    });
    addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      ui.drop.hidden = true;
      if (this.app.store.cur) this.addFiles([...(e.dataTransfer?.files || [])]);
    });
  }

  private onKey(e: KeyboardEvent): void {
    const input = this.app.ui.input;
    if (this.app.slash.onKey(e)) return;
    if (this.historyKey(e)) return;
    if ((e.key === 'PageUp' || e.key === 'PageDown') && !input.value) {
      e.preventDefault();
      this.app.chat.scroll(e.key === 'PageUp' ? -1 : 1);
      return;
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) {
      e.preventDefault();
      if (this.app.store.current()?.is_busy) this.sendNowAfter = true;
      void this.send();
      return;
    }
    // Enter sends on a keyboard; on touch screens it is a new line.
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && Ui.hover()) {
      e.preventDefault();
      void this.send();
    }
  }

  /** Shows the field's state for the open chat. */
  render(): void {
    const app = this.app;
    const ui = app.ui;
    const s = app.store.current();
    ui.composer.hidden = !app.store.cur || app.projects.home();
    if (!app.store.cur || app.projects.home()) return;
    const child = !!s?.parent_session_id;
    ui.readonly.hidden = !child;
    ui.readonly.innerHTML = child ? ICON.eye + '<span>Watching a subagent. To steer it, ask the main agent.</span>' : '';
    const what = app.stopper.running();
    const cur = app.store.cur;
    const paused = app.pauser.get(cur.sid);
    if (child && what.length && !paused) {
      const p = button('text-btn primary', 'Pause it');
      p.title = 'Pause this subagent: its main agent resumes it later';
      p.onclick = () => void app.pauser.pause(cur.ws, cur.sid);
      const b = button('text-btn primary danger', 'Stop it');
      b.title = 'Stop this subagent (Esc Esc)';
      b.onclick = () => app.stopper.stopCurrent();
      ui.readonly.append(p, b);
    }
    // A paused chat says so, and how to go on.
    ui.pausedNote.hidden = !paused;
    if (paused) {
      ui.pausedNote.innerHTML = ICON.pause + '<span></span>';
      ui.pausedNote.querySelector('span')!.textContent = child
        ? `Paused ${Pauser.ago(paused)}. Resuming asks its main agent to tell it to go on.`
        : `Paused ${Pauser.ago(paused)}: the agent does not run until you resume. A message you send resumes it with that message.`;
      const r = button('text-btn primary', 'Resume');
      r.title = 'Carry on where it stopped';
      r.onclick = () => void app.pauser.resume(cur.ws, cur.sid);
      ui.pausedNote.append(r);
    }
    ui.pause.hidden = child || !app.pauser.canPause(cur.ws, cur.sid);
    ui.pause.onclick = () => void app.pauser.pause(cur.ws, cur.sid);
    ui.composerRow.hidden = child;
    ui.chips.hidden = child;
    ui.stop.hidden = !what.length || child;
    ui.stop.title = app.stopper.title(what);
    const draft = app.newSub.current();
    const project = app.projects.current();
    ui.input.placeholder = paused && !child ? (Ui.narrow() ? 'Resume with a message' : 'Resume with a message, or press Resume above') : project ? (Ui.narrow() ? 'New chat' : 'Start a new chat in ' + (app.projects.titles()?.title || 'this project')) : draft ? (Ui.narrow() ? 'The task' : 'The task for the subagent: what to do, and what to report') : s?.is_busy ? (Ui.narrow() ? 'Queue a message' : 'Queue a message for the agent') : Ui.narrow() ? 'Message · / · !' : 'Message the agent · / commands · ! shell';
    this.updateSend();
  }

  /** Called when another chat opens: its draft replaces the field. */
  opened(ws: string, sid: string): void {
    this.hist.idx = -1;
    void this.loadHistory(ws);
    this.app.ui.input.value = Saved.get('draft:' + Store.key(ws, sid)) || '';
    this.autoGrow();
    this.updateSend();
  }

  updateSend(): void {
    this.app.ui.send.disabled = this.sending || (!this.app.ui.input.value.trim() && !this.pending.length && !this.skills.length);
  }

  autoGrow(): void {
    const t = this.app.ui.input;
    t.style.height = 'auto';
    t.style.height = Math.min(t.scrollHeight, window.innerHeight * 0.4) + 'px';
  }

  focus(): void {
    this.app.ui.input.focus();
  }

  /** Empties the field, and forgets the draft. */
  clearText(ws: string, sid: string): void {
    const cur = this.app.store.cur;
    // Only the chat that sent it: the user may have moved on meanwhile.
    if (cur && cur.ws === ws && cur.sid === sid) {
      this.app.ui.input.value = '';
      this.autoGrow();
    }
    Saved.set('draft:' + Store.key(ws, sid), null);
  }

  /** Adds text at the end of the field, on its own line. */
  insertText(text: string): void {
    const input = this.app.ui.input;
    input.value = input.value ? input.value.replace(/\s*$/, '\n') + text : text;
    this.autoGrow();
    this.updateSend();
    this.focus();
  }

  addFiles(list: File[]): void {
    for (const f of list) this.pending.push({ file: f, url: /^image\//.test(f.type) ? URL.createObjectURL(f) : null });
    this.renderChips();
    this.updateSend();
  }

  addSkill(id: string, name: string): void {
    if (!this.skills.some((k) => k.id === id)) this.skills.push({ id, name });
    this.renderChips();
    this.updateSend();
    this.focus();
  }

  renderChips(): void {
    const box = this.app.ui.chips;
    box.replaceChildren();
    const remove = (title: string, onclick: () => void): HTMLButtonElement => {
      const x = button('x');
      x.title = title;
      x.innerHTML = ICON.close;
      x.onclick = () => {
        onclick();
        this.renderChips();
        this.updateSend();
      };
      return x;
    };
    this.skills.forEach((k, i) => {
      const c = el('div', 'input-chip skill');
      const ic = el('div', 'ficon');
      ic.innerHTML = ICON.puzzle;
      c.append(ic, el('span', 'c-name', 'skill: ' + k.name), remove('Remove', () => this.skills.splice(i, 1)));
      box.append(c);
    });
    this.pending.forEach((p, i) => {
      const c = el('div', 'input-chip');
      if (p.url) {
        const img = el('img');
        img.src = p.url;
        c.append(img);
      } else {
        const ic = el('div', 'ficon');
        ic.innerHTML = ICON.file;
        c.append(ic);
      }
      c.append(
        el('span', 'c-name', p.file.name || 'file'),
        el('span', 'c-size', Fmt.size(p.file.size)),
        remove('Remove', () => {
          if (p.url) URL.revokeObjectURL(p.url);
          this.pending.splice(i, 1);
        }),
      );
      box.append(c);
    });
  }

  /**
   * A copy of a photo small enough for the model: providers refuse images
   * over 2000px in requests with many images. The original is sent too and
   * saved on disk, untouched.
   */
  private static async visionCopy(file: File): Promise<Blob | null> {
    if (!/^image\//.test(file.type) || file.type === 'image/svg+xml' || file.type === 'image/gif') return null;
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
      if (scale === 1 && file.size < 3_000_000 && /^image\/(png|jpeg|webp)$/.test(file.type)) {
        bmp.close();
        return null;
      }
      const cv = document.createElement('canvas');
      cv.width = Math.round(bmp.width * scale);
      cv.height = Math.round(bmp.height * scale);
      cv.getContext('2d')?.drawImage(bmp, 0, 0, cv.width, cv.height);
      bmp.close();
      return await new Promise<Blob | null>((res) => cv.toBlob(res, 'image/jpeg', 0.86));
    } catch {
      return null; // E.g. HEIC on a browser that cannot decode it.
    }
  }

  /** Leaves the agent a note it reads next turn; starts nothing. */
  async note(text: string): Promise<boolean> {
    const cur = this.app.store.cur;
    text = text.trim();
    if (!cur || !text) return false;
    try {
      await this.app.api.post(Api.session(cur.ws, cur.sid) + '/notes', { text });
      Toaster.show('Note left for the agent');
      return true;
    } catch (e) {
      Toaster.show('Could not leave the note: ' + (e as Error).message, true);
      return false;
    }
  }

  async send(): Promise<void> {
    const app = this.app;
    const cur = app.store.cur;
    if (!cur || this.sending) return;
    const text = app.ui.input.value.trim();
    if (!text && !this.pending.length && !this.skills.length) return;
    const { ws, sid } = cur;
    const draft = app.newSub.current();
    const project = app.projects.current();
    const note = /^\/note\s+([\s\S]+)$/.exec(text);
    if (draft || project) {
      if (!text && !this.pending.length) return;
    } else if (note && !this.pending.length && !this.skills.length) {
      if (await this.note(note[1] || '')) this.clearText(ws, sid);
      return;
    }
    if (!draft && !project && text.startsWith('!') && text.length > 1 && !this.pending.length && !this.skills.length) {
      await this.runShell(ws, sid, text.slice(1).trim());
      return;
    }
    // A paused chat: the message resumes it.
    if (!draft && !project && app.pauser.isPaused(sid)) {
      const plain = !this.pending.length && !this.skills.length;
      this.sending = true;
      this.updateSend();
      const ok = await app.pauser.resume(ws, sid, plain ? text : '', !plain);
      this.sending = false;
      this.updateSend();
      if (!ok) return;
      if (plain) {
        this.clearText(ws, sid);
        return;
      }
    }
    this.sending = true;
    this.updateSend();
    // What this message takes: later picks belong to the next one.
    const files = this.pending.slice();
    const skills = this.skills.slice();
    const fd = new FormData();
    skills.forEach((k) => fd.append('skill', k.id));
    // A new subagent's task goes to its chat's agent, to dispatch.
    fd.append('text', draft ? app.newSub.instruction(text, files.length > 0) : text);
    let target = draft ? draft.parent : sid;
    files.forEach((p) => fd.append('file', p.file, p.file.name || 'file'));
    for (const [i, p] of files.entries()) {
      const v = await Composer.visionCopy(p.file);
      if (v) fd.append('vision-' + i, v, 'vision.jpg');
    }
    const bar = app.ui.progress;
    const fill = bar.firstElementChild as HTMLElement;
    bar.hidden = !files.length;
    fill.style.width = '0';
    try {
      // On a project's page, the message starts a chat.
      if (project) {
        const s = await app.api.post<Session>(`/api/ws/${ws}/sessions`);
        app.store.upsert(ws, s);
        target = s.id;
      }
      await app.api.upload(Api.session(ws, target) + '/send', fd, (f) => (fill.style.width = (100 * f).toFixed(1) + '%'));
      this.clearText(ws, sid);
      if (draft) app.newSub.sent();
      if (project) app.select(ws, target);
      if (this.sendNowAfter) {
        this.sendNowAfter = false;
        void app.queue.sendNow();
      } else setTimeout(() => void app.queue.load(), 300);
      files.forEach((p) => p.url && URL.revokeObjectURL(p.url));
      this.pending = this.pending.filter((p) => !files.includes(p));
      this.skills = this.skills.filter((k) => !skills.includes(k));
      this.renderChips();
    } catch (e) {
      Toaster.show('Not sent: ' + (e as Error).message, true);
    } finally {
      this.sending = false;
      bar.hidden = true;
      this.updateSend();
    }
  }

  /** Runs a "!" command; Stop aborts the request, and crush kills it. */
  private async runShell(ws: string, sid: string, command: string): Promise<void> {
    const app = this.app;
    this.sending = true;
    const abort = new AbortController();
    this.shell = { ws, sid, abort };
    this.updateSend();
    this.render();
    try {
      const r = await app.api.post<{ exit_code?: number }>(Api.session(ws, sid) + '/shell', { command }, abort.signal);
      this.clearText(ws, sid);
      if (r?.exit_code) Toaster.show(`Exited with ${r.exit_code}`);
    } catch (e) {
      if (abort.signal.aborted) {
        this.clearText(ws, sid);
        Toaster.show('Shell command stopped.');
      } else Toaster.show('Shell command failed: ' + (e as Error).message, true);
    } finally {
      this.shell = null;
      this.sending = false;
      this.updateSend();
      this.render();
    }
  }

  /** Reads what was sent in a project's chats, for the history keys. */
  private async loadHistory(ws: string): Promise<void> {
    try {
      const list = await this.app.api.get<{ text: string }[]>(`/api/ws/${ws}/prompts`);
      this.projectHist.set(ws, list.map((p) => p.text).reverse());
    } catch {
      /* This chat's own history still works. */
    }
  }

  /**
   * The history keys' list, oldest first: the project's other chats, then
   * this one, so Up goes back through this chat before the others.
   */
  private sentTexts(): string[] {
    const own = this.ownTexts();
    const ws = this.app.store.cur?.ws;
    const mine = new Set(own);
    const others = (ws && this.projectHist.get(ws)) || [];
    return [...others.filter((t) => !mine.has(t)), ...own];
  }

  /** What was sent in this chat. */
  private ownTexts(): string[] {
    return this.app.store.ordered()
      .filter((m) => m.role === 'user')
      .map((m) => (m.parts || []).map((p) => (p.type === 'text' ? p.data.text : '')).filter(Boolean).join('\n')
        .replace(/\n*Files sent from mash, saved on this machine:[\s\S]*$/, '').trim())
      .filter(Boolean);
  }

  /** Up and down on an empty field go through what was sent here. */
  private historyKey(e: KeyboardEvent): boolean {
    if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.altKey || e.shiftKey || e.ctrlKey || e.metaKey) return false;
    const input = this.app.ui.input;
    const hist = this.hist;
    const v = input.value;
    const firstLine = input.selectionStart <= (v.includes('\n') ? v.indexOf('\n') : v.length);
    const lastLine = input.selectionEnd >= (v.includes('\n') ? v.lastIndexOf('\n') + 1 : 0);
    const texts = this.sentTexts();
    if (e.key === 'ArrowUp') {
      if (!texts.length || !(v === '' || hist.idx >= 0) || !firstLine) return false;
      if (hist.idx < 0) {
        hist.draft = v;
        hist.idx = texts.length;
      }
      if (hist.idx > 0) hist.idx--;
      input.value = texts[hist.idx] ?? '';
    } else {
      if (hist.idx < 0 || !lastLine) return false;
      hist.idx++;
      if (hist.idx >= texts.length) {
        input.value = hist.draft;
        hist.idx = -1;
      } else input.value = texts[hist.idx] ?? '';
    }
    e.preventDefault();
    this.autoGrow();
    this.updateSend();
    input.setSelectionRange(input.value.length, input.value.length);
    return true;
  }
}
