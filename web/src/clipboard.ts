import { button } from './dom';
import { ICON } from './icons';
import { Toaster } from './toast';

/**
 * Clipboard copies text. The clipboard API needs HTTPS; mash usually runs
 * on plain HTTP on the LAN, where the older copy command still works.
 */
export class Clipboard {
  static write(t: string): Promise<void> {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(t);
    return new Promise((resolve, reject) => {
      const ta = document.createElement('textarea');
      ta.value = t;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
      const active = document.activeElement as HTMLElement | null;
      document.body.append(ta);
      ta.select();
      ta.setSelectionRange(0, t.length);
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
      ta.remove();
      active?.focus?.({ preventScroll: true });
      if (ok) resolve();
      else reject(new Error('copy refused'));
    });
  }

  /** Copies and says so. */
  static copy(t: string, what = 'Copied'): void {
    Clipboard.write(t).then(
      () => Toaster.show(what),
      () => Toaster.show('Could not copy; select the text instead', true),
    );
  }

  /** A small copy button; text is read when it is pressed. */
  static button(text: () => string, label = 'Copy'): HTMLButtonElement {
    const b = button('msg-act');
    b.title = label;
    b.setAttribute('aria-label', label);
    b.innerHTML = ICON.copy;
    b.onclick = (e) => {
      e.stopPropagation();
      Clipboard.copy(text(), 'Copied');
    };
    return b;
  }
}
