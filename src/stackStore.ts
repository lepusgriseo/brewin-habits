import { App, normalizePath, TFile, TFolder } from "obsidian";
import { BrewinHabitsSettings } from "./settings";
import { todayISO } from "./dates";
import { notesIn } from "./notesIn";
import { HabitStack, STACK_TAG, StackWhen, stackFromFrontmatter, withStackTick } from "./stack";

/** What the routine window edits. */
export interface StackFields {
  title: string;
  when: StackWhen;
  habits: string[];
  amounts: Record<string, number>;
}

/** Routine notes in the habits folder: read, made, edited, and their own day-by-day log. */
export class StackStore {
  /** Logs just written, until the metadata cache has caught up with the note (see HabitStore). */
  private written = new Map<string, Record<string, string[]>>();

  constructor(private app: App, private settings: BrewinHabitsSettings) {}

  getStacks(): HabitStack[] {
    const out: HabitStack[] = [];
    for (const file of notesIn(this.app, this.settings.habitsFolder)) {
      const cache = this.app.metadataCache.getFileCache(file);
      const fm = (cache?.frontmatter ?? {}) as Record<string, unknown>;
      if (!hasTag(fm, cache, STACK_TAG)) continue;
      const stack = stackFromFrontmatter(fm, file.path, file.basename);
      const log = this.written.get(file.path);
      out.push(log ? { ...stack, log } : stack);
    }
    return out.sort((a, b) => a.title.localeCompare(b.title));
  }

  get(path: string): HabitStack | null {
    return this.getStacks().find((s) => s.path === path) ?? null;
  }

  forget(path: string): void {
    this.written.delete(path);
  }

  private file(path: string): TFile | null {
    const f = this.app.vault.getAbstractFileByPath(path);
    return f instanceof TFile ? f : null;
  }

  /** Tick or untick one habit in the routine's log for `iso`, against the note as it is on disk. */
  async setTicked(stack: HabitStack, name: string, on: boolean, iso: string): Promise<void> {
    const file = this.file(stack.path);
    if (!file) return;
    let log: Record<string, string[]> | null = null;
    await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
      const current = stackFromFrontmatter(fm, file.path, file.basename);
      const next = withStackTick(current.log, iso, name, on);
      const sorted: Record<string, string[]> = {};
      for (const k of Object.keys(next).sort()) sorted[k] = next[k];
      fm.log = sorted;
      fm.modified = todayISO();
      log = sorted;
    });
    if (log) this.written.set(file.path, log);
  }

  async create(f: StackFields): Promise<TFile> {
    const folder = normalizePath(this.settings.habitsFolder);
    if (!(this.app.vault.getAbstractFileByPath(folder) instanceof TFolder)) {
      try {
        await this.app.vault.createFolder(folder);
      } catch {
        /* made meanwhile */
      }
    }
    const path = this.uniquePath(folder, f.title);
    const today = todayISO();
    const lines = ["---", 'up: "[[Habits]]"', "tags:", `  - ${STACK_TAG}`, `when: ${f.when}`, "habits:"];
    for (const h of f.habits) lines.push(`  - "[[${h}]]"`);
    const amounts = Object.entries(f.amounts).filter(([k]) => f.habits.includes(k));
    if (amounts.length) {
      lines.push("amounts:");
      for (const [k, v] of amounts) lines.push(`  ${yamlKey(k)}: ${v}`);
    }
    lines.push("log:", "active: true", `created: ${today}`, `modified: ${today}`, "---", "", `# ${f.title}`, "");
    return this.app.vault.create(path, lines.join("\n"));
  }

  /** Save the routine window's changes; a new name renames the note (links to it follow). */
  async update(stack: HabitStack, f: StackFields): Promise<void> {
    const file = this.file(stack.path);
    if (!file) return;
    await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
      fm.when = f.when;
      fm.habits = f.habits.map((h) => `[[${h}]]`);
      const amounts: Record<string, number> = {};
      for (const h of f.habits) if (f.amounts[h] !== undefined) amounts[h] = f.amounts[h];
      if (Object.keys(amounts).length) fm.amounts = amounts;
      else delete fm.amounts;
      fm.modified = todayISO();
    });
    const title = f.title.trim();
    if (title && title !== file.basename) {
      const parent = file.parent?.path ?? "";
      await this.app.fileManager.renameFile(file, this.uniquePath(parent, title));
    }
  }

  async remove(stack: HabitStack): Promise<void> {
    const file = this.file(stack.path);
    if (file) await this.app.fileManager.trashFile(file);
  }

  private uniquePath(folder: string, title: string): string {
    const safe = title.replace(/[\\/:*?"<>|#^[\]]/g, "").trim() || "Routine";
    const at = (n: number) => normalizePath(`${folder ? folder + "/" : ""}${safe}${n > 1 ? " " + n : ""}.md`);
    let n = 1;
    while (this.app.vault.getAbstractFileByPath(at(n))) n++;
    return at(n);
  }
}

/** A YAML key, quoted when it holds anything but plain words. */
function yamlKey(k: string): string {
  return /^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u.test(k) && !/\s$/.test(k) ? k : JSON.stringify(k);
}

function hasTag(fm: Record<string, unknown>, cache: ReturnType<App["metadataCache"]["getFileCache"]>, tag: string): boolean {
  const t = fm.tags;
  const list = Array.isArray(t) ? t.map(String) : typeof t === "string" ? t.split(/[,\s]+/) : [];
  if (list.some((x) => x.replace(/^#/, "") === tag)) return true;
  return !!cache?.tags?.some((x) => x.tag.replace(/^#/, "") === tag);
}
