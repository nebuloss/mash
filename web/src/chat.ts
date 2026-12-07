import { Clipboard } from './clipboard';
import { el } from './dom';
import type { MashApp } from './app';
import type { MenuEntry } from './menu';
import { MessageRenderer } from './messages';
import { Store } from './store';
import { Toaster } from './toast';

/**
 * ChatView shows the open chat's messages. Live events re-render only the
 * message that changed, batched per animation frame.
 */
export class ChatView {
  readonly renderer: MessageRenderer;
  private readonly dirty = new Set<string>();
  private queued = false;
  /** How many of the latest messages are drawn; earlier ones on demand. */
  private static readonly PAGE = 60;
  private limit = ChatView.PAGE;
  /** Messages that arrived while the user read further up. */
  private unseen = 0;

  constructor(private readonly app: MashApp) {
    this.renderer = new MessageRenderer(app);
    const box = app.ui.messages;
    // Copy buttons on code blocks.
    box.addEventListener('click', (e) => {
      const b = (e.target as Element).closest<HTMLElement>('.copy');
      if (!b || !b.parentElement) return;
      const code = b.parentElement.querySelector('code') || b.parentElement;
      Clipboard.write(code.innerText.replace(/\nCopy$/, '')).then(
        () => {
          b.textContent = 'Copied';
          setTimeout(() => (b.textContent = 'Copy'), 1200);
        },
        () => Toaster.show('Could not copy; select the text instead', true),
      );
    });
    app.ui.chat.addEventListener('scroll', () => this.updateJump(), { passive: true });
    app.ui.jump.onclick = () => {
      this.toBottom();
      this.updateJump();
    };
    box.addEventListener('contextmenu', (e) => {
      if (this.menu(e.target as Element, e.clientX, e.clientY)) e.preventDefault();
    });
    app.menu.onLongPress(box, (x, y, target) => {
      // Not on a link or a field: they have their own long press.
      if (target.closest('a, input, textarea, summary')) return;
      this.menu(target, x, y);
    });
  }

  private get store(): Store {
    return this.app.store;
  }

  clear(): void {
    this.app.ui.messages.replaceChildren();
    this.limit = ChatView.PAGE;
    this.unseen = 0;
    this.updateJump();
  }

  /** The jump button shows when the latest is out of sight. */
  private updateJump(): void {
    const near = this.nearBottom();
    if (near) this.unseen = 0;
    const j = this.app.ui.jump;
    j.hidden = near || !this.store.msgs.size;
    this.app.ui.jumpCount.textContent = this.unseen ? String(this.unseen) : '';
  }

  /** Draws earlier messages, keeping what is on screen in place. */
  /** Scrolls to a message and marks it a moment: false if it is not here. */
  reveal(id: string): boolean {
    const all = this.store.ordered();
    const at = all.findIndex((m) => m.id === id);
    if (at < 0) return false;
    // Older than what is drawn: draw down to it.
    if (at < all.length - this.limit) {
      this.limit = all.length - at + 5;
      this.renderAll(false);
    }
    const node = this.app.ui.messages.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);
    if (!node) return false;
    node.scrollIntoView({ block: 'center' });
    node.classList.remove('flash');
    void node.offsetWidth;
    node.classList.add('flash');
    setTimeout(() => node.classList.remove('flash'), 2500);
    return true;
  }

  private showEarlier(): void {
    const c = this.app.ui.chat;
    const fromBottom = c.scrollHeight - c.scrollTop;
    this.limit += 100;
    this.renderAll(false);
    c.scrollTop = c.scrollHeight - fromBottom;
  }

  /** Re-renders a message soon; no id re-renders them all. */
  schedule(id: string | null): void {
    this.dirty.add(id ?? '*');
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => {
      this.queued = false;
      const ids = [...this.dirty];
      this.dirty.clear();
      if (ids.includes('*')) this.renderAll(false);
      else ids.forEach((i) => this.renderOne(i));
    });
  }

  nearBottom(): boolean {
    const c = this.app.ui.chat;
    return c.scrollHeight - c.scrollTop - c.clientHeight < 160;
  }

  toBottom(): void {
    const c = this.app.ui.chat;
    c.scrollTop = c.scrollHeight;
  }

  scroll(dir: number): void {
    const c = this.app.ui.chat;
    c.scrollBy({ top: dir * c.clientHeight * 0.85, behavior: 'smooth' });
  }

  renderAll(jump: boolean): void {
    const stick = jump || this.nearBottom();
    const all = this.store.ordered();
    const shown = all.slice(Math.max(0, all.length - this.limit));
    const nodes: Node[] = [];
    const hidden = all.length - shown.length;
    if (hidden > 0) {
      const more = el('button', 'text-btn earlier', `Show ${Math.min(100, hidden)} earlier message${hidden === 1 ? '' : 's'} (${hidden} hidden)`);
      more.type = 'button';
      more.onclick = () => this.showEarlier();
      nodes.push(more);
    }
    for (const m of shown) nodes.push(this.renderer.render(m));
    this.app.ui.messages.replaceChildren(...nodes);
    this.renderTyping();
    this.renderEmpty();
    if (stick) this.toBottom();
    this.updateJump();
  }

  private renderOne(id: string): void {
    const m = this.store.msgs.get(id);
    const box = this.app.ui.messages;
    const old = box.querySelector(`[data-id="${CSS.escape(id)}"]`);
    if (!m) {
      old?.remove();
      return;
    }
    if (m.role !== 'user' && m.role !== 'assistant') {
      this.renderAll(false);
      return;
    }
    const stick = this.nearBottom();
    if (!old) {
      // Older than what is drawn: it shows with the earlier ones.
      const all = this.store.ordered();
      if (all.findIndex((x) => x.id === id) < all.length - this.limit - 1) return;
      if (!stick) this.unseen++;
    }
    const node = this.renderer.render(m);
    if (old) old.replaceWith(node);
    else {
      // Insert in time order; new messages almost always go last.
      const after = this.store.ordered();
      const next = after[after.findIndex((x) => x.id === id) + 1];
      const nextNode = next ? box.querySelector(`[data-id="${CSS.escape(next.id)}"]`) : null;
      box.insertBefore(node, nextNode || document.getElementById('typing'));
    }
    this.renderTyping();
    this.renderEmpty();
    if (stick) this.toBottom();
    this.updateJump();
  }

  /** The dots while the agent works and has not started writing. */
  renderTyping(): void {
    let t = document.getElementById('typing');
    const s = this.store.current();
    const last = this.store.ordered().at(-1);
    const show = s?.is_busy && !(last && last.role === 'assistant' && Store.streaming(last));
    if (!show) {
      t?.remove();
      return;
    }
    if (!t) {
      t = el('div', 'msg assistant');
      t.id = 'typing';
      t.innerHTML = '<div class="typing"><span></span><span></span><span></span></div>';
    }
    this.app.ui.messages.append(t);
  }

  renderEmpty(): void {
    const e = this.app.ui.empty;
    const store = this.store;
    let html = '';
    if (!store.running && !store.workspaces.length) {
      html = `<img class="logo big" src="/icon.svg" alt="">
        <h2>No crush is running</h2>
        <p>Start <code>crush</code> in a project on the machine. Sessions show up here by themselves.</p>`;
    } else if (!store.workspaces.length) {
      html = '<h2>No project open</h2><p>Open crush in a project to see its sessions here.</p>';
    } else if (store.cur && this.app.projects.current()) {
      const node = this.app.projects.node();
      e.replaceChildren(...(node ? [node] : []));
      e.hidden = false;
      e.classList.add('project-page');
      return;
    } else if (store.cur && this.app.newSub.current()) {
      html = this.app.newSub.emptyHTML();
    } else if (!store.cur) {
      html = '<h2>Pick a session</h2><p>Or start one with <b>+</b> next to a project.</p>';
    } else if (!store.msgs.size) {
      html = '<p>No messages yet. Say something, or attach a photo or a file.</p>';
    }
    e.classList.remove('project-page');
    e.innerHTML = html;
    e.hidden = !html;
  }

  /** Right click or long press in the chat: copy what is under it. True when a menu opened. */
  private menu(target: Element, x: number, y: number): boolean {
    const msgEl = target.closest<HTMLElement>('.msg');
    if (!msgEl || target.closest('a, input, textarea')) return false;
    const m = this.store.msgs.get(msgEl.dataset.id || '');
    const items: MenuEntry[] = [];
    const selText = String(getSelection() || '').trim();
    if (selText) items.push({ icon: 'copy', label: 'Copy selection', kbd: 'Ctrl+C', run: () => Clipboard.copy(selText) });
    const pre = target.closest('pre');
    if (pre) {
      items.push({
        icon: 'copy', label: 'Copy code',
        run: () => Clipboard.copy((pre.querySelector('code') || pre).innerText.replace(/\nCopy$/, ''), 'Code copied'),
      });
    }
    const tool = target.closest<HTMLElement>('.tool');
    const callId = tool?.dataset.call;
    if (callId) {
      const r = this.store.results.get(callId);
      const call = this.store.findCall(callId);
      if (r?.content) items.push({ icon: 'copy', label: 'Copy output', run: () => Clipboard.copy(MessageRenderer.toolOutput(call, r), 'Output copied') });
      if (call) {
        const arg = MessageRenderer.toolArg(call.name, call.input);
        if (arg) items.push({ icon: 'copy', label: call.name === 'bash' ? 'Copy command' : 'Copy argument', run: () => Clipboard.copy(arg) });
      }
    }
    const img = target.closest('img');
    if (img?.src) items.push({ icon: 'open', label: 'Open image', run: () => window.open(img.src, '_blank', 'noopener') });
    const text = m && Store.text(m);
    if (text) items.push({ icon: 'copy', label: 'Copy message', run: () => Clipboard.copy(text, 'Message copied') });
    const cur = this.store.cur;
    if (m && cur) items.push({ icon: 'link', label: 'Copy link to message', run: () => this.app.router.copy(cur.ws, cur.sid, m.id) });
    if (!items.length) return false;
    this.app.menu.open(x, y, items);
    return true;
  }
}
