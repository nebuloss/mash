import { Saved } from './dom';
import type { MashApp } from './app';
import type { MenuEntry } from './menu';

/**
 * Attention tells the user something needs them when they look elsewhere:
 * a count in the tab's title and a dot on its icon, a short sound or a
 * vibration when a request arrives or a run ends, and a system
 * notification where the browser allows them (HTTPS only).
 */
export class Attention {
  /** The title the open chat gives the tab, before the count. */
  private base = 'mash';
  private iconSvg: string | null = null;
  private iconLink: HTMLLinkElement | null = null;
  private lastDot = false;
  private audio: AudioContext | null = null;

  constructor(private readonly app: MashApp) {
    this.iconLink = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    void fetch('/icon.svg').then((r) => (r.ok ? r.text() : null)).then((t) => {
      this.iconSvg = t;
      this.update();
    }, () => undefined);
    // Sound needs a user gesture before it may play.
    const unlock = (): void => {
      try {
        this.audio ??= new AudioContext();
        void this.audio.resume();
      } catch {
        /* No audio here. */
      }
    };
    addEventListener('pointerdown', unlock, { once: true });
    addEventListener('keydown', unlock, { once: true });
    document.addEventListener('visibilitychange', () => this.update());
    app.ui.sound.onclick = (e) => {
      e.stopPropagation();
      this.menu();
    };
    this.renderButton();
  }

  private renderButton(): void {
    const b = this.app.ui.sound;
    const label = b.querySelector('.label');
    const parts = [this.sound ? 'sound on' : 'sound off'];
    if (Attention.notifying()) parts.push('notifications on');
    if (label) label.textContent = 'Alerts: ' + parts.join(', ');
    b.title = 'When a chat needs you or finishes while you look elsewhere';
  }

  /** The alerts menu: sound, and notifications where the browser has them. */
  private menu(): void {
    this.app.menu.toggleAbove(this.app.ui.sound, () => this.items());
  }

  private items(): MenuEntry[] {
    const items: MenuEntry[] = [{
      icon: this.sound ? 'checkBox' : 'selectIcon',
      label: 'Sound and vibration',
      run: () => {
        this.sound = !this.sound;
        this.renderButton();
        if (this.sound) this.beep([880]);
      },
    }];
    if (Attention.canNotify()) {
      const on = Notification.permission === 'granted';
      items.push({
        icon: on ? 'checkBox' : 'selectIcon',
        label: Notification.permission === 'denied' ? 'Notifications (blocked in the browser)' : on ? 'Notifications (turn off in the browser)' : 'Notifications',
        run: () => void this.enableNotifications().then(() => this.renderButton()),
      });
    } else {
      items.push({ icon: 'alert', label: 'Notifications need HTTPS', run: () => undefined });
    }
    return items;
  }

  /** Whether sounds play; on by default. */
  get sound(): boolean {
    return Saved.get('sound') !== 'off';
  }

  set sound(on: boolean) {
    Saved.set('sound', on ? null : 'off');
  }

  /** Notifications can be offered: the browser has them, over HTTPS. */
  static canNotify(): boolean {
    return 'Notification' in window && window.isSecureContext;
  }

  static notifying(): boolean {
    return Attention.canNotify() && Notification.permission === 'granted';
  }

  async enableNotifications(): Promise<boolean> {
    if (!Attention.canNotify()) return false;
    return (await Notification.requestPermission()) === 'granted';
  }

  setTitle(t: string): void {
    this.base = t;
    this.update();
  }

  /** How many things wait: requests, and chats with news. */
  private count(): number {
    return (this.app.prompts?.count() ?? 0) + this.app.store.unread.size;
  }

  update(): void {
    const n = this.count();
    const waiting = (this.app.prompts?.count() ?? 0) > 0;
    document.title = (n ? `(${n}) ` : '') + (waiting ? '⚠ ' : '') + this.base;
    this.dot(n > 0);
  }

  /** Puts a dot on the tab icon, or takes it off. */
  private dot(on: boolean): void {
    if (!this.iconLink || !this.iconSvg || on === this.lastDot) return;
    this.lastDot = on;
    if (!on) {
      this.iconLink.href = '/icon.svg';
      return;
    }
    const inner = 'data:image/svg+xml,' + encodeURIComponent(this.iconSvg);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><image href="${inner}" width="64" height="64"/><circle cx="50" cy="14" r="12" fill="#e5484d" stroke="#fff" stroke-width="3"/></svg>`;
    this.iconLink.href = 'data:image/svg+xml,' + encodeURIComponent(svg);
  }

  /**
   * Something wants the user: a request ('here' when in the open chat) or
   * a finished run ('done'). Quiet when they are looking at that chat.
   */
  ping(kind: 'here' | 'elsewhere' | 'done', title?: string, body?: string): void {
    this.update();
    const looking = document.visibilityState === 'visible' && document.hasFocus();
    if (looking && kind !== 'elsewhere') return;
    if (this.sound) this.beep(kind === 'done' ? [660, 880] : [880, 660, 880]);
    if (!looking) navigator.vibrate?.(kind === 'done' ? 80 : [120, 60, 120]);
    if (!looking && Attention.notifying()) {
      try {
        const n = new Notification(title || (kind === 'done' ? 'The agent finished' : 'The agent needs you'), { body: body || '', icon: '/icon.svg', tag: kind });
        n.onclick = () => {
          window.focus();
          n.close();
        };
      } catch {
        /* Some browsers only notify from a service worker. */
        void navigator.serviceWorker?.ready.then((r) => r.showNotification(title || 'mash', { body: body || '', icon: '/icon.svg' }));
      }
    }
  }

  private beep(freqs: number[]): void {
    const a = this.audio;
    if (!a || a.state !== 'running') return;
    let t = a.currentTime;
    for (const f of freqs) {
      const o = a.createOscillator();
      const g = a.createGain();
      o.frequency.value = f;
      o.type = 'sine';
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.15, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
      o.connect(g).connect(a.destination);
      o.start(t);
      o.stop(t + 0.13);
      t += 0.14;
    }
  }
}
