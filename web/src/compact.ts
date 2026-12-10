import { Api } from './api';
import { button, el } from './dom';
import { Sheet } from './sheet';
import { Toaster } from './toast';
import type { MashApp } from './app';

/** A compaction crush wrote and has not adopted yet. */
interface Preview {
  checkpoint_id: string;
  text: string;
  replaced: number;
  kept: number;
  prompt_tokens: number;
}

/**
 * Compactor compacts a chat as crush 1.0 does: with what the summary
 * should keep in mind, shown before it is adopted, and undone afterwards.
 */
export class Compactor {
  constructor(private readonly app: MashApp) {}

  private url(ws: string, sid: string): string {
    return Api.session(ws, sid) + '/compact';
  }

  /** Opens the compaction sheet for a chat. */
  open(ws: string, sid: string): void {
    let preview: Preview | null = null;
    let busy = false;
    const sheet = new Sheet('Compact this chat', 'Summarize the older part to free the context; the recent part stays word for word.', () => {
      // A preview left unanswered is thrown away.
      if (preview) void this.app.api.delete(this.url(ws, sid) + '/preview/' + encodeURIComponent(preview.checkpoint_id)).catch(() => {});
    });

    const form = (): void => {
      preview = null;
      const wrap = el('div', 'field-outlined compact-field');
      const lab = el('label', null, 'Keep in mind (optional)');
      const ta = el('textarea');
      ta.id = 'compact-instructions';
      ta.rows = 3;
      ta.maxLength = 4000;
      ta.placeholder = 'e.g. keep the deployment steps and the open bugs';
      lab.htmlFor = ta.id;
      wrap.append(lab, ta);
      const acts = el('div', 'compact-acts');
      const now = button('text-btn', 'Compact now');
      const look = button('text-btn primary', 'Preview');
      now.title = 'Compact without looking at the summary first';
      acts.append(now, look);
      const parts: Node[] = [wrap, el('p', 'sheet-note', 'Preview writes the summary first, so you can read it before it replaces anything.'), acts];
      if (this.app.store.sessionOf(ws, sid)?.summary_message_id) parts.push(this.undoRow(ws, sid, sheet));
      sheet.body.replaceChildren(...parts);
      ta.focus();
      ta.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          look.click();
        }
      });

      now.onclick = async () => {
        if (busy) return;
        busy = true;
        sheet.close();
        Toaster.show('Compacting this chat…');
        try {
          await this.app.api.post(this.url(ws, sid), { instructions: ta.value });
        } catch (e) {
          Toaster.show('Could not compact: ' + (e as Error).message, true);
        } finally {
          busy = false;
        }
      };
      look.onclick = async () => {
        if (busy) return;
        busy = true;
        const instructions = ta.value;
        const wait = el('div', 'compact-wait');
        wait.append(el('span', 'spinner'), el('span', null, 'Writing the summary… this can take a minute.'));
        sheet.body.replaceChildren(wait);
        try {
          const p = await this.app.api.post<Preview>(this.url(ws, sid), { instructions, preview: true });
          if (!sheet.open) {
            // Closed while it was written: nobody will answer it.
            void this.app.api.delete(this.url(ws, sid) + '/preview/' + encodeURIComponent(p.checkpoint_id)).catch(() => {});
            return;
          }
          show(p);
        } catch (e) {
          if (sheet.open) {
            form();
            Toaster.show('Could not write the summary: ' + (e as Error).message, true);
          }
        } finally {
          busy = false;
        }
      };
    };

    const show = (p: Preview): void => {
      preview = p;
      const stats = el('div', 'compact-stats');
      stats.append(el('span', 'chip', `Replaces ${p.replaced} message${p.replaced === 1 ? '' : 's'}`));
      if (p.kept) stats.append(el('span', 'chip', `Keeps the last ${p.kept} word for word`));
      const text = this.app.md.node(p.text || '(empty summary)', 'md compact-text', true);
      const acts = el('div', 'compact-acts');
      const discard = button('text-btn', 'Discard');
      const accept = button('text-btn primary', 'Compact');
      acts.append(discard, accept);
      sheet.body.replaceChildren(stats, el('div', 'sheet-h', 'Summary'), text, acts);
      accept.focus();
      discard.onclick = async () => {
        const id = p.checkpoint_id;
        preview = null;
        form();
        await this.app.api.delete(this.url(ws, sid) + '/preview/' + encodeURIComponent(id)).catch(() => {});
      };
      accept.onclick = async () => {
        accept.disabled = discard.disabled = true;
        try {
          await this.app.api.post(this.url(ws, sid) + '/accept', p);
          preview = null;
          sheet.close();
          Toaster.show('Chat compacted');
        } catch (e) {
          accept.disabled = discard.disabled = false;
          Toaster.show('Could not compact: ' + (e as Error).message, true);
        }
      };
    };

    form();
  }

  private undoRow(ws: string, sid: string, sheet: Sheet): HTMLElement {
    const row = el('div', 'compact-undo');
    row.append(el('span', null, 'This chat was compacted before.'));
    const b = button('text-btn', 'Undo the last compaction');
    b.onclick = async () => {
      sheet.close();
      await this.undo(ws, sid);
    };
    row.append(b);
    return row;
  }

  /** Brings back what the chat's latest compaction replaced. */
  async undo(ws: string, sid: string): Promise<void> {
    const yes = await this.app.dialogs.confirm({
      title: 'Undo the compaction?',
      text: 'The messages it summarized come back and the summary goes away. The chat uses more context again.',
      ok: 'Undo',
      icon: 'undo',
    });
    if (!yes) return;
    try {
      await this.app.api.delete(this.url(ws, sid));
      Toaster.show('Compaction undone');
    } catch (e) {
      Toaster.show('Could not undo: ' + (e as Error).message, true);
    }
  }
}
