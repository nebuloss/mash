import { byId } from './dom';

/** Ui holds the page's fixed elements, looked up once. */
export class Ui {
  readonly app = byId('app');
  readonly conn = byId('conn');
  readonly selbar = byId('selbar');
  readonly selclear = byId<HTMLButtonElement>('selclear');
  readonly selcount = byId('selcount');
  readonly seldelete = byId<HTMLButtonElement>('seldelete');
  readonly projects = byId('projects');
  readonly theme = byId('theme');
  readonly helpOpen = byId<HTMLButtonElement>('help-open');
  readonly logout = byId<HTMLButtonElement>('logout');
  readonly sound = byId<HTMLButtonElement>('sound');
  readonly scrim = byId('scrim');
  readonly menu = byId<HTMLButtonElement>('menu');
  readonly back = byId<HTMLButtonElement>('back');
  readonly title = byId<HTMLButtonElement>('title');
  readonly subtitle = byId('subtitle');
  readonly status = byId('status');
  readonly busybar = byId('busybar');
  readonly chat = byId('chat');
  readonly messages = byId('messages');
  readonly queued = byId('queued');
  readonly empty = byId('empty');
  readonly asks = byId('asks');
  readonly todos = byId('todos');
  readonly banner = byId('banner');
  readonly jump = byId<HTMLButtonElement>('jump');
  readonly jumpCount = byId('jump-count');
  readonly composer = byId<HTMLFormElement>('composer');
  readonly composerRow = this.composer.querySelector('.composer-row') as HTMLElement;
  readonly readonly = byId('readonly');
  readonly slash = byId('slash');
  readonly chips = byId('chips');
  readonly progress = byId('progress');
  readonly input = byId<HTMLTextAreaElement>('input');
  readonly files = byId<HTMLInputElement>('files');
  readonly home = byId<HTMLAnchorElement>('home');
  readonly tabs = byId('tabs');
  readonly panes = byId('panes');
  readonly splitter = byId('splitter');
  readonly side = byId('side');
  readonly workarea = byId('workarea');
  readonly dropzones = byId('dropzones');
  readonly subOpts = byId('sub-opts');
  readonly subAccess = byId<HTMLButtonElement>('sub-access');
  readonly subModel = byId<HTMLButtonElement>('sub-model');
  readonly mode = byId<HTMLButtonElement>('mode');
  readonly modeName = byId('mode-name');
  readonly model = byId<HTMLButtonElement>('model');
  readonly modelName = byId('model-name');
  readonly modelPop = byId('model-pop');
  readonly stop = byId<HTMLButtonElement>('stop');
  readonly pause = byId<HTMLButtonElement>('pause');
  readonly pausedNote = byId('paused');
  readonly send = byId<HTMLButtonElement>('send');
  readonly drop = byId('drop');
  readonly dialogScrim = byId('dialog-scrim');
  readonly confirmDialog = byId('confirm-dialog');
  readonly confirmIcon = byId('confirm-icon');
  readonly confirmTitle = byId('confirm-title');
  readonly confirmText = byId('confirm-text');
  readonly confirmCancel = byId<HTMLButtonElement>('confirm-cancel');
  readonly confirmOk = byId<HTMLButtonElement>('confirm-ok');
  readonly helpDialog = byId('help-dialog');
  readonly helpBody = byId('help-body');
  readonly helpClose = byId<HTMLButtonElement>('help-close');
  readonly argsDialog = byId<HTMLFormElement>('args-dialog');
  readonly argsTitle = byId('args-title');
  readonly argsDesc = byId('args-desc');
  readonly argsFields = byId('args-fields');
  readonly argsCancel = byId<HTMLButtonElement>('args-cancel');
  readonly login = byId('login');
  readonly lightbox = byId<HTMLTemplateElement>('tpl-lightbox');

  /** Whether the page is laid out for a phone (the drawer slides in). */
  static narrow(): boolean {
    return matchMedia('(max-width: 860px)').matches;
  }

  /** Whether the device has a mouse rather than a touch screen. */
  static hover(): boolean {
    return matchMedia('(hover: hover)').matches;
  }

  setDrawer(open: boolean): void {
    this.app.classList.toggle('drawer-open', open);
    this.scrim.hidden = !open;
  }

  drawerOpen(): boolean {
    return this.app.classList.contains('drawer-open');
  }

  /** Whether the message field is shown (not for a subagent). */
  canWrite(): boolean {
    return !this.composer.hidden && !this.composerRow.hidden;
  }
}
