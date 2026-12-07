import { Saved } from './dom';

export type ThemeName = 'auto' | 'light' | 'dark';

/** Theme switches between the system's look, light and dark. */
export class Theme {
  constructor(private readonly picker: HTMLElement) {
    picker.addEventListener('click', (e) => {
      const b = (e.target as Element).closest<HTMLElement>('button[data-theme]');
      if (b) this.apply((b.dataset.theme as ThemeName) || 'auto');
    });
    const saved = Saved.get('theme');
    this.apply(saved === 'light' || saved === 'dark' ? saved : 'auto');
  }

  apply(t: ThemeName): void {
    const root = document.documentElement;
    if (t === 'auto') delete root.dataset.theme;
    else root.dataset.theme = t;
    Saved.set('theme', t === 'auto' ? null : t);
    this.picker.querySelectorAll<HTMLElement>('button').forEach((b) => b.classList.toggle('sel', b.dataset.theme === t));
    // The browser's own bars follow the page.
    const dark = t === 'dark' || (t !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => {
      if (t === 'auto') return;
      m.removeAttribute('media');
      m.content = dark ? '#141218' : '#fef7ff';
    });
  }
}
