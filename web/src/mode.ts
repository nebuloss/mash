import { el } from './dom';
import type { MashApp } from './app';
import type { MenuEntry } from './menu';
import { Toaster } from './toast';

export type PermissionMode = 'normal' | 'yolo' | 'sysadmin';

const LABEL: Record<PermissionMode, string> = {
  normal: 'Ask before tools',
  yolo: 'Allow every tool (yolo)',
  sysadmin: 'Sysadmin',
};

const HINT: Record<PermissionMode, string> = {
  normal: 'The agent asks before running commands or changing files.',
  yolo: 'The agent runs every tool without asking, in every chat of this project.',
  sysadmin: "Crush's sysadmin mode: every tool, privileged commands included, without asking.",
};

/**
 * ModeSwitch shows and changes a project's permission mode: whether crush
 * asks before the agent's tool calls. A project not asking gets a warning
 * chip in the top bar.
 */
export class ModeSwitch {
  private readonly modes = new Map<string, PermissionMode>();

  constructor(private readonly app: MashApp) {}

  get(ws: string): PermissionMode {
    return this.modes.get(ws) || 'normal';
  }

  async load(ws: string): Promise<void> {
    try {
      const info = await this.app.api.get<{ permission_mode?: string }>(`/api/ws/${ws}/info`);
      this.set(ws, info.permission_mode);
    } catch {
      /* Shown as asking: crush's default. */
    }
  }

  /** Learns a mode from crush (an event or a read). */
  set(ws: string, mode: string | undefined): void {
    const m: PermissionMode = mode === 'yolo' || mode === 'sysadmin' ? mode : 'normal';
    if (this.modes.get(ws) === m) return;
    this.modes.set(ws, m);
    if (this.app.store.cur?.ws === ws) this.app.header.render();
  }

  /** The warning chip for the top bar, or null when crush asks. */
  chip(ws: string): HTMLElement | null {
    const m = this.get(ws);
    if (m === 'normal') return null;
    const c = el('button', 'chip-status warn', m === 'yolo' ? 'Not asking' : 'Sysadmin');
    c.type = 'button';
    c.title = HINT[m] + '\nClick to change.';
    c.onclick = (e) => {
      const r = c.getBoundingClientRect();
      e.stopPropagation();
      this.app.menu.open(r.left, r.bottom + 4, this.entries(ws));
    };
    return c;
  }

  /** Menu entries to pick a project's mode. */
  entries(ws: string): MenuEntry[] {
    const cur = this.get(ws);
    return (Object.keys(LABEL) as PermissionMode[]).map((m) => ({
      icon: m === cur ? 'checkBox' : 'selectIcon',
      label: LABEL[m],
      ...(m !== 'normal' ? { danger: true } : {}),
      run: () => void this.change(ws, m),
    }));
  }

  private async change(ws: string, mode: PermissionMode): Promise<void> {
    if (mode === this.get(ws)) return;
    if (mode !== 'normal') {
      const yes = await this.app.dialogs.confirm({
        title: LABEL[mode] + '?',
        text: HINT[mode] + ' It lasts until you switch back or crush restarts.',
        ok: 'Switch',
        icon: 'bolt',
        danger: true,
      });
      if (!yes) return;
    }
    try {
      await this.app.api.post(`/api/ws/${ws}/permissions/mode`, { mode });
      this.set(ws, mode);
      Toaster.show(LABEL[mode]);
    } catch (e) {
      Toaster.show('Could not switch: ' + (e as Error).message, true);
    }
  }
}
