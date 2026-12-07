import type { MashApp } from './app';
import { Toaster } from './toast';

/** What another app shared to mash, as the service worker kept it. */
interface Shared {
  title: string;
  text: string;
  url: string;
  files: { i: number; name: string; type: string }[];
}

/**
 * Pwa installs the service worker, takes what other apps share to mash
 * into the field, and keeps the screen on while the open chat works.
 * All of it needs HTTPS, as browsers only allow it there.
 */
export class Pwa {
  private lock: WakeLockSentinel | null = null;
  private wanted = false;

  constructor(private readonly app: MashApp) {
    if (!window.isSecureContext) return;
    if ('serviceWorker' in navigator) void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    // The screen lock ends whenever the page hides; take it again on return.
    document.addEventListener('visibilitychange', () => void this.keepAwake(this.wanted));
  }

  /** Whether the page was opened by a share: take it once a chat is open. */
  get sharing(): boolean {
    return new URLSearchParams(location.search).get('share') === '1';
  }

  async takeShare(): Promise<void> {
    if (!this.sharing) return;
    history.replaceState(null, '', '/');
    if (!('caches' in window)) return;
    try {
      const cache = await caches.open('mash-share');
      const meta = await cache.match('/shared/meta');
      if (!meta) return;
      const s = (await meta.json()) as Shared;
      const files: File[] = [];
      for (const f of s.files) {
        const r = await cache.match('/shared/' + f.i);
        if (r) files.push(new File([await r.blob()], f.name, { type: f.type }));
      }
      for (const k of await cache.keys()) await cache.delete(k);
      const text = [s.title !== s.text ? s.title : '', s.text, s.url && !s.text.includes(s.url) ? s.url : ''].filter(Boolean).join('\n');
      const c = this.app.composer;
      if (files.length) c.addFiles(files);
      if (text) c.insertText(text);
      Toaster.show('Shared to this chat: check, then send');
    } catch {
      Toaster.show('Could not read what was shared', true);
    }
  }

  /** Keeps the screen on, or lets it sleep. */
  async keepAwake(on: boolean): Promise<void> {
    this.wanted = on;
    if (!('wakeLock' in navigator)) return;
    if (on && !this.lock && document.visibilityState === 'visible') {
      try {
        this.lock = await navigator.wakeLock.request('screen');
        this.lock.addEventListener('release', () => (this.lock = null));
      } catch {
        this.lock = null;
      }
    } else if (!on && this.lock) {
      const l = this.lock;
      this.lock = null;
      await l.release().catch(() => undefined);
    }
  }
}
