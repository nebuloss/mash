import type { LiveEvent, Snapshot } from './types';

export interface LiveHandlers {
  snapshot(m: Snapshot): void;
  event(m: LiveEvent): void;
  /** The stream is back after a gap: reload what is shown. */
  resync(): void;
  connected(on: boolean): void;
  /** The device is no longer signed in. */
  signedOut(): void;
}

/**
 * LiveStream keeps the event stream open. Phones freeze background tabs,
 * and a stream can then stall without failing; the server sends a
 * keep-alive every 25 s, so a stream silent for longer, or a page shown
 * again, reconnects.
 */
export class LiveStream {
  private static readonly STALE_MS = 45000;
  private es: EventSource | null = null;
  private retry = 1000;
  private lastData = 0;
  private stopped = false;

  constructor(private readonly url: string, private readonly on: LiveHandlers) {
    setInterval(() => this.check(), 15000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible' || this.stopped) return;
      if (!this.es || this.es.readyState !== EventSource.OPEN || this.stale()) this.connect();
      else this.on.resync();
    });
    addEventListener('online', () => {
      if (!this.stopped) this.connect();
    });
  }

  connect(): void {
    this.stopped = false;
    this.es?.close();
    this.lastData = Date.now();
    const es = new EventSource(this.url);
    this.es = es;
    es.onopen = () => {
      this.retry = 1000;
      this.lastData = Date.now();
      this.on.connected(true);
      this.on.resync();
    };
    es.onerror = () => {
      this.on.connected(false);
      es.close();
      fetch('/api/me')
        .then((r) => r.json() as Promise<{ logged_in?: boolean }>)
        .then((me) => {
          if (!me.logged_in) {
            this.on.signedOut();
            return;
          }
          setTimeout(() => this.connect(), this.retry);
          this.retry = Math.min(this.retry * 2, 15000);
        })
        .catch(() => setTimeout(() => this.connect(), this.retry));
    };
    es.onmessage = (e: MessageEvent<string>) => {
      this.lastData = Date.now();
      let m: Snapshot | LiveEvent;
      try {
        m = JSON.parse(e.data) as Snapshot | LiveEvent;
      } catch {
        return;
      }
      if (m.kind === 'snapshot') this.on.snapshot(m);
      else if (m.kind === 'event') this.on.event(m);
    };
  }

  stop(): void {
    this.stopped = true;
    this.es?.close();
  }

  private stale(): boolean {
    return Date.now() - this.lastData > LiveStream.STALE_MS;
  }

  private check(): void {
    if (this.stopped) return;
    if (!this.es || this.es.readyState === EventSource.CLOSED || this.stale()) this.connect();
  }
}
