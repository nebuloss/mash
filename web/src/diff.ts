import { el } from './dom';

/** One line of a diff: kept (' '), removed ('-') or added ('+'). */
export interface DiffLine {
  op: ' ' | '-' | '+';
  text: string;
}

/**
 * Diff computes and draws line diffs: of a file's old and new text, as
 * crush's edit calls and edit permissions carry, or a unified diff crush
 * already wrote (its write calls).
 */
export class Diff {
  /** Above this many line pairs, the diff is everything removed then added. */
  private static readonly MAX_CELLS = 4_000_000;

  /** The lines of a against b, by longest common subsequence. */
  static lines(a: string, b: string): DiffLine[] {
    // No text is no lines (a new or emptied file), not one empty line.
    // A final newline ends the last line; it does not start another.
    const split = (s: string): string[] => (s === '' ? [] : s.replace(/\n$/, '').split('\n'));
    const x = split(a);
    const y = split(b);
    // Common head and tail first: an edit usually touches a few lines.
    let head = 0;
    while (head < x.length && head < y.length && x[head] === y[head]) head++;
    let tail = 0;
    while (tail < x.length - head && tail < y.length - head && x[x.length - 1 - tail] === y[y.length - 1 - tail]) tail++;
    const xs = x.slice(head, x.length - tail);
    const ys = y.slice(head, y.length - tail);
    const out: DiffLine[] = x.slice(0, head).map((text) => ({ op: ' ', text }));
    if (xs.length * ys.length > Diff.MAX_CELLS) {
      for (const text of xs) out.push({ op: '-', text });
      for (const text of ys) out.push({ op: '+', text });
    } else {
      const n = xs.length;
      const m = ys.length;
      // lcs[i][j]: common length of xs[i:] and ys[j:], one flat array.
      const w = m + 1;
      const lcs = new Uint32Array((n + 1) * w);
      for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) {
          lcs[i * w + j] = xs[i] === ys[j] ? (lcs[(i + 1) * w + j + 1] ?? 0) + 1 : Math.max(lcs[(i + 1) * w + j] ?? 0, lcs[i * w + j + 1] ?? 0);
        }
      }
      let i = 0;
      let j = 0;
      while (i < n || j < m) {
        if (i < n && j < m && xs[i] === ys[j]) {
          out.push({ op: ' ', text: xs[i++] ?? '' });
          j++;
        } else if (i < n && (j >= m || (lcs[(i + 1) * w + j] ?? 0) >= (lcs[i * w + j + 1] ?? 0))) {
          // Removed lines first, as diffs read.
          out.push({ op: '-', text: xs[i++] ?? '' });
        } else {
          out.push({ op: '+', text: ys[j++] ?? '' });
        }
      }
    }
    for (const text of x.slice(x.length - tail)) out.push({ op: ' ', text });
    return out;
  }

  /** The lines of a unified diff, headers and hunk marks left out. */
  static parseUnified(diff: string): DiffLine[] {
    const out: DiffLine[] = [];
    for (const l of diff.split('\n')) {
      if (l.startsWith('+++') || l.startsWith('---') || l.startsWith('diff ') || l.startsWith('index ')) continue;
      if (l.startsWith('@@')) {
        // Between hunks only: the first one needs no gap mark.
        if (out.length) out.push({ op: ' ', text: '⋯' });
        continue;
      }
      const c = l[0];
      if (c === '+' || c === '-') out.push({ op: c, text: l.slice(1) });
      else if (c === ' ') out.push({ op: ' ', text: l.slice(1) });
      else if (l === '\\ No newline at end of file') continue;
      else if (l) out.push({ op: ' ', text: l });
    }
    return out;
  }

  /** Counts of added and removed lines. */
  static stats(lines: DiffLine[]): { add: number; del: number } {
    let add = 0;
    let del = 0;
    for (const l of lines) {
      if (l.op === '+') add++;
      else if (l.op === '-') del++;
    }
    return { add, del };
  }

  /** Draws a diff, with unchanged runs cut down to `context` lines around changes. */
  static node(lines: DiffLine[], context = 3): HTMLElement {
    const pre = el('pre', 'diff');
    const keep = new Uint8Array(lines.length);
    lines.forEach((l, i) => {
      if (l.op === ' ') return;
      for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k++) keep[k] = 1;
    });
    let skipped = 0;
    const flush = (): void => {
      if (!skipped) return;
      pre.append(el('span', 'd-skip', `⋯ ${skipped} unchanged line${skipped === 1 ? '' : 's'}\n`));
      skipped = 0;
    };
    lines.forEach((l, i) => {
      if (!keep[i]) {
        skipped++;
        return;
      }
      flush();
      const cls = l.op === '+' ? 'd-add' : l.op === '-' ? 'd-del' : 'd-ctx';
      pre.append(el('span', cls, `${l.op} ${l.text}\n`));
    });
    flush();
    if (!lines.some((l) => l.op !== ' ')) pre.replaceChildren(el('span', 'd-skip', 'No changes'));
    return pre;
  }
}
