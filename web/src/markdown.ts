import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { el } from './dom';

/**
 * Markdown renders what the agent and the user write. The result is
 * sanitized; on top of that, attributes and tags that could take over the
 * page's own elements (ids, names, styles, forms) are refused.
 */
export class Markdown {
  private readonly cache = new Map<string, string>();

  static {
    // HTML written in a message shows as text: "reply with <answer>" keeps
    // its <answer>, and nothing in a message can be markup.
    marked.use({
      renderer: {
        html(token: { text: string }): string {
          return Markdown.escape(token.text);
        },
        // A picture of a file on the machine: no src yet, or the browser
        // would ask mash for the path; the chat points it at the file.
        image(token: { href: string; text: string }): string | false {
          if (/^(https?:|data:|blob:)/i.test(token.href)) return false;
          return `<img class="md-pic" data-path="${Markdown.escape(token.href)}" alt="${Markdown.escape(token.text)}">`;
        },
      },
    });
  }

  /** HTML for text. cache: false for text still being written. */
  html(text: string, cache = true): string {
    if (!text) return '';
    const hit = this.cache.get(text);
    if (hit != null) return hit;
    let html: string;
    try {
      html = DOMPurify.sanitize(marked.parse(text, { gfm: true, breaks: true, async: false }) as string, {
        ADD_ATTR: ['target', 'data-path'],
        FORBID_ATTR: ['id', 'name', 'style'],
        FORBID_TAGS: ['form', 'input', 'button', 'textarea', 'select', 'style'],
        ALLOW_DATA_ATTR: false,
      });
    } catch {
      html = Markdown.escape(text).replace(/\n/g, '<br>');
    }
    if (cache) {
      if (this.cache.size > 2000) this.cache.clear();
      this.cache.set(text, html);
    }
    return html;
  }

  /** A block with text rendered, links opening elsewhere, code copyable. */
  node(text: string, cls = 'md', cache = true): HTMLDivElement {
    const d = el('div', cls);
    d.innerHTML = this.html(text, cache);
    d.querySelectorAll('a').forEach((a) => {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    });
    d.querySelectorAll('pre').forEach((pre) => {
      const b = el('button', 'copy', 'Copy');
      b.type = 'button';
      pre.appendChild(b);
    });
    return d;
  }

  static escape(s: string): string {
    const map: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return s.replace(/[&<>"']/g, (c) => map[c] ?? c);
  }
}
