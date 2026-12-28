import { App, normalizePath, TFile, TFolder } from "obsidian";
import { BrewinHabitsSettings } from "./settings";
import { habitFromFrontmatter, HABIT_TAG, withMarked, withValue, withNote } from "./habit";
import { withAdded } from "./stack";
import { todayISO } from "./dates";
import { Habit, HabitKind, HabitMode, HabitPolarity } from "./types";
import { notesIn } from "./notesIn";

export interface NewHabitFields {
  title: string;
  cadence: string;
  kind: HabitKind;
  polarity: HabitPolarity;
  target: number;
  unit: string;
  step: number;
  /** "HH:MM" or null. */
  remindAt?: string | null;
  pillar?: string | null;
  /** Human writes `mode: human`; Robot (the default) writes nothing. */
  mode?: HabitMode;
}

/** What one write changed: the habit as the file had it just before, and just after. */
export interface HabitChange {
  before: Habit;
  after: Habit;
}

export class HabitStore {
  /**
   * Values this store has just written, keyed by path. Obsidian's metadata cache re-indexes a file
   * some time AFTER a write resolves, so a read straight after a tap would still see the old log —
   * which is how taps once earned no points and a quick second ＋ overwrote the first. Reads apply
   * these until the cache reports the file changed (`forget`), at which point the cache is current.
   */
  private written = new Map<string, Partial<Pick<Habit, "log" | "active" | "notes" | "mode" | "polarity">>>();

  constructor(private app: App, private settings: BrewinHabitsSettings) {}

  getHabits(): Habit[] {
    const folder = this.settings.habitsFolder;
    const out: Habit[] = [];
    for (const file of notesIn(this.app, folder)) {
      const cache = this.app.metadataCache.getFileCache(file);
      const fm = (cache?.frontmatter ?? {}) as Record<string, unknown>;
      const tags = tagList(fm, cache);
      if (!tags.includes(HABIT_TAG)) continue;
      const habit = habitFromFrontmatter(fm, file.path, file.basename);
      out.push({ ...habit, ...this.written.get(file.path) });
    }
    return out.sort((a, b) => a.title.localeCompare(b.title));
  }

  /** The metadata cache has caught up with `path` (or it was deleted/renamed) — trust it again. */
  forget(path: string): void {
    this.written.delete(path);
  }

  getByPath(path: string): Habit | null {
    return this.getHabits().find((h) => h.path === path) ?? null;
  }

  private async ensureFolder(path: string): Promise<void> {
    const norm = normalizePath(path);
    if (this.app.vault.getAbstractFileByPath(norm) instanceof TFolder) return;
    if (this.app.vault.getAbstractFileByPath(norm)) return;
    try {
      await this.app.vault.createFolder(norm);
    } catch {
      /* ignore */
    }
  }

  private uniquePath(folder: string, title: string): string {
    const safe = title.replace(/[\\/:*?"<>|#^[\]]/g, "").trim() || "Habit";
    let p = normalizePath(`${folder}/${safe}.md`);
    let n = 2;
    while (this.app.vault.getAbstractFileByPath(p)) p = normalizePath(`${folder}/${safe} ${n++}.md`);
    return p;
  }

  async createHabit(f: NewHabitFields): Promise<TFile> {
    await this.ensureFolder(this.settings.habitsFolder);
    const path = this.uniquePath(this.settings.habitsFolder, f.title);
    const today = todayISO();
    const lines = [
      "---",
      'up: "[[Habits]]"',
      "tags:",
      `  - ${HABIT_TAG}`,
      `cadence: "${f.cadence}"`,
      `kind: ${f.kind}`,
      `polarity: ${f.polarity}`,
    ];
    if (f.polarity === "track") {
      if (f.kind === "count") lines.push(`unit: ${f.unit}`, `step: ${f.step}`); // no target to reach
    } else if (f.kind === "count") {
      lines.push(`target: ${f.target}`, `unit: ${f.unit}`, `step: ${f.step}`);
    } else if (f.polarity === "avoid") {
      lines.push(`target: ${f.target}`); // a binary vice's allowance (normally 0)
    }
    if (f.mode === "human") lines.push("mode: human");
    if (f.remindAt) lines.push(`remind_at: "${f.remindAt}"`);
    if (f.pillar) lines.push(`pillar: ${JSON.stringify(f.pillar)}`);
    lines.push("log:", "active: true", `created: ${today}`, `modified: ${today}`, "---", "", `# ${f.title}`, "");
    return this.app.vault.create(path, lines.join("\n"));
  }

  private fileFor(habit: Habit): TFile | null {
    const f = this.app.vault.getAbstractFileByPath(habit.path);
    return f instanceof TFile ? f : null;
  }

  /**
   * Read-modify-write one habit's log against the FILE's current frontmatter, inside the same
   * `processFrontMatter` call that writes it — never against a possibly-stale cached copy. Returns
   * the habit as it was before and after, for the reward engine to settle.
   */
  private async applyLog(habit: Habit, change: (current: Habit) => Record<string, number>): Promise<HabitChange | null> {
    const file = this.fileFor(habit);
    if (!file) return null;
    let result = null as HabitChange | null;
    await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
      const before = habitFromFrontmatter(fm, file.path, file.basename);
      const log = change(before);
      // Write a plain sorted object so the YAML stays tidy.
      const sorted: Record<string, number> = {};
      for (const k of Object.keys(log).sort()) sorted[k] = log[k];
      fm.log = sorted;
      fm.modified = todayISO();
      result = { before, after: { ...before, log: sorted } };
    });
    if (result) this.written.set(file.path, { ...this.written.get(file.path), log: result.after.log });
    return result;
  }

  async mark(habit: Habit, action: "toggle" | "inc" | "dec" | "clear", dateISO = todayISO()): Promise<HabitChange | null> {
    return this.applyLog(habit, (current) => withMarked(current, dateISO, action));
  }

  /** Add `delta` to one day — a routine's tick (an amount, or ±1 for a yes/no habit). */
  async add(habit: Habit, delta: number, dateISO = todayISO()): Promise<HabitChange | null> {
    return this.applyLog(habit, (current) => withAdded(current, dateISO, delta));
  }

  /** Set an absolute value for one day (back-filling a forgotten day). */
  async setValue(habit: Habit, dateISO: string, value: number): Promise<HabitChange | null> {
    return this.applyLog(habit, (current) => withValue(current, dateISO, value));
  }

  /** Write (or, blank, remove) the note on one day, against the note's current frontmatter. */
  async setNote(habit: Habit, dateISO: string, text: string): Promise<void> {
    const file = this.fileFor(habit);
    if (!file) return;
    let notes: Record<string, string> = {};
    await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
      const current = habitFromFrontmatter(fm, file.path, file.basename);
      notes = withNote(current.notes, dateISO, text);
      if (Object.keys(notes).length) fm.notes = notes;
      else delete fm.notes;
      fm.modified = todayISO();
    });
    this.written.set(file.path, { ...this.written.get(file.path), notes });
  }

  /** Robot or Human mode. Robot is the default, so it removes the property rather than writing it. */
  async setMode(habit: Habit, mode: HabitMode): Promise<void> {
    const file = this.fileFor(habit);
    if (!file) return;
    await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
      if (mode === "human") fm.mode = "human";
      else delete fm.mode;
      fm.modified = todayISO();
    });
    this.written.set(file.path, { ...this.written.get(file.path), mode });
  }

  /** A habit, a vice, or just tracked. Only `polarity` changes, so the log and target survive a switch back. */
  async setPolarity(habit: Habit, polarity: HabitPolarity): Promise<void> {
    const file = this.fileFor(habit);
    if (!file) return;
    await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
      fm.polarity = polarity;
      fm.modified = todayISO();
    });
    this.written.set(file.path, { ...this.written.get(file.path), polarity });
  }

  async setActive(habit: Habit, active: boolean): Promise<void> {
    const file = this.fileFor(habit);
    if (!file) return;
    await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
      fm.active = active;
      fm.modified = todayISO();
    });
    this.written.set(file.path, { ...this.written.get(file.path), active });
  }
}

function tagList(fm: Record<string, unknown>, cache: ReturnType<App["metadataCache"]["getFileCache"]>): string[] {
  const tags = new Set<string>();
  const t = fm.tags;
  if (Array.isArray(t)) t.forEach((x) => tags.add(String(x).replace(/^#/, "")));
  else if (typeof t === "string") tags.add(t.replace(/^#/, ""));
  cache?.tags?.forEach((x) => tags.add(x.tag.replace(/^#/, "")));
  return [...tags];
}
