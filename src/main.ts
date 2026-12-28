import { Notice, Plugin, TAbstractFile, TFile, WorkspaceLeaf } from "obsidian";
import { BrewinHabitsSettings, BrewinHabitsSettingTab, DEFAULT_SETTINGS } from "./settings";
import { HabitChange, HabitStore } from "./habitStore";
import { StackStore } from "./stackStore";
import { StackModal } from "./stackModal";
import { amountText, nextStep, orderStacks, parseHM, StackDay, stackDay, stackSteps } from "./stack";
import { crossedMilestone, currentStreak, modeOf, weekHits, habitCommandId, habitCommandName, HabitReminder, habitReminders, isTracked, isVice, milestoneText, remindersBetween, valueOn } from "./habit";
import { nowMinutes } from "./dates";
import { RewardStore } from "./rewardStore";
import { BacklogStore } from "./backlogStore";
import { HABIT_VIEW_TYPE, HabitView } from "./habitView";
import { HabitModal } from "./habitModal";
import { ANALYTICS_VIEW_TYPE, AnalyticsView } from "./analyticsView";
import { dayHabitReview, formatWeekHabitBlock, HabitDayRow, HabitRangeReview, rangeHabitReview, weekHabitReview } from "./analytics";
import { isoWeekOf, todayISO, weekRange } from "./dates";
import { fillSection, isLiveReview } from "./section";
import { runAsync } from "./runAsync";
import { UndoEntry, UndoStack } from "./undo";
import type { Habit, HabitMode, HabitPolarity } from "./types";

/** Heading the weekly-review command fills. Must match `_Template/Weekly Review.md`. */
const HABIT_SECTION_HEADING = "### Habits this week";

/** One habit as Brewin Planner's Goals view sees it. */
export interface HabitLink {
  path: string;
  title: string;
  vice: boolean;
  /** The goal note `goal:` resolves to, or null (none, or a link to nothing). */
  goalPath: string | null;
  pillar: string | null;
  /** Due days hit of the last 7 (today counted once it's done). */
  hit: number;
  due: number;
  streak: number;
}

export default class BrewinHabitsPlugin extends Plugin {
  settings!: BrewinHabitsSettings;
  habits!: HabitStore;
  rewards!: RewardStore;
  backlog!: BacklogStore;
  stacks!: StackStore;
  private refreshQueued = false;

  /**
   * Read-only, for notes: `app.plugins.plugins["brewin-habits"].api.day("2026-10-22")` from
   * dataviewjs — the habits due that day and how each went — and `api.range(from, to)` for a
   * week or month. The day note (`00_Systems/Scripts/Day/view.js`) and the review notes
   * (`00_Systems/Scripts/Review/view.js`) are the callers; `version` lets them notice a change of
   * shape (adding a function, as `range` was in 1.6.0, keeps it).
   */
  readonly api = {
    version: 1,
    day: (iso: string): HabitDayRow[] => dayHabitReview(this.habits.getHabits(), iso, todayISO()),
    range: (fromISO: string, toISO: string): HabitRangeReview => rangeHabitReview(this.habits.getHabits(), fromISO, toISO, todayISO()),
    /** Routines (habit stacks) on `iso`, the one for this time of day first. Added in 1.9.0. */
    stacks: (iso: string = todayISO()): StackDay[] => this.stackDays(iso),
    /** Tick (or, when it is ticked, untick) one habit of a routine today. */
    tick: (path: string, key: string): Promise<string | null> => this.tickStep(path, key),
    /** Tick the next habit of the routine at `path`, or of the routine for this time of day. */
    tickNext: (path?: string): Promise<string | null> => this.tickNext(path),
    /** Open the window that makes a new routine. */
    newRoutine: (): void => this.newRoutine(),
    /** Habits with a reminder time, due on `iso` and not done yet. Brewin Planner fires them. Added in 1.10.0. */
    reminders: (iso: string = todayISO()): HabitReminder[] => habitReminders(this.habits.getHabits(), iso),
    /** Check a habit in for today, as its toolbar command does (a reminder's ✓ Done). Added in 1.10.0. */
    checkIn: (path: string): Promise<void> => this.checkIn(path),
    /** Habits that name a goal (`goal:`, resolved to its note) or a Self pillar (`pillar:`), with the last 7 days. Added in 1.10.0. */
    links: (iso: string = todayISO()): HabitLink[] => this.habitLinks(iso),
  };

  async onload(): Promise<void> {
    await this.loadSettings();
    this.habits = new HabitStore(this.app, this.settings);
    this.rewards = new RewardStore(this.app, this.settings);
    this.backlog = new BacklogStore(this.app, this.settings);
    this.stacks = new StackStore(this.app, this.settings);

    this.registerView(HABIT_VIEW_TYPE, (leaf: WorkspaceLeaf) => new HabitView(leaf, this));
    // The habit notes are only readable once the vault's metadata is loaded.
    this.app.workspace.onLayoutReady(() => this.syncHabitCommands());
    this.registerInterval(window.setInterval(() => this.remindTick(), 30_000));
    this.registerView(ANALYTICS_VIEW_TYPE, (leaf: WorkspaceLeaf) => new AnalyticsView(leaf, this));

    this.addRibbonIcon("flame", "Brewin: habits", () => this.activateHabits());

    this.addCommand({ id: "open", name: "Open habits", callback: () => this.activateHabits() });
    this.addCommand({
      id: "new",
      name: "New habit",
      callback: () => new HabitModal(this.app, this.habits, () => this.refreshViews(), "build", this.settings.vicesOn).open(),
    });
    this.addCommand({ id: "open-analytics", name: "Open analytics heatmap", callback: () => this.activateAnalytics() });
    this.addCommand({ id: "new-routine", name: "New routine (habit stack)", callback: () => this.newRoutine() });
    // For the phone's toolbar: one tap ticks the next habit of the routine for this time of day.
    this.addCommand({
      id: "routine-next",
      name: "Tick the next habit in my routine",
      callback: () => runAsync(async () => {
        const msg = await this.tickNext();
        if (msg) this.notifyUndo(msg, this.undo.latest());
        else new Notice("Nothing left in today's routines.");
      }),
    });
    this.addCommand({
      id: "undo",
      name: "Undo the last habit change",
      icon: "undo-2",
      callback: () => runAsync(async () => {
        const label = await this.undo.undo();
        new Notice(label ? `Undone: ${label}` : "Nothing to undo.");
      }),
    });
    this.addCommand({
      id: "brewin-insert-week-habit-summary",
      name: "Insert this week's habit summary",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        const ok = !!file && file.extension === "md";
        if (ok && !checking) void this.insertWeekHabitSummary(file);
        return ok;
      },
    });

    this.addSettingTab(new BrewinHabitsSettingTab(this.app, this));

    // Redraw when something the views show has changed — a habit note, Rewards.md (both in the
    // habits folder) or a sibling plugin's backlog note — and nothing else. Reacting to every
    // file in the vault redrew both views on each pause in typing anywhere. Our own Habits
    // Backlog.md is skipped too: writing it would re-trigger this listener, recompute, write
    // again, forever.
    const watched = (path: string): boolean =>
      path !== this.backlog.notePath &&
      (path.startsWith(this.settings.habitsFolder + "/") || this.backlog.siblingPaths.includes(path));
    // "changed" means the cache has caught up with a file, so the stores can stop serving the
    // values they just wrote and trust it again.
    this.registerEvent(
      this.app.metadataCache.on("changed", (file: TFile) => {
        this.habits.forget(file.path);
        this.stacks.forget(file.path);
        if (file.path === this.rewards.notePath) this.rewards.forget();
        if (watched(file.path)) this.queueRefresh();
      })
    );
    this.registerEvent(
      this.app.vault.on("create", (file: TAbstractFile) => {
        if (watched(file.path)) this.queueRefresh();
      })
    );
    this.registerEvent(
      this.app.vault.on("delete", (file: TAbstractFile) => {
        this.habits.forget(file.path);
        if (watched(file.path)) this.queueRefresh();
      })
    );
    this.registerEvent(
      this.app.vault.on("rename", (file: TAbstractFile, oldPath: string) => {
        this.habits.forget(oldPath);
        this.stacks.forget(oldPath);
        if (watched(file.path) || watched(oldPath)) this.queueRefresh();
      })
    );
  }

  onunload(): void {
    // Leaves are cleaned up by Obsidian; nothing else to tear down.
  }

  async activateHabits(): Promise<void> {
    await this.reveal(HABIT_VIEW_TYPE);
  }

  async activateAnalytics(): Promise<void> {
    await this.reveal(ANALYTICS_VIEW_TYPE, true);
  }

  private async reveal(type: string, mainPane = false): Promise<void> {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(type)[0];
    if (!leaf) {
      leaf = mainPane ? workspace.getLeaf(true) : workspace.getRightLeaf(false) ?? workspace.getLeaf(true);
      await leaf.setViewState({ type, active: true });
    }
    void workspace.revealLeaf(leaf);
  }

  /** Check-ins, routine ticks, pauses and won cash-ins, newest last, for the Undo command and notices. */
  readonly undo = new UndoStack();

  /** A day's value as it was before `change`, put back on undo; rewards settle back by transition. */
  recordCheckIn(change: HabitChange, dateISO: string, label: string): UndoEntry {
    const path = change.after.path;
    const was = valueOn(change.before, dateISO);
    const entry: UndoEntry = {
      label,
      revert: async () => {
        const habit = this.habits.getHabits().find((h) => h.path === path);
        if (!habit) return;
        const back = await this.habits.setValue(habit, dateISO, was);
        if (back) await this.settle(back, dateISO);
        this.changed();
      },
    };
    this.undo.push(entry);
    return entry;
  }

  /** Switch between Robot and Human mode, undoable. */
  async setMode(habit: Habit, mode: HabitMode): Promise<UndoEntry> {
    const before = modeOf(habit);
    await this.habits.setMode(habit, mode);
    const entry: UndoEntry = {
      label: `${habit.title} back to ${before === "human" ? "Human" : "Robot"} mode`,
      revert: async () => {
        const now = this.habits.getHabits().find((h) => h.path === habit.path) ?? habit;
        await this.habits.setMode(now, before);
        this.changed();
      },
    };
    this.undo.push(entry);
    return entry;
  }

  /** Switch between a habit, a vice and just tracked, undoable. Points already earned stay as they are. */
  async setPolarity(habit: Habit, polarity: HabitPolarity): Promise<UndoEntry> {
    const before = habit.polarity;
    await this.habits.setPolarity(habit, polarity);
    const entry: UndoEntry = {
      label: `${habit.title} back to ${before === "track" ? "just tracked" : before === "avoid" ? "a vice" : "a habit"}`,
      revert: async () => {
        const now = this.habits.getHabits().find((h) => h.path === habit.path) ?? habit;
        await this.habits.setPolarity(now, before);
        this.changed();
      },
    };
    this.undo.push(entry);
    return entry;
  }

  /** Pause or resume, undoable. */
  async setActive(habit: Habit, active: boolean): Promise<UndoEntry> {
    await this.habits.setActive(habit, active);
    const entry: UndoEntry = {
      label: `${habit.title} ${active ? "resumed" : "paused"}`,
      revert: async () => {
        const now = this.habits.getHabits().find((h) => h.path === habit.path) ?? habit;
        await this.habits.setActive(now, !active);
        this.changed();
      },
    };
    this.undo.push(entry);
    return entry;
  }

  /** A won cash-in, undoable (a lost one isn't: see refundWin). */
  recordWin(rewardName: string, dateISO: string): UndoEntry {
    const entry: UndoEntry = {
      label: `cashing in ${rewardName}, points refunded`,
      revert: async () => {
        await this.rewards.refund(rewardName, dateISO);
        this.changed();
      },
    };
    this.undo.push(entry);
    return entry;
  }

  /** A notice with an Undo button for `entry`, which undoes it only while it's still the newest change. */
  notifyUndo(text: string, entry: UndoEntry | null): void {
    if (!entry) {
      new Notice(text);
      return;
    }
    const frag = createFragment();
    frag.createSpan({ text });
    const btn = frag.createEl("button", { text: "Undo", cls: "brewin-undo-btn" });
    const notice = new Notice(frag, 8000);
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      notice.hide();
      runAsync(async () => {
        const label = await this.undo.undoIfLatest(entry);
        new Notice(label ? `Undone: ${label}` : "Something newer changed since; the Undo command undoes that first.");
      });
    });
  }

  private changed(): void {
    this.refreshViews();
    this.app.workspace.trigger("brewin-habits:changed");
  }

  /** For Brewin Planner's Goals view: what each active habit serves, and how its week went. */
  habitLinks(iso: string): HabitLink[] {
    const out: HabitLink[] = [];
    for (const h of this.habits.getHabits()) {
      if (!h.active || isTracked(h) || (!h.goal && !h.pillar)) continue;
      const goal = h.goal ? this.app.metadataCache.getFirstLinkpathDest(h.goal, h.path)?.path ?? null : null;
      out.push({ path: h.path, title: h.title, vice: isVice(h), goalPath: goal, pillar: h.pillar ?? null, ...weekHits(h, iso), streak: currentStreak(h, iso) });
    }
    return out.sort((a, b) => a.title.localeCompare(b.title));
  }

  private remindDay = "";
  private remindLast = -1;

  /**
   * Habit reminders when Brewin Planner isn't there to fire them (it reads `api.reminders` and gives
   * them its popup, sound and snooze). Fires what fell due since the last tick, so a reminder is
   * shown once, and none from before Obsidian opened.
   */
  private remindTick(): void {
    const now = new Date();
    const mins = now.getHours() * 60 + now.getMinutes();
    const today = todayISO();
    if (today !== this.remindDay || this.remindLast < 0) {
      this.remindDay = today;
      this.remindLast = mins;
      return;
    }
    const from = this.remindLast;
    this.remindLast = mins;
    if (this.plannerTakesReminders()) return;
    for (const r of remindersBetween(habitReminders(this.habits.getHabits(), today), from, mins)) this.showReminder(r);
  }

  private plannerTakesReminders(): boolean {
    const plugins = (this.app as unknown as { plugins?: { plugins?: Record<string, { api?: { takesHabitReminders?: () => boolean } }> } }).plugins?.plugins;
    const takes = plugins?.["brewin-tasks"]?.api?.takesHabitReminders;
    return typeof takes === "function" && takes() === true;
  }

  private showReminder(r: HabitReminder): void {
    const frag = createFragment();
    frag.createDiv({ text: `⏰ ${r.title}` });
    frag.createDiv({ cls: "brewin-reminder-sub", text: r.subtitle });
    const row = frag.createDiv({ cls: "brewin-reminder-actions" });
    const notice = new Notice(frag, 0);
    row.createEl("button", { text: "✓ Done", cls: "mod-cta" }).addEventListener("click", (e) => {
      e.stopPropagation();
      notice.hide();
      runAsync(async () => this.checkIn(r.path));
    });
    const x = row.createEl("button", { text: "✕" });
    x.setAttr("aria-label", "Dismiss the reminder");
    x.addEventListener("click", () => notice.hide());
  }

  /** id → the name it was registered with, so a changed step or title re-registers it. */
  private habitCommands = new Map<string, string>();

  /**
   * One command per active habit ("Done: Reading", "Add 500 ml: Drink water", "Log a slip: Cigars"),
   * so the phone's toolbar can hold a one-tap check-in. Kept in step with the habit notes.
   */
  syncHabitCommands(): void {
    const wanted = new Map<string, { name: string; path: string }>();
    for (const h of this.habits.getHabits()) if (h.active && (this.settings.vicesOn || !isVice(h))) wanted.set(habitCommandId(h), { name: habitCommandName(h), path: h.path });
    for (const [id, name] of [...this.habitCommands]) {
      if (wanted.get(id)?.name === name) continue;
      if (typeof this.removeCommand === "function") this.removeCommand(id); // Obsidian 1.7.2+
      this.habitCommands.delete(id);
    }
    for (const [id, { name, path }] of wanted) {
      if (this.habitCommands.has(id)) continue;
      this.addCommand({ id, name, icon: "check-circle", callback: () => runAsync(async () => this.checkIn(path)) });
      this.habitCommands.set(id, name);
    }
  }

  /**
   * A command's check-in, for today. A yes/no habit already done stays done (a toolbar tap never
   * unticks); a count habit adds its step; a vice logs a slip or its step.
   */
  async checkIn(path: string): Promise<void> {
    const habit = this.habits.getHabits().find((h) => h.path === path);
    if (!habit) return;
    const iso = todayISO();
    const before = valueOn(habit, iso);
    if (habit.kind === "binary" && before > 0) {
      new Notice(isTracked(habit) ? `${habit.title} is already logged today.` : isVice(habit) ? `${habit.title}: a slip is already logged today.` : `${habit.title} is already done today.`);
      return;
    }
    const change = await this.habits.mark(habit, habit.kind === "binary" ? "toggle" : "inc", iso);
    if (change) await this.settle(change, iso);
    const entry = change ? this.recordCheckIn(change, iso, `${habit.title} check-in`) : null;
    this.changed();
    const now = valueOn({ ...habit, log: change?.after.log ?? habit.log }, iso);
    const unit = habit.unit ? " " + habit.unit : "";
    this.notifyUndo(
      isTracked(habit)
        ? `Logged: ${habit.title}${habit.kind === "count" ? `, ${now}${unit} today` : ""}.`
        : habit.kind === "binary"
        ? isVice(habit) ? `Slip logged: ${habit.title}.` : `✓ ${habit.title}`
        : `${habit.title}: ${now}${unit}${isVice(habit) ? (habit.target > 0 ? ` of ${habit.target}${unit} allowed` : "") : ` of ${habit.target}${unit}`}`,
      entry
    );
  }

  refreshViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(HABIT_VIEW_TYPE)) {
      if (leaf.view instanceof HabitView) void leaf.view.render();
    }
    for (const leaf of this.app.workspace.getLeavesOfType(ANALYTICS_VIEW_TYPE)) {
      if (leaf.view instanceof AnalyticsView) leaf.view.render();
    }
  }

  private queueRefresh(): void {
    if (this.refreshQueued) return;
    this.refreshQueued = true;
    window.setTimeout(() => {
      this.refreshQueued = false;
      void this.backlog.writeOwn(this.habits.getHabits(), todayISO());
      this.syncHabitCommands();
      this.refreshViews();
      // For Brewin Planner's routine card, and anything else showing habits.
      this.app.workspace.trigger("brewin-habits:changed");
    }, 300);
  }

  // ── Routines (habit stacks) ─────────────────────────────────────────────────

  /** Active routines on `iso`, in the order for this time of day. */
  stackDays(iso: string = todayISO()): StackDay[] {
    const habits = this.habits.getHabits();
    const switchAt = parseHM(this.settings.eveningFrom) ?? 12 * 60;
    return orderStacks(
      this.stacks.getStacks().filter((s) => s.active),
      nowMinutes(),
      switchAt
    ).map((s) => stackDay(s, habits, iso));
  }

  newRoutine(): void {
    new StackModal(this.app, this, null, () => this.refreshViews()).open();
  }

  /**
   * Tick one habit of a routine today — or untick it, when it is ticked (or `on` says so). A count
   * habit gets the routine's amount added (or taken back); a yes/no habit is marked done, unless it
   * already was. Points settle as they do for a tap on the habit's own card. Returns what happened.
   */
  async tickStep(path: string, key: string, on?: boolean, record = true): Promise<string | null> {
    const iso = todayISO();
    const stack = this.stacks.get(path);
    if (!stack) return null;
    const step = stackSteps(stack, this.habits.getHabits(), iso).find((s) => s.key.toLowerCase() === key.toLowerCase());
    if (!step?.habit) return null;
    const turnOn = on ?? !step.done;
    if (turnOn === step.done) return null;
    const habit = step.habit;
    let change: HabitChange | null = null;
    if (habit.kind === "count") change = await this.habits.add(habit, turnOn ? step.amount : -step.amount, iso);
    else if (turnOn !== valueOn(habit, iso) > 0) change = await this.habits.add(habit, turnOn ? 1 : -1, iso);
    if (change) await this.settle(change, iso);
    await this.stacks.setTicked(stack, step.key, turnOn, iso);
    if (record) {
      this.undo.push({
        label: `${habit.title} ${turnOn ? "ticked" : "unticked"} in ${stack.title}`,
        revert: async () => void (await this.tickStep(path, step.key, !turnOn, false)),
      });
    }
    this.changed();
    const amount = amountText({ kind: habit.kind, amount: step.amount, unit: habit.unit });
    if (!turnOn) return `${stack.title}: ${habit.title} unticked`;
    const after = nextStep(stackSteps(this.stacks.get(path) ?? stack, this.habits.getHabits(), iso));
    return `✓ ${habit.title}${amount ? " · " + amount : ""}${after ? ` — next: ${after.name}` : ` — ${stack.title} done`}`;
  }

  /** Tick the next habit of the routine at `path`, else of the first routine with one left. */
  async tickNext(path?: string): Promise<string | null> {
    const days = this.stackDays();
    const day = path ? days.find((d) => d.path === path) : days.find((d) => d.next);
    if (!day?.next) return null;
    return this.tickStep(day.path, day.next.key, true);
  }

  /** Settle rewards for one write: `before`/`after` come from the file itself (never the possibly
   *  stale cache); the habit list gets `after` substituted so the perfect-day check sees it. */
  async settle(change: HabitChange, dateISO: string): Promise<void> {
    const allHabits = this.habits.getHabits().map((h) => (h.path === change.after.path ? { ...h, log: change.after.log } : h));
    if (this.settings.rewardsOn) await this.rewards.recordHabitAction(change.before, change.after, allHabits, dateISO);
    // A quiet word at a milestone: once, as a check-in crosses it, never as a reminder. Not for a
    // vice, whose clean run grows on its own overnight.
    const today = todayISO();
    if (!isVice(change.after)) {
      const m = crossedMilestone(currentStreak(change.before, today), currentStreak(change.after, today));
      if (m) new Notice(milestoneText(change.after.title, m), 6000);
    }
  }

  /**
   * Which ISO week a review note is about: its `Week:` frontmatter, else a `YYYY-Www` in the
   * filename, else the current ISO week (with a heads-up). Returns the week label and its
   * Mon–Sun bounds, or null when nothing resolves.
   */
  private resolveReviewWeek(file: TFile): { label: string; start: string; end: string } | null {
    const fmWeek: unknown = this.app.metadataCache.getFileCache(file)?.frontmatter?.Week;
    const fromFm = fmWeek != null ? weekRange(String(fmWeek)) : null;
    if (fromFm) return { label: String(fmWeek).trim(), ...fromFm };

    const nameLabel = /(\d{4}-W\d{2})/.exec(file.basename)?.[1];
    const fromName = nameLabel ? weekRange(nameLabel) : null;
    if (fromName) return { label: nameLabel!, ...fromName };

    const label = isoWeekOf(todayISO());
    const fromToday = weekRange(label);
    if (fromToday) {
      new Notice(`No Week: frontmatter — using the current ISO week ${label}.`);
      return { label, ...fromToday };
    }
    new Notice("Couldn't work out which week to summarise.");
    return null;
  }

  /** Write a frozen summary of the week's habits (hit / missed / streak) into `file`. */
  async insertWeekHabitSummary(file: TFile): Promise<void> {
    if (isLiveReview(await this.app.vault.read(file))) {
      new Notice("This review shows its habits live — nothing to insert. Its 📌 button freezes the week.");
      return;
    }
    const week = this.resolveReviewWeek(file);
    if (!week) return;
    const review = weekHabitReview(this.habits.getHabits(), week.start, week.end, todayISO());
    const block = formatWeekHabitBlock(review, {
      weekLabel: week.label,
      startISO: week.start,
      endISO: week.end,
      generatedISO: todayISO(),
    });
    await this.app.vault.process(file, (data) => fillSection(data, HABIT_SECTION_HEADING, block));
    new Notice(`Habit summary for ${week.label} inserted.`);
  }

  async loadSettings(): Promise<void> {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, (await this.loadData()) as Partial<BrewinHabitsSettings> | null);
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    // Week start, heatmap length and the economy all change what's on screen.
    this.queueRefresh();
  }
}
