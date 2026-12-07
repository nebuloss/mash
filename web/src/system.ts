import { button, el } from './dom';
import type { MashApp } from './app';
import { Fmt } from './format';
import { ICON } from './icons';
import { Toaster } from './toast';
import type { ProcAction, SystemCommand, SystemInfo, Usage } from './types';

/**
 * SystemPanel shows the machine's load and every command crush runs, with
 * what each takes, so a runaway one can be suspended or stopped. It keeps
 * one element across the pages' re-renders and refreshes it every two
 * seconds while a page shows it.
 */
export class SystemPanel {
  private readonly root = el('div', 'system');
  private info: SystemInfo | null = null;
  /** Commands whose processes are listed. */
  private readonly open = new Set<number>();
  /** Only this project's commands, and no machine; null: everything. */
  private ws: string | null = null;
  private loading = false;

  constructor(private readonly app: MashApp) {
    setInterval(() => {
      if (this.shown() && document.visibilityState === 'visible') void this.load();
    }, 2000);
  }

  private shown(): boolean {
    return this.root.isConnected;
  }

  /** The panel, for the overview (no project) or a project's page. */
  node(ws: string | null): HTMLElement {
    const changed = ws !== this.ws;
    this.ws = ws;
    if (changed || !this.info) {
      this.render();
      void this.load();
    }
    return this.root;
  }

  private async load(): Promise<void> {
    if (this.loading) return;
    this.loading = true;
    try {
      this.info = await this.app.api.get<SystemInfo>('/api/system');
    } catch {
      /* Shown as it was; the next tick tries again. */
    } finally {
      this.loading = false;
    }
    this.render();
  }

  private render(): void {
    const i = this.info;
    const parts: Node[] = [];
    if (!i) {
      parts.push(el('p', 'project-none', 'Reading the system…'));
      this.root.replaceChildren(...parts);
      return;
    }
    if (this.ws === null) parts.push(this.machine(i));
    parts.push(this.commands(i));
    this.root.replaceChildren(...parts);
  }

  private static bar(frac: number): HTMLElement {
    const b = el('div', 'sys-bar' + (frac > 0.9 ? ' hot' : frac > 0.7 ? ' warm' : ''));
    const f = el('div', 'sys-fill');
    f.style.width = (Math.min(1, Math.max(0, frac)) * 100).toFixed(1) + '%';
    b.append(f);
    return b;
  }

  private static tile(name: string, value: string, sub: string, frac?: number): HTMLElement {
    const t = el('div', 'sys-tile');
    t.append(el('div', 'sys-name', name), el('div', 'sys-value', value));
    if (frac !== undefined) t.append(SystemPanel.bar(frac));
    t.append(el('div', 'sys-sub', sub));
    return t;
  }

  private static uptime(s: number): string {
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
  }

  private static pct(n: number): string {
    return (n < 10 ? n.toFixed(1) : n.toFixed(0)) + '%';
  }

  /** The machine: CPU, memory, swap, and what crush and mash take. */
  private machine(i: SystemInfo): HTMLElement {
    const h = i.host;
    const box = el('section', 'sys-machine');
    const head = el('h3', 'sys-title');
    head.textContent = `${h.hostname || 'This machine'} · up ${SystemPanel.uptime(h.uptime)}`;
    const tiles = el('div', 'sys-tiles');
    tiles.append(SystemPanel.tile('CPU', SystemPanel.pct(h.cpu), `${h.cpus} core${h.cpus === 1 ? '' : 's'} · load ${h.load.map((x) => x.toFixed(2)).join(' ')}`, h.cpu / 100));
    const used = h.mem_total - h.mem_avail;
    tiles.append(SystemPanel.tile('Memory', Fmt.size(used), `of ${Fmt.size(h.mem_total)} · ${Fmt.size(h.mem_avail)} free`, h.mem_total ? used / h.mem_total : 0));
    if (h.swap_total) {
      const su = h.swap_total - h.swap_free;
      tiles.append(SystemPanel.tile('Swap', Fmt.size(su), `of ${Fmt.size(h.swap_total)}`, su / h.swap_total));
    }
    const self = (u: Usage | undefined): string => (u ? `${SystemPanel.pct(u.cpu)} CPU · ${Fmt.size(u.rss)}` : 'not running');
    tiles.append(SystemPanel.tile('crush', i.crush ? Fmt.size(i.crush.rss) : '—', self(i.crush) + (i.crush?.threads ? ` · ${i.crush.threads} threads` : '')));
    tiles.append(SystemPanel.tile('mash', i.mash ? Fmt.size(i.mash.rss) : '—', self(i.mash)));
    box.append(head, tiles);
    return box;
  }

  /** The commands crush runs, busiest first, each with its controls. */
  private commands(i: SystemInfo): HTMLElement {
    const box = el('section', 'sys-commands');
    const list = i.commands.filter((c) => this.ws === null || c.ws === this.ws).sort((a, b) => b.cpu - a.cpu || b.start - a.start);
    const total = list.reduce((a, c) => ({ cpu: a.cpu + c.cpu, rss: a.rss + c.rss }), { cpu: 0, rss: 0 });
    const head = el('h3', 'sys-title');
    head.textContent = list.length ? `Commands crush runs (${list.length}) · ${SystemPanel.pct(total.cpu)} CPU · ${Fmt.size(total.rss)}` : 'Commands crush runs';
    box.append(head);
    if (!i.supported) {
      box.append(el('p', 'project-none', 'Only shown on Linux.'));
      return box;
    }
    if (!list.length) {
      box.append(el('p', 'project-none', i.crush ? 'Nothing running right now.' : 'crush is not running.'));
      return box;
    }
    for (const c of list) box.append(this.command(c));
    return box;
  }

  private command(c: SystemCommand): HTMLElement {
    const app = this.app;
    const row = el('div', 'sys-cmd' + (c.suspended ? ' suspended' : '') + (c.cpu > 50 ? ' hot' : ''));
    const main = el('div', 'sys-cmd-main');
    const toggle = button('sys-cmd-text', '');
    toggle.title = this.open.has(c.pid) ? 'Hide its processes' : 'Show its processes';
    toggle.innerHTML = this.open.has(c.pid) ? ICON.chevDown : ICON.chevRight;
    toggle.append(el('code', null, SystemPanel.cmdline(c.argv)));
    toggle.onclick = () => {
      if (this.open.has(c.pid)) this.open.delete(c.pid);
      else this.open.add(c.pid);
      this.render();
    };
    const meta: string[] = [];
    const w = c.ws ? app.store.workspace(c.ws) : null;
    meta.push(w ? Fmt.base(w.path) : c.cwd || '?');
    meta.push('started ' + Fmt.ago(c.start));
    meta.push(`${c.procs.length} process${c.procs.length === 1 ? '' : 'es'}`);
    if (c.suspended) meta.unshift('suspended');
    const info = el('div', 'sys-cmd-meta', meta.join(' · '));
    main.append(toggle, info);
    const nums = el('div', 'sys-nums');
    nums.append(el('span', 'sys-cpu', SystemPanel.pct(c.cpu)), el('span', 'sys-rss', Fmt.size(c.rss)));
    const acts = el('div', 'sys-acts');
    const act = (a: ProcAction, icon: string, title: string, danger = false): void => {
      const b = button('icon-btn small' + (danger ? ' danger' : ''), '');
      b.innerHTML = icon;
      b.title = title;
      b.onclick = () => void this.act(c, a);
      acts.append(b);
    };
    if (c.suspended) act('resume', ICON.play, 'Resume');
    else act('suspend', ICON.pause, 'Suspend (pause it, keeping its state)');
    act('stop', ICON.stop, 'Stop (terminate, then kill after 3 s)', true);
    row.append(main, nums, acts);
    if (this.open.has(c.pid)) {
      const ps = el('div', 'sys-procs');
      for (const p of [...c.procs].sort((a, b) => a.pid - b.pid)) {
        const r = el('div', 'sys-proc');
        r.append(
          el('span', 'sys-pid', String(p.pid)),
          el('code', null, SystemPanel.cmdline(p.argv)),
          el('span', 'sys-cpu', SystemPanel.pct(p.cpu)),
          el('span', 'sys-rss', Fmt.size(p.rss)),
        );
        if (p.state === 'T') r.classList.add('suspended');
        ps.append(r);
      }
      row.append(ps);
    }
    return row;
  }

  private static cmdline(argv: string[]): string {
    const s = argv.map((a) => (/[\s"'$]/.test(a) ? JSON.stringify(a) : a)).join(' ');
    return s.length > 300 ? s.slice(0, 300) + '…' : s;
  }

  private async act(c: SystemCommand, a: ProcAction): Promise<void> {
    if (a === 'stop') {
      const yes = await this.app.dialogs.confirm({
        title: 'Stop this command?',
        text: SystemPanel.cmdline(c.argv).slice(0, 200),
        ok: 'Stop',
        danger: true,
      });
      if (!yes) return;
    }
    try {
      await this.app.api.post(`/api/procs/${c.pid}`, { action: a });
      Toaster.show(a === 'stop' ? 'Stopping…' : a === 'suspend' ? 'Suspended' : 'Resumed');
    } catch (e) {
      Toaster.show((e as Error).message, true);
    }
    setTimeout(() => void this.load(), 400);
  }
}
