/**
 * Selection is the chats picked for bulk actions, as "ws/sid". The anchor
 * is where a Shift range starts. In select mode (from the menu, on touch
 * screens) taps toggle instead of opening.
 */
export class Selection {
  readonly set = new Set<string>();
  anchor: string | null = null;
  mode = false;

  get size(): number {
    return this.set.size;
  }

  has(key: string): boolean {
    return this.set.has(key);
  }

  toggle(key: string): void {
    if (this.set.has(key)) this.set.delete(key);
    else this.set.add(key);
    this.anchor = key;
    if (!this.set.size) this.mode = false;
  }

  /** Selects the chats between two, in the order keys gives. */
  range(keys: string[], from: string | null, to: string, add: boolean): void {
    let a = from ? keys.indexOf(from) : -1;
    const b = keys.indexOf(to);
    if (a < 0) a = b;
    if (b < 0) return;
    if (!add) this.set.clear();
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) {
      const k = keys[i];
      if (k) this.set.add(k);
    }
  }

  /** Clears it; false when there was nothing to clear. */
  clear(): boolean {
    if (!this.set.size && !this.mode) return false;
    this.set.clear();
    this.mode = false;
    this.anchor = null;
    return true;
  }
}
