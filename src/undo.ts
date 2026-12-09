// Undo for what the Habits plugin writes: a check-in, a routine tick, a pause, a won cash-in.
// Pure (no Obsidian imports): the entries carry their own revert, which the plugin supplies.

export interface UndoEntry {
  /** What it undoes, said after "Undone: " — "Drink water +500 ml", "Reading paused". */
  label: string;
  revert: () => Promise<void>;
}

/** The last few changes, newest last. Capped so a long day doesn't hold every closure. */
export class UndoStack {
  private items: UndoEntry[] = [];
  constructor(private cap = 20) {}

  push(entry: UndoEntry): void {
    this.items.push(entry);
    if (this.items.length > this.cap) this.items.splice(0, this.items.length - this.cap);
  }

  /** Take the newest off and run its revert; the label, or null when there's nothing to undo. */
  async undo(): Promise<string | null> {
    const entry = this.items.pop();
    if (!entry) return null;
    await entry.revert();
    return entry.label;
  }

  /** Undo `entry` if it's still the newest (a notice's button), so an older button can't undo a newer change. */
  async undoIfLatest(entry: UndoEntry): Promise<string | null> {
    if (this.items[this.items.length - 1] !== entry) return null;
    return this.undo();
  }

  get size(): number {
    return this.items.length;
  }

  latest(): UndoEntry | null {
    return this.items[this.items.length - 1] ?? null;
  }
}
