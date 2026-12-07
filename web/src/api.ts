/** Unauthorized is thrown when this device is no longer signed in. */
export class Unauthorized extends Error {
  constructor() {
    super('not signed in');
  }
}

/**
 * Api talks to mash's server. Cookie-authenticated writes must carry the
 * X-Mash header, which a cross-site form cannot set.
 */
export class Api {
  constructor(private readonly onUnauthorized: () => void) {}

  async request<T = unknown>(path: string, opts: RequestInit = {}): Promise<T> {
    const res = await fetch(path, {
      credentials: 'same-origin',
      ...opts,
      headers: { 'X-Mash': '1', ...((opts.headers as Record<string, string>) || {}) },
    });
    if (res.status === 401) {
      this.onUnauthorized();
      throw new Unauthorized();
    }
    const ct = res.headers.get('content-type') || '';
    // An empty body is fine whatever its type says (crush sends some).
    const text = await res.text();
    let body: unknown = null;
    if (text && ct.includes('json')) {
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
    }
    if (!res.ok) throw new Error((body as { error?: string } | null)?.error || res.statusText);
    return body as T;
  }

  get<T>(path: string, signal?: AbortSignal): Promise<T> {
    return this.request<T>(path, signal ? { signal } : {});
  }

  post<T = unknown>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    const opts: RequestInit = { method: 'POST' };
    if (body !== undefined) {
      opts.headers = { 'Content-Type': 'application/json' };
      opts.body = JSON.stringify(body);
    }
    if (signal) opts.signal = signal;
    return this.request<T>(path, opts);
  }

  patch<T = unknown>(path: string, body: unknown): Promise<T> {
    return this.request<T>(path, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  }

  delete(path: string): Promise<unknown> {
    return this.request(path, { method: 'DELETE' });
  }

  /** Posts a form, reporting upload progress from 0 to 1. */
  upload(path: string, form: FormData, progress: (f: number) => void): Promise<void> {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('POST', path);
      x.setRequestHeader('X-Mash', '1');
      x.upload.onprogress = (e) => {
        if (e.lengthComputable) progress(e.loaded / e.total);
      };
      x.onload = () => {
        if (x.status === 401) {
          this.onUnauthorized();
          reject(new Unauthorized());
          return;
        }
        if (x.status >= 200 && x.status < 300) {
          resolve();
          return;
        }
        let msg = x.statusText;
        try {
          msg = (JSON.parse(x.responseText) as { error?: string }).error || msg;
        } catch {
          /* Not JSON: keep the status text. */
        }
        reject(new Error(msg));
      };
      x.onerror = () => reject(new Error('network error'));
      x.send(form);
    });
  }

  /** Whether this device is signed in. */
  async signedIn(): Promise<boolean> {
    const me = (await (await fetch('/api/me')).json()) as { logged_in?: boolean };
    return !!me.logged_in;
  }

  /** The path of a session's API, from a project and a session id. */
  static session(ws: string, sid: string): string {
    return `/api/ws/${ws}/sessions/${encodeURIComponent(sid)}`;
  }
}
