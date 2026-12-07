// How mash writes times, sizes and token counts.

export class Fmt {
  /** The last element of a path. */
  static base(p: string | undefined): string {
    return (p || '').split('/').filter(Boolean).pop() || p || '';
  }

  /** How long ago a Unix time (seconds) was: "now", "5m", "3h", "2d". */
  static ago(ts: number | undefined): string {
    if (!ts) return '';
    const s = Math.max(0, Date.now() / 1000 - ts);
    if (s < 60) return 'now';
    if (s < 3600) return Math.floor(s / 60) + 'm';
    if (s < 86400) return Math.floor(s / 3600) + 'h';
    if (s < 86400 * 30) return Math.floor(s / 86400) + 'd';
    return new Date(ts * 1000).toLocaleDateString();
  }

  static size(n: number): string {
    if (n < 1024) return n + ' B';
    const units = ['KB', 'MB', 'GB'];
    let i = -1;
    do {
      n /= 1024;
      i++;
    } while (n >= 1024 && i < units.length - 1);
    return n.toFixed(n < 10 ? 1 : 0) + ' ' + units[i];
  }

  static tokens(n: number): string {
    return n >= 1000 ? (n / 1000).toFixed(n >= 100000 ? 0 : 1) + 'k' : String(n);
  }

  /** The time of a Unix time (seconds), with the date unless it is today. */
  static time(ts: number | undefined): string {
    if (!ts) return '';
    const d = new Date(ts * 1000);
    const today = new Date().toDateString() === d.toDateString();
    return today
      ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
}
