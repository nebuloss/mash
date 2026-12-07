import { button, el } from './dom';
import type { MashApp } from './app';
import { Sheet } from './sheet';
import { Toaster } from './toast';

interface LSPInfo { name: string; state: number; error?: string; diagnostic_count?: number }
interface MCPInfo { name: string; state: string; error?: string; tool_count?: number; prompt_count?: number; resource_count?: number }
interface Diagnostic { range?: { start?: { line?: number; character?: number } }; severity?: number; message?: string; source?: string }

const LSP_STATE = ['not started', 'starting', 'ready', 'error', 'stopped', 'disabled'];
const SEVERITY = ['', 'error', 'warning', 'info', 'hint'];

/**
 * ProjectHealth shows a project's language servers and MCP servers: their
 * state, errors and diagnostics, and starts an MCP server that is down.
 * It follows crush's lsp_event and mcp_event while open.
 */
export class ProjectHealth {
  private sheet: Sheet | null = null;
  private ws = '';
  private timer = 0;

  constructor(private readonly app: MashApp) {}

  open(ws: string): void {
    const w = this.app.store.workspace(ws);
    this.ws = ws;
    this.sheet = new Sheet('Project health', w?.path, () => {
      this.sheet = null;
      this.app.router.panel(null);
    });
    this.app.router.panel('health');
    this.sheet.note('Loading…');
    void this.load();
  }

  /** An LSP or MCP event: reload the open sheet, at most twice a second. */
  changed(ws: string): void {
    if (!this.sheet?.open || ws !== this.ws || this.timer) return;
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      void this.load();
    }, 500);
  }

  private async load(): Promise<void> {
    const sheet = this.sheet;
    const ws = this.ws;
    if (!sheet) return;
    const [lsps, mcps] = await Promise.all([
      this.app.api.get<Record<string, LSPInfo>>(`/api/ws/${ws}/lsps`).catch(() => null),
      this.app.api.get<Record<string, MCPInfo>>(`/api/ws/${ws}/mcp/states`).catch(() => null),
    ]);
    if (!sheet.open) return;
    // Keep open diagnostics open.
    const openRows = new Set([...sheet.body.querySelectorAll<HTMLDetailsElement>('details[open]')].map((d) => d.dataset.key || ''));
    sheet.body.replaceChildren();
    sheet.body.append(el('h3', 'sheet-h', 'Language servers'));
    const ls = Object.values(lsps || {}).sort((a, b) => a.name.localeCompare(b.name));
    if (!lsps) sheet.body.append(el('p', 'sheet-note', 'Could not read them.'));
    else if (!ls.length) sheet.body.append(el('p', 'sheet-note', 'None configured.'));
    for (const l of ls) sheet.body.append(this.lspRow(ws, l, openRows));
    sheet.body.append(el('h3', 'sheet-h', 'MCP servers'));
    const ms = Object.values(mcps || {}).sort((a, b) => a.name.localeCompare(b.name));
    if (!mcps) sheet.body.append(el('p', 'sheet-note', 'Could not read them.'));
    else if (!ms.length) sheet.body.append(el('p', 'sheet-note', 'None configured.'));
    for (const m of ms) sheet.body.append(this.mcpRow(ws, m));
  }

  private static dot(kind: 'ok' | 'warn' | 'err' | 'off'): HTMLElement {
    return el('span', 'h-dot ' + kind);
  }

  private lspRow(ws: string, l: LSPInfo, openRows: Set<string>): HTMLElement {
    const state = LSP_STATE[l.state] || String(l.state);
    const kind = l.state === 2 ? (l.diagnostic_count ? 'warn' : 'ok') : l.state === 3 ? 'err' : 'off';
    const d = el('details', 'h-row');
    d.dataset.key = 'lsp:' + l.name;
    const sum = el('summary');
    sum.append(ProjectHealth.dot(kind), el('span', 'h-name', l.name), el('span', 'h-state', state + (l.diagnostic_count ? ` · ${l.diagnostic_count} diagnostic${l.diagnostic_count === 1 ? '' : 's'}` : '')));
    d.append(sum);
    if (l.error) d.append(el('pre', 'ask-code', l.error));
    if (!l.diagnostic_count && !l.error) {
      sum.classList.add('static');
      return d;
    }
    const fill = async (): Promise<void> => {
      if (!l.diagnostic_count || d.querySelector('.diags')) return;
      const box = el('div', 'diags', 'Loading…');
      d.append(box);
      try {
        const all = await this.app.api.get<Record<string, Diagnostic[]>>(`/api/ws/${ws}/lsps/${encodeURIComponent(l.name)}/diagnostics`);
        box.replaceChildren();
        const root = this.app.store.workspace(ws)?.path || '';
        for (const [uri, list] of Object.entries(all || {})) {
          let path = decodeURIComponent(uri.replace(/^file:\/\//, ''));
          if (root && path.startsWith(root + '/')) path = path.slice(root.length + 1);
          for (const g of list || []) {
            const row = el('div', 'diag ' + (SEVERITY[g.severity || 0] || ''));
            const at = g.range?.start;
            row.append(el('span', 'diag-where', `${path}${at ? `:${(at.line || 0) + 1}:${(at.character || 0) + 1}` : ''}`), el('span', 'diag-msg', (g.source ? `[${g.source}] ` : '') + (g.message || '')));
            box.append(row);
          }
        }
        if (!box.childElementCount) box.textContent = 'No diagnostics right now.';
      } catch (e) {
        box.textContent = 'Could not read them: ' + (e as Error).message;
      }
    };
    d.ontoggle = () => {
      if (d.open) void fill();
    };
    if (openRows.has(d.dataset.key)) {
      d.open = true;
      void fill();
    }
    return d;
  }

  private mcpRow(ws: string, m: MCPInfo): HTMLElement {
    const kind = m.state === 'connected' ? 'ok' : m.state === 'error' || m.state === 'needs auth' ? 'err' : m.state === 'starting' ? 'warn' : 'off';
    const row = el('div', 'h-row h-flat');
    const counts = [m.tool_count && `${m.tool_count} tools`, m.prompt_count && `${m.prompt_count} prompts`, m.resource_count && `${m.resource_count} resources`].filter(Boolean).join(', ');
    row.append(ProjectHealth.dot(kind), el('span', 'h-name', m.name), el('span', 'h-state', m.state + (counts ? ` · ${counts}` : '')));
    if (m.state !== 'connected' && m.state !== 'starting') {
      const b = button('text-btn small', m.state === 'needs auth' ? 'Sign in (terminal)' : 'Start');
      b.disabled = m.state === 'needs auth';
      b.onclick = async () => {
        b.disabled = true;
        try {
          await this.app.api.post(`/api/ws/${ws}/mcp/start`, { name: m.name });
          Toaster.show(`Starting ${m.name}…`);
        } catch (e) {
          Toaster.show(`Could not start ${m.name}: ` + (e as Error).message, true);
        }
        void this.load();
      };
      row.append(b);
    }
    if (m.error) {
      const wrap = el('div', 'h-wrap');
      wrap.append(row, el('pre', 'ask-code', m.error));
      return wrap;
    }
    return row;
  }
}
