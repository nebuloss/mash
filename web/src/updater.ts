import { el } from './dom';
import type { MashApp } from './app';

/** How long the user must leave the page alone before it reloads itself. */
const IDLE_MS = 2500;

/**
 * Updater notices a new mash: every deploy restarts the server, the event
 * stream reconnects, and /healthz then names another version than the one
 * this page came with. The page reloads itself when nothing would be lost
 * (chat drafts are kept anyway), once the user has left it alone for a
 * moment; with files waiting to be sent or a question half answered, it
 * offers the reload instead.
 */
export class Updater {
  private version = '';
  private shown = false;
  private lastInput = Date.now();

  constructor(private readonly app: MashApp) {
    for (const t of ['keydown', 'pointerdown', 'wheel', 'touchstart']) {
      addEventListener(t, () => (this.lastInput = Date.now()), { capture: true, passive: true });
    }
    void this.check();
  }

  /** Reads the server's version; called on each fresh snapshot. */
  async check(): Promise<void> {
    let v = '';
    try {
      const r = await fetch('/healthz', { cache: 'no-store' });
      v = (await r.text()).trim().split(/\s+/)[1] || '';
    } catch {
      return;
    }
    if (!v) return;
    if (!this.version) {
      this.version = v;
      return;
    }
    if (v !== this.version) this.updated(v);
  }

  /** Nothing typed into a form or attached would go with a reload. */
  private safe(): boolean {
    return !this.app.composer.pending.length && !this.app.prompts.hasDrafts();
  }

  private updated(v: string): void {
    if (this.safe()) {
      if (document.hidden) return location.reload();
      this.whenIdle(v);
      return;
    }
    this.offer(v);
  }

  /** Reloads once the user has stopped for a moment, unless that changes. */
  private whenIdle(v: string): void {
    const tick = (): void => {
      if (!this.safe()) return this.offer(v);
      if (document.hidden || Date.now() - this.lastInput > IDLE_MS) location.reload();
      else setTimeout(tick, 500);
    };
    this.app.toast(`mash ${v} is out: reloading`);
    setTimeout(tick, 1200);
  }

  private offer(v: string): void {
    if (this.shown) return;
    this.shown = true;
    const bar = el('div', 'update-bar');
    bar.setAttribute('role', 'status');
    bar.append(el('span', null, `mash was updated to ${v}.`));
    const b = el('button', 'text-btn', 'Refresh') as HTMLButtonElement;
    b.type = 'button';
    b.onclick = () => location.reload();
    const later = el('button', 'text-btn', 'Later') as HTMLButtonElement;
    later.type = 'button';
    later.onclick = () => bar.remove();
    bar.append(b, later);
    document.body.append(bar);
  }
}
