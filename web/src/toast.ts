import { el } from './dom';

/** Toaster shows short notes at the bottom of the page. */
export class Toaster {
  static show(text: string, error = false): void {
    const t = el('div', 'toast' + (error ? ' error' : ''), text);
    document.body.appendChild(t);
    setTimeout(() => t.remove(), error ? 5000 : 2500);
  }
}
