import { el } from './dom';
import { ICON } from './icons';

/** A picture the viewer can show. */
interface Pic {
  src: string;
  name: string;
}

/**
 * ImageViewer shows a chat's pictures one at a time, as large as they fit:
 * previous and next with the buttons, the arrow keys or a swipe; a click on
 * the picture shows it at its own size; Esc or a click beside it closes.
 * Any element with data-view and data-src in the chat opens it, and the
 * others of that chat are the ones it steps through.
 */
export class ImageViewer {
  private root: HTMLElement | null = null;
  private pics: Pic[] = [];
  private at = 0;

  constructor() {
    document.addEventListener('click', (e) => {
      const t = (e.target as Element).closest<HTMLElement>('[data-view]');
      if (!t || e.defaultPrevented) return;
      e.preventDefault();
      const scope = t.closest('.messages, .side-body') ?? document;
      const all = [...scope.querySelectorAll<HTMLElement>('[data-view]')];
      // One picture named twice in a chat is one step.
      const seen = new Set<string>();
      const pics: Pic[] = [];
      for (const x of all) {
        const src = x.dataset.src || '';
        if (!src || seen.has(src)) continue;
        seen.add(src);
        pics.push({ src, name: x.dataset.name || '' });
      }
      this.open(pics, Math.max(0, pics.findIndex((p) => p.src === t.dataset.src)));
    });
    addEventListener('keydown', (e) => {
      if (!this.root) return;
      if (e.key === 'Escape') this.close();
      else if (e.key === 'ArrowLeft') this.step(-1);
      else if (e.key === 'ArrowRight') this.step(1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    }, true);
  }

  open(pics: Pic[], at: number): void {
    if (!pics.length) return;
    this.pics = pics;
    this.at = at;
    if (!this.root) {
      this.root = el('div', 'viewer');
      this.root.setAttribute('role', 'dialog');
      this.root.setAttribute('aria-modal', 'true');
      document.body.append(this.root);
    }
    this.draw();
  }

  close(): void {
    this.root?.remove();
    this.root = null;
  }

  private step(d: number): void {
    if (this.pics.length < 2) return;
    this.at = (this.at + d + this.pics.length) % this.pics.length;
    this.draw();
  }

  private button(cls: string, icon: string, label: string, run: () => void): HTMLButtonElement {
    const b = el('button', 'icon-btn ' + cls) as HTMLButtonElement;
    b.type = 'button';
    b.title = label;
    b.setAttribute('aria-label', label);
    b.innerHTML = icon;
    b.onclick = (e) => {
      e.stopPropagation();
      run();
    };
    return b;
  }

  private draw(): void {
    const root = this.root!;
    const p = this.pics[this.at]!;
    const bar = el('div', 'viewer-bar');
    const title = el('div', 'viewer-title', p.name || 'Picture');
    if (this.pics.length > 1) title.append(el('span', 'viewer-count', `${this.at + 1} / ${this.pics.length}`));
    const open = el('a', 'icon-btn') as HTMLAnchorElement;
    open.href = p.src;
    open.target = '_blank';
    open.rel = 'noopener';
    open.title = 'Open in a browser tab';
    open.innerHTML = ICON.open;
    const save = el('a', 'icon-btn') as HTMLAnchorElement;
    save.href = p.src;
    save.download = p.name || 'picture';
    save.title = 'Download';
    save.innerHTML = ICON.download;
    bar.append(title, open, save, this.button('', ICON.close, 'Close (Esc)', () => this.close()));
    bar.onclick = (e) => e.stopPropagation();

    const stage = el('div', 'viewer-stage');
    const img = el('img') as HTMLImageElement;
    img.src = p.src;
    img.alt = p.name;
    img.onclick = (e) => {
      e.stopPropagation();
      stage.classList.toggle('actual');
    };
    stage.append(img);
    root.replaceChildren(bar, stage);
    if (this.pics.length > 1) {
      root.append(
        this.button('viewer-prev', ICON.chevronLeft, 'Previous (←)', () => this.step(-1)),
        this.button('viewer-next', ICON.chevronRight, 'Next (→)', () => this.step(1)),
      );
    }
    root.onclick = () => this.close();
    // A swipe steps, unless the picture is at its own size and pans.
    let x0: number | null = null;
    stage.onpointerdown = (e) => (x0 = stage.classList.contains('actual') ? null : e.clientX);
    stage.onpointerup = (e) => {
      if (x0 === null) return;
      const dx = e.clientX - x0;
      x0 = null;
      if (Math.abs(dx) > 60) this.step(dx < 0 ? 1 : -1);
    };
  }
}
