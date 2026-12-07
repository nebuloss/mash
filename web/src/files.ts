import { Api } from './api';
import { button, el } from './dom';
import { Diff } from './diff';
import type { MashApp } from './app';
import { Sheet } from './sheet';

/** A version of a file as crush keeps it for a chat. */
interface FileVersion {
  path: string;
  content: string;
  version: number;
  created_at: number;
}

/**
 * FilesChanged lists the files a chat changed, from crush's file history
 * (the first version is the file before the chat touched it), each with
 * its diff from then to now.
 */
export class FilesChanged {
  constructor(private readonly app: MashApp) {}

  async open(ws: string, sid: string): Promise<void> {
    const s = this.app.store.sessionOf(ws, sid);
    const sheet = new Sheet('Files changed', s?.title || '', () => this.app.router.panel(null));
    this.app.router.panel('files');
    sheet.note('Loading…');
    let list: FileVersion[];
    try {
      list = await this.app.api.get<FileVersion[]>(Api.session(ws, sid) + '/history');
    } catch (e) {
      sheet.note('Could not read the history: ' + (e as Error).message);
      return;
    }
    if (!sheet.open) return;
    const byPath = new Map<string, FileVersion[]>();
    for (const f of list || []) {
      const v = byPath.get(f.path) || [];
      v.push(f);
      byPath.set(f.path, v);
    }
    if (!byPath.size) {
      sheet.note('This chat has not changed any file.');
      return;
    }
    const root = this.app.store.workspace(ws)?.path || '';
    const rows = [...byPath.entries()].map(([path, vs]) => {
      vs.sort((a, b) => a.version - b.version || a.created_at - b.created_at);
      const first = vs[0]!;
      const last = vs[vs.length - 1]!;
      // A file the chat created has no version before its first write.
      const created = first.version === 0 && first.content === '' && vs.length > 1;
      const lines = Diff.lines(vs.length > 1 ? first.content : '', last.content);
      return { path, vs, lines, stats: Diff.stats(lines), created, at: last.created_at };
    });
    rows.sort((a, b) => b.at - a.at);
    let add = 0;
    let del = 0;
    for (const r of rows) {
      add += r.stats.add;
      del += r.stats.del;
    }
    sheet.body.replaceChildren(el('p', 'sheet-note', `${rows.length} file${rows.length === 1 ? '' : 's'} · +${add} −${del}`));
    for (const r of rows) {
      const d = el('details', 'file-row');
      const sum = el('summary');
      const rel = root && r.path.startsWith(root + '/') ? r.path.slice(root.length + 1) : r.path;
      sum.append(el('span', 'file-path', rel));
      if (r.created) sum.append(el('span', 'badge', 'new'));
      const st = el('span', 't-stat');
      st.append(el('span', 'plus', '+' + r.stats.add), el('span', 'minus', '−' + r.stats.del));
      sum.append(st, el('span', 'file-vers', `${r.vs.length - 1} edit${r.vs.length === 2 ? '' : 's'}`));
      d.append(sum);
      d.ontoggle = () => {
        if (!d.open || d.childElementCount > 1) return;
        d.append(Diff.node(r.lines));
        const copy = button('text-btn small', 'Copy path');
        copy.onclick = () => void navigator.clipboard?.writeText(r.path);
        d.append(copy);
      };
      sheet.body.append(d);
    }
  }
}
