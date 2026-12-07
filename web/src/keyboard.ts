import type { MashApp } from './app';
import { Saved } from './dom';
import { Ui } from './ui';

/** The shortcuts the help dialog lists, by group. */
const SHORTCUTS: [string, [string, string][]][] = [
  ['Anywhere', [
    ['Type', 'Start a message (type anywhere)'],
    ['/', 'Commands'],
    ['Alt+↑  Alt+↓', 'Previous / next chat'],
    ['Alt+N', 'New chat in this project'],
    ['Alt+M', 'Model and effort'],
    ['Alt+A', 'Attach files'],
    ['F2', 'Rename this chat'],
    ['Ctrl+K', 'Go to the session tree'],
    ['Ctrl+B', 'Show / hide the sidebar'],
    ['PgUp  PgDn  Home  End', 'Scroll the chat'],
    ['Esc Esc', 'Stop everything running in this chat: the agent, its subagents, a ! command'],
    ['?', 'This help'],
  ]],
  ['Session tree', [
    ['↑  ↓  Home  End', 'Move'],
    ['→  ←', 'Unfold / fold, or go to the parent'],
    ['Enter', 'Open, then write'],
    ['F2', 'Rename'],
    ['Del', 'Delete the chat'],
    ['Menu  Shift+F10', 'More actions'],
    ['Ctrl+click  Shift+click', 'Select chats (or drag over them)'],
    ['Space  Shift+↑  Shift+↓', 'Select from the keyboard'],
    ['Ctrl+A', 'Select every chat of the project'],
    ['Del', 'Delete the selected chats'],
  ]],
  ['Message', [
    ['Enter', 'Send'],
    ['Shift+Enter', 'New line'],
    ['Ctrl+Enter', 'While the agent works: stop it and send now'],
    ['↑  ↓', 'Earlier messages (on an empty field)'],
    ['!command', 'Run a shell command'],
  ]],
  ['Menus and dialogs', [
    ['↑  ↓  ←  →', 'Move (← → pick the effort in the model menu)'],
    ['Enter', 'Choose'],
    ['Esc', 'Close'],
  ]],
];

/** Keyboard handles the page-wide shortcuts. */
export class Keyboard {
  /** When Esc was last pressed with something running: twice stops it. */
  private lastEsc = 0;

  constructor(private readonly app: MashApp) {
    addEventListener('keydown', (e) => this.onKey(e));
    app.ui.helpOpen.onclick = () => this.help();
    if (Saved.get('sidebar') === 'hidden' && !Ui.narrow()) app.ui.app.classList.add('sidebar-hidden');
  }

  help(): void {
    this.app.dialogs.help(SHORTCUTS);
  }

  private toggleSidebar(): void {
    const ui = this.app.ui;
    if (Ui.narrow()) {
      ui.setDrawer(!ui.drawerOpen());
      return;
    }
    const hidden = ui.app.classList.toggle('sidebar-hidden');
    Saved.set('sidebar', hidden ? 'hidden' : null);
  }

  private onKey(e: KeyboardEvent): void {
    const app = this.app;
    const ui = app.ui;
    const target = e.target as Element;
    const inField = !!target.closest('input, textarea, select, [contenteditable]');
    if (e.key === 'Escape') {
      this.escape(e);
      return;
    }
    if (app.dialogs.isOpen()) return; // Dialogs keep their keys.
    // Alt shortcuts work everywhere, even while typing.
    if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && (e.code === 'ArrowUp' || e.code === 'ArrowDown')) {
      e.preventDefault();
      app.sidebar.nudgeCurrent(e.code === 'ArrowUp' ? -1 : 1);
      return;
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && /^Digit[1-9]$/.test(e.code)) {
      e.preventDefault();
      // Alt+9 is the last tab, as in browsers.
      const n = Number(e.code.slice(5));
      app.tabs.go(n === 9 ? -1 : n - 1);
      return;
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      switch (e.code) {
        case 'KeyW': app.tabs.closeCurrent(); break;
        case 'Backslash':
          if (app.side.isOpen()) app.side.focus();
          else app.tabs.besideRecent();
          break;
        case 'BracketLeft': app.tabs.step(-1); break;
        case 'BracketRight': app.tabs.step(1); break;
        case 'ArrowUp': app.sidebar.step(-1); break;
        case 'ArrowDown': app.sidebar.step(1); break;
        case 'KeyN': {
          const ws = app.store.cur?.ws || app.store.workspaces[0]?.id;
          if (ws) void app.newSession(ws);
          break;
        }
        case 'KeyM':
          app.slash.close();
          setTimeout(() => void app.models.open(), 0);
          break;
        case 'KeyA': if (app.store.cur) ui.files.click(); break;
        default: return;
      }
      e.preventDefault();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
      if (e.key === 'k') {
        e.preventDefault();
        app.sidebar.focus();
      } else if (e.key === 'b') {
        e.preventDefault();
        this.toggleSidebar();
      }
      return;
    }
    if (inField || app.menu.isOpen() || app.models.isOpen()) return;
    if (target.closest('#projects .tree-row')) return; // The tree has its own keys.
    switch (e.key) {
      case 'F2':
        if (app.store.cur) {
          e.preventDefault();
          app.startRename();
        }
        return;
      case '?':
        e.preventDefault();
        this.help();
        return;
      case '/':
        if (!app.store.cur || !ui.canWrite()) return;
        e.preventDefault();
        app.slash.start();
        return;
      case 'PageUp':
      case 'PageDown':
        e.preventDefault();
        app.chat.scroll(e.key === 'PageUp' ? -1 : 1);
        return;
      case 'Home':
        e.preventDefault();
        ui.chat.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      case 'End':
        e.preventDefault();
        ui.chat.scrollTo({ top: ui.chat.scrollHeight, behavior: 'smooth' });
        return;
      default:
        break;
    }
    // Type anywhere: a printable key lands in the message field.
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && app.store.cur && !target.closest('button, a, .sub, [role=button]')) {
      if (ui.canWrite()) ui.input.focus();
    }
  }

  /** Esc closes what is open, innermost first; twice stops what runs. */
  private escape(e: KeyboardEvent): void {
    const app = this.app;
    if (app.menu.isOpen()) {
      app.menu.close(true);
      return;
    }
    if (app.models.isOpen()) {
      app.models.close();
      app.ui.model.focus();
      return;
    }
    if (app.dialogs.isOpen()) {
      app.dialogs.close();
      return;
    }
    if (app.slash.open) return; // The field closes it.
    if (app.sidebar.clearSelection()) return;
    if (app.ui.drawerOpen()) {
      app.ui.setDrawer(false);
      return;
    }
    if (app.newSub.current()) {
      app.newSub.cancel();
      return;
    }
    const what = app.stopper.running();
    if (what.length && !e.repeat) {
      e.preventDefault();
      if (Date.now() - this.lastEsc < 1500) {
        this.lastEsc = 0;
        app.stopper.stopCurrent();
      } else {
        this.lastEsc = Date.now();
        app.toast('Press Esc again to ' + app.stopper.title(what).replace(/ \(Esc Esc\)$/, '').toLowerCase());
      }
    }
  }
}
