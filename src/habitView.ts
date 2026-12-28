import { App, ItemView, Notice, Platform, setIcon, TFile, WorkspaceLeaf } from "obsidian";
import { cadenceLine, currentStreak, dayDetail, HeatCell, heatMonthLabels, heatmapCells, isBreach, isDueOn, isTracked, isVice, milestoneOf, modeOf, shortDay, slipLine, todayGroups, trackLine, valueOn } from "./habit";
import { cadenceInSentence, describeCadence } from "./rrule";
import { addDays, formatISO, parseISO, todayISO } from "./dates";
import { HabitModal } from "./habitModal";
import { LogDayModal } from "./logDayModal";
import { RewardModal } from "./rewardModal";
import { ConfirmModal } from "./confirmModal";
import { habitsBehind, ExternalBacklog } from "./backlog";
import { chanceSum, economyRules, isBacklogBlocked, vicesSlippedOn } from "./rewards";
import type BrewinHabitsPlugin from "./main";
import type { HabitChange } from "./habitStore";
import { Habit, HabitMode, HabitPolarity, Reward, RewardsState } from "./types";
import { runAsync } from "./runAsync";
import { amountText, StackDay, StepView } from "./stack";
import { StackModal } from "./stackModal";
import { addBtn, MoreItem, moreBtn, viewBar } from "./bar";

export const HABIT_VIEW_TYPE = "brewin-habits";

/** Whether the rewards box is open is remembered per device and vault, in Obsidian's own local
 *  storage — a convenience, so nothing stored just means it starts folded. */
const REWARDS_OPEN_KEY = "brewin-habits:rewards-open";

function loadRewardsOpen(app: App): boolean {
  return app.loadLocalStorage(REWARDS_OPEN_KEY) === "1";
}

function saveRewardsOpen(app: App, open: boolean): void {
  app.saveLocalStorage(REWARDS_OPEN_KEY, open ? "1" : "0");
}

/** Whether ✅ Done today is open, remembered per device the same way. Folded by default: done
 *  habits leave Due today, and are one tap away when there's more to add. */
const DONE_OPEN_KEY = "brewin-habits:done-open";

/** Default date for the "log a past day" dialog — the most common thing you forgot. */
function yesterday(): string {
  return formatISO(addDays(parseISO(todayISO())!, -1));
}

/** Whether each habit's squares are open, remembered per device. A phone starts with the last seven
 *  days in one line, so more habits fit on the screen; a desktop has the room and starts open. */
const HISTORY_KEY = "brewin-habits:history";

function loadHistoryOpen(app: App): boolean {
  const kept: unknown = app.loadLocalStorage(HISTORY_KEY);
  return kept === "1" ? true : kept === "0" ? false : !Platform.isPhone;
}

const ROW_BTN = "brewin-habits-row-btn";

export class HabitView extends ItemView {
  /** Starts folded: the habits are what you come here to act on, not the catalogue. */
  private rewardsOpen = loadRewardsOpen(this.app);
  private doneOpen = this.app.loadLocalStorage(DONE_OPEN_KEY) === "1";
  private historyOpen = loadHistoryOpen(this.app);
  /** Habits whose squares were opened or folded by hand, against the rule above. */
  private historyFlipped = new Set<string>();
  /** Finished routines start folded to one line; these were opened again. */
  private openStacks = new Set<string>();

  constructor(leaf: WorkspaceLeaf, private plugin: BrewinHabitsPlugin) {
    super(leaf);
  }

  getViewType(): string {
    return HABIT_VIEW_TYPE;
  }
  getDisplayText(): string {
    return "Habits";
  }
  getIcon(): string {
    return "flame";
  }

  async onOpen(): Promise<void> {
    await this.render();
  }

  async render(): Promise<void> {
    const root = this.contentEl;
    // Read before the page is cleared, so two redraws at once can't both add to it.
    const rewards = this.plugin.settings.rewardsOn ? await this.plugin.rewards.getState() : null;
    const top = root.scrollTop;
    root.empty();
    root.addClass("brewin-habits");
    const today = todayISO();

    // A switched-off feature's notes stay; its rows don't show.
    const everything = this.plugin.habits.getHabits().filter((h) => this.plugin.settings.vicesOn || !isVice(h));
    const all = everything.filter((h) => h.active);
    const paused = everything.filter((h) => !h.active);

    const bar = viewBar(root, "Habits");
    // The balance outlives the habits that earned it, so it shows whether or not there are any.
    if (rewards) this.pointsButton(bar, rewards, all, today);
    moreBtn(bar, "More for habits", () => this.viewMenu());
    addBtn(bar, "New habit", () => this.newHabit("build"));
    if (rewards && this.rewardsOpen) this.renderRewards(root, rewards, all, today);

    // Routines first: they're what to do next, in order.
    for (const day of this.plugin.stackDays(today)) this.stackCard(root, day);

    if (!all.length) {
      if (paused.length) root.createDiv({ cls: "brewin-empty", text: "No active habits. Press ＋ to make one, or resume one below." });
      else this.renderFirstUse(root);
    }

    const vices = all.filter((h) => isVice(h));

    // Habits: due today first, since those are the ones to act on. Once a habit's day is met it
    // moves down to ✅ Done today (when that's on), where it can still take more.
    const { due, rest, done } = todayGroups(all, today, this.plugin.settings.doneSectionOn);
    if (due.length) this.section(root, "Due today", due.length);
    else if (done.some((h) => isDueOn(h, today))) {
      this.section(root, "Due today");
      root.createDiv({ cls: "brewin-empty brewin-all-done", text: "Everything due today is done." });
    }
    this.list(root, due, (list, h) => this.habitRow(list, h, today, true));
    if (rest.length) this.section(root, "Not due today", rest.length);
    this.list(root, rest, (list, h) => this.habitRow(list, h, today, false));
    if (done.length) this.renderDone(root, done, today);

    // Vices are tracked the other way round — a clean day is one you didn't log.
    if (vices.length) this.section(root, "Vices", vices.length);
    this.list(root, vices, (list, h) => this.habitRow(list, h, today, isDueOn(h, today)));

    // Just tracked: when it last happened, and nothing to keep up with.
    const tracked = all.filter(isTracked);
    if (tracked.length) this.section(root, "Tracking", tracked.length);
    this.list(root, tracked, (list, h) => this.trackRow(list, h, today));

    if (paused.length) this.renderPaused(root, paused);
    root.scrollTop = top;
  }

  private section(root: HTMLElement, name: string, count?: number): HTMLElement {
    const head = root.createDiv({ cls: "brewin-section-header" });
    head.createSpan({ text: name });
    if (count) head.createSpan({ cls: "brewin-count", text: String(count) });
    return head;
  }

  private list(root: HTMLElement, habits: Habit[], draw: (list: HTMLElement, h: Habit) => void): void {
    if (!habits.length) return;
    const list = root.createDiv({ cls: "brewin-habits-list" });
    habits.forEach((h) => draw(list, h));
  }

  private newHabit(polarity: HabitPolarity): void {
    new HabitModal(this.app, this.plugin.habits, () => runAsync(async () => this.render()), polarity, this.plugin.settings.vicesOn).open();
  }

  private viewMenu(): MoreItem[] {
    return [
      { title: "New routine…", icon: "list-ordered", run: () => this.plugin.newRoutine() },
      { title: "A year at a glance", icon: "bar-chart", run: () => runAsync(async () => this.plugin.activateAnalytics()) },
      { title: this.historyOpen ? "Fold every habit's squares" : "Show every habit's squares", icon: this.historyOpen ? "fold-vertical" : "unfold-vertical", run: () => this.setHistoryOpen(!this.historyOpen) },
      { title: "Undo the last change", icon: "undo-2", run: () => runAsync(async () => {
        const label = await this.plugin.undo.undo();
        new Notice(label ? `Undone: ${label}` : "Nothing to undo.");
        await this.render();
      }) },
      { title: "Refresh", icon: "refresh-cw", run: () => runAsync(async () => this.render()) },
    ];
  }

  private setHistoryOpen(open: boolean): void {
    this.historyOpen = open;
    this.historyFlipped.clear();
    this.app.saveLocalStorage(HISTORY_KEY, open ? "1" : "0");
    void this.render();
  }

  /** The balance and today's odds, in the bar; a tap opens the rewards under it. */
  private pointsButton(bar: HTMLElement, state: RewardsState, all: Habit[], today: string): void {
    const { chance, blocked } = this.cashInState(all, today);
    const b = bar.createEl("button", { cls: "brewin-habits-points" + (this.rewardsOpen ? " is-open" : "") });
    b.createSpan({ cls: "brewin-rewards-points", text: `${state.points} pts` });
    const odds = b.createSpan({ cls: "brewin-rewards-odds" });
    if (blocked) setIcon(odds, "lock");
    else odds.setText(`${chance}%`);
    b.setAttr("aria-expanded", String(this.rewardsOpen));
    b.setAttr("aria-label", `Rewards: ${state.points} points, ${blocked ? "cash-in blocked" : `cash-in chance ${chance}%`}`);
    b.addEventListener("click", () => {
      this.rewardsOpen = !this.rewardsOpen;
      saveRewardsOpen(this.app, this.rewardsOpen);
      void this.render();
    });
  }

  private cashInState(all: Habit[], today: string): { ext: ExternalBacklog; chance: number; items: number; blocked: boolean } {
    const ext = this.plugin.backlog.readExternal();
    const items = this.plugin.rewards.backlogItems(all, ext, today);
    const s = this.plugin.settings;
    return { ext, chance: this.plugin.rewards.chanceToday(all, ext, today), items, blocked: s.crossPluginBacklogEnabled && isBacklogBlocked(items, s.rewardBacklogBlockThreshold) };
  }

  /**
   * No habits at all: what the plugin is for, and the three ways to start, smallest first.
   */
  private renderFirstUse(root: HTMLElement): void {
    const box = root.createDiv({ cls: "brewin-first-use" });
    box.createDiv({ cls: "brewin-first-use-title", text: "Start with one small habit" });
    const ul = box.createEl("ul");
    ul.createEl("li", { text: "A habit is something to do on set days: tick it, keep a streak, earn points. Drinking water, ten minutes of reading." });
    if (this.plugin.settings.vicesOn) ul.createEl("li", { text: "A vice is something to cut down: a day you don't log it is a clean day, and a slip lowers your reward odds." });
    ul.createEl("li", { text: "Once you have a few, a routine strings them together in order (morning: water, then creatine)." });
    const btns = box.createDiv({ cls: "brewin-first-use-btns" });
    btns.createEl("button", { text: "New habit", cls: "mod-cta" }).addEventListener("click", () => this.newHabit("build"));
    if (this.plugin.settings.vicesOn) btns.createEl("button", { text: "New vice" }).addEventListener("click", () => this.newHabit("avoid"));
  }

  /** Today's cash-in chance, the reward catalogue and recent history. The balance is in the bar. */
  private renderRewards(root: HTMLElement, state: RewardsState, allHabits: Habit[], today: string): void {
    const { ext, chance, items: backlogItems, blocked } = this.cashInState(allHabits, today);
    const backlogOn = this.plugin.settings.crossPluginBacklogEnabled;
    const box = root.createDiv({ cls: "brewin-rewards" });
    const sum = chanceSum(this.plugin.settings, vicesSlippedOn(allHabits, today), backlogOn ? backlogItems : 0);
    box.createDiv({ cls: "brewin-rewards-chance", text: `Cash-in chance today: ${sum}` });
    // How the numbers above come about, from the settings in force: folded, one tap away.
    const how = box.createEl("details", { cls: "brewin-economy" });
    how.createEl("summary", { text: "How points work" });
    const ul = how.createEl("ul");
    for (const line of economyRules(this.plugin.settings)) ul.createEl("li", { text: line });

    if (backlogOn && backlogItems > 0) {
      box.createDiv({
        cls: "brewin-rewards-backlog" + (blocked ? " brewin-rewards-blocked" : ""),
        text: this.backlogLine(allHabits, ext, today) + (blocked ? " — cash-in blocked" : ""),
      });
    }

    const list = box.createDiv({ cls: "brewin-rewards-list" });
    if (!state.rewards.length) {
      list.createDiv({
        cls: "brewin-empty-small",
        text: allHabits.length
          ? "Rewards are what your points buy: a treat and its price, like “Takeaway · 100 pts”. Cashing one in is a draw at today's chance, so it's worth more on a day without slips."
          : "Rewards are what points buy. Make a habit first: points come from ticking habits.",
      });
    }
    for (const reward of state.rewards) {
      const row = list.createDiv({ cls: "brewin-rewards-row" });
      row.createSpan({ cls: "brewin-rewards-name", text: reward.name });
      row.createSpan({ cls: "brewin-rewards-cost", text: `${reward.cost} pts` });
      const actions = row.createDiv({ cls: "brewin-rewards-actions" });
      const cashBtn = actions.createEl("button", { text: blocked ? "Too far behind" : "Cash in", cls: "brewin-chip brewin-chip-mini" });
      const affordable = state.points >= reward.cost;
      const disabled = !affordable || blocked;
      cashBtn.toggleClass("brewin-chip-disabled", disabled);
      cashBtn.addEventListener("click", () => {
        if (!disabled) this.confirmCashIn(reward, chance, allHabits, ext, today);
      });
      moreBtn(actions, `More for ${reward.name}`, () => [
        { title: "Edit reward…", icon: "pencil", run: () => new RewardModal(this.app, this.plugin.rewards, () => runAsync(async () => this.render()), reward).open() },
        { title: "Delete reward…", icon: "trash", run: () => this.confirmRemoveReward(reward) },
      ], ROW_BTN);
    }

    box.createEl("button", { text: "Add a reward", cls: "brewin-habits-link" }).addEventListener("click", () => {
      new RewardModal(this.app, this.plugin.rewards, () => runAsync(async () => this.render())).open();
    });

    if (state.redemptions.length) {
      const hist = box.createDiv({ cls: "brewin-rewards-history" });
      hist.createDiv({ cls: "brewin-rewards-history-label", text: "Recent" });
      for (const r of state.redemptions.slice(0, 5)) {
        hist.createDiv({
          cls: "brewin-rewards-history-row" + (r.won ? " won" : " lost"),
          text: `${shortDay(r.date)} · ${r.reward} · ${r.cost} pts · ${r.won ? "won" : "no luck"}`,
        });
      }
    }
  }

  /** The odds and the cost are stated up front — nothing fires on a stray click, and the stake
   *  (points spend regardless of outcome) is never a surprise after the fact. */
  private confirmCashIn(reward: Reward, chance: number, allHabits: Habit[], ext: ExternalBacklog, today: string): void {
    new ConfirmModal(this.app, {
      title: "Cash in?",
      body: `"${reward.name}" costs ${reward.cost} points and has a ${chance}% chance of succeeding today. Points are spent either way.`,
      cta: "Cash in",
      onConfirm: () => runAsync(async () => {
        const res = await this.plugin.rewards.cashIn(reward.name, allHabits, ext, today);
        if (!res.ok) {
          new Notice(res.reason ?? "Couldn't cash in.");
          return;
        }
        if (res.won) this.plugin.notifyUndo(`You got it: "${reward.name}"!`, this.plugin.recordWin(reward.name, today));
        else new Notice(`No luck this time — "${reward.name}" slipped away. Points spent on a draw don't come back.`);
        void this.render();
      }),
    }).open();
  }

  private confirmRemoveReward(reward: Reward): void {
    new ConfirmModal(this.app, {
      title: "Delete reward?",
      body: `"${reward.name}" (${reward.cost} pts) will be removed from the catalogue. Your points and past cash-ins are kept.`,
      cta: "Delete",
      onConfirm: () => runAsync(async () => {
        await this.plugin.rewards.removeReward(reward.name);
        void this.render();
      }),
    }).open();
  }

  /** "Backlog: 3 tasks overdue · 1 fitness session missed · 2 habits behind" — the breakdown
   *  behind the chance/block, so the number moving is never a mystery. */
  private backlogLine(allHabits: Habit[], ext: ExternalBacklog, today: string): string {
    const bits: string[] = [];
    if (ext.tasksOverdue) bits.push(`${ext.tasksOverdue} task${ext.tasksOverdue === 1 ? "" : "s"} overdue`);
    if (ext.tasksSlipped) bits.push(`${ext.tasksSlipped} slipped`);
    if (ext.fitnessMissed) bits.push(`${ext.fitnessMissed} fitness session${ext.fitnessMissed === 1 ? "" : "s"} missed`);
    const behind = habitsBehind(allHabits, today, this.plugin.settings.backlogWindowDays);
    if (behind) bits.push(`${behind} habit${behind === 1 ? "" : "s"} behind`);
    return `Backlog: ${bits.join(" · ")}`;
  }

  /** What every row shares: the name, a quiet line of details, and the squares. */
  private rowMain(row: HTMLElement, habit: Habit, details: string[]): HTMLElement {
    const main = row.createDiv({ cls: "brewin-habit-main" });
    main.createSpan({ cls: "brewin-task-link brewin-habit-title", text: habit.title }).addEventListener("click", () => this.openNote(habit.path));
    main.createDiv({ cls: "brewin-habit-line", text: details.filter(Boolean).join(" · ") });
    return main;
  }

  /** Today's amount, as a button: tap it to type the number rather than stepping to it. */
  private amountButton(row: HTMLElement, habit: Habit, today: string, text: string, over = false): void {
    const count = row.createEl("button", { cls: "brewin-habit-count" + (over ? " breach" : ""), text });
    count.setAttr("aria-label", `${habit.title}: ${text} today. Type an amount`);
    count.addEventListener("click", () => this.openLogDay(habit, today));
  }

  /** "One step less" and the days, first in every ⋯. */
  private dayItems(habit: Habit, today: string): MoreItem[] {
    const items: MoreItem[] = [];
    if (habit.kind === "count" && valueOn(habit, today) > 0) {
      items.push({ title: `Take off ${habit.step}${habit.unit ? " " + habit.unit : ""}`, icon: "minus", run: () => runAsync(async () => this.markAndReward(habit, "dec")) });
    }
    items.push({ title: "Log a past day…", icon: "calendar", run: () => this.openLogDay(habit, yesterday()) });
    items.push({ title: "Note on today…", icon: "pencil", run: () => this.openLogDay(habit, today) });
    return items;
  }

  /** A tracked thing: when it last happened and how often, and one button to log it. */
  private trackRow(parent: HTMLElement, habit: Habit, today: string): void {
    const row = parent.createDiv({ cls: "brewin-habit-row brewin-track-row" });
    const main = this.rowMain(row, habit, [trackLine(habit, today)]);
    const val = valueOn(habit, today);
    if (habit.kind === "count" && val > 0) this.amountButton(row, habit, today, `${val}${habit.unit ? " " + habit.unit : ""}`);
    const again = habit.kind === "count" && val > 0;
    const btn = row.createEl("button", { cls: "brewin-habit-check" + (val > 0 && !again ? " done" : ""), text: again ? "Add" : val > 0 ? "Logged" : "Log it" });
    btn.setAttr("aria-label", again ? `More ${habit.title}` : val > 0 ? `${habit.title} is logged today. Take it back` : `Log ${habit.title} today`);
    btn.addEventListener("click", () => runAsync(async () => this.markAndReward(habit, again ? "inc" : "toggle")));
    moreBtn(row, `More for ${habit.title}`, () => {
      const items = this.dayItems(habit, today);
      items.push({ title: "Make it a habit (due, streak, points)", icon: "check-circle", run: () => runAsync(async () => this.switchPolarity(habit, "build")) });
      if (this.plugin.settings.vicesOn) items.push({ title: "Make it a vice (something to avoid)", icon: "ban", run: () => runAsync(async () => this.switchPolarity(habit, "avoid")) });
      items.push({ title: "Pause tracking", icon: "pause", run: () => this.confirmPause(habit) });
      items.push({ title: "Open note", icon: "file-text", run: () => this.openNote(habit.path) });
      return items;
    }, ROW_BTN);
    this.history(row, main, habit, today);
  }

  private async switchPolarity(habit: Habit, polarity: HabitPolarity): Promise<void> {
    const entry = await this.plugin.setPolarity(habit, polarity);
    this.plugin.notifyUndo(
      polarity === "track"
        ? `${habit.title}: just tracked. No streak, no points, never missed.`
        : `${habit.title} is ${polarity === "avoid" ? "a vice" : "a habit"} again.`,
      entry
    );
    void this.render();
  }

  /**
   * A habit in one row: a box that ticks it (or adds one step), its name and details, today's amount,
   * and ⋯. A vice has no box, since a tick reads as "done"; its button says what it logs.
   */
  private habitRow(parent: HTMLElement, habit: Habit, today: string, dueToday: boolean): void {
    const vice = isVice(habit);
    const count = habit.kind === "count";
    const val = valueOn(habit, today);
    const unit = habit.unit ? " " + habit.unit : "";
    const human = modeOf(habit) === "human";
    const row = parent.createDiv({ cls: "brewin-habit-row" + (vice ? " brewin-vice-row" : "") });

    if (!vice) {
      const met = count ? val >= habit.target : val > 0;
      const box = row.createEl("button", { cls: "brewin-habit-box" + (met ? " is-done" : "") });
      if (count) setIcon(box, "plus");
      else if (met) setIcon(box, "check");
      if (count) box.setAttr("aria-label", `Add ${habit.step}${unit}: ${habit.title}`);
      else {
        box.setAttr("role", "checkbox");
        box.setAttr("aria-checked", String(met));
        box.setAttr("aria-label", habit.title);
      }
      // A habit that isn't due today would earn nothing, so it can only be corrected back.
      box.disabled = !dueToday && (count || !met);
      box.addEventListener("click", () => runAsync(async () => this.markAndReward(habit, count ? "inc" : "toggle")));
    }

    // For a vice the streak is consecutive CLEAN days, which is the thing worth counting.
    const streak = currentStreak(habit, today);
    const main = this.rowMain(row, habit, [
      streak > 0 ? (vice ? `${streak} clean` : `${streak} in a row`) : "",
      vice && isBreach(habit, today) ? "over today" : "",
      vice ? (habit.target > 0 ? `${habit.target}${unit} allowed` : "none allowed") : "",
      vice ? cadenceInSentence(habit.cadence) : cadenceLine(habit, today, describeCadence),
      human ? "Human mode" : "",
    ]);
    const reached = milestoneOf(streak);
    if (reached) {
      const words = `Past the ${reached}-day milestone`;
      const medal = main.createSpan({ cls: "brewin-habit-milestone", attr: { "aria-label": words, title: words } });
      setIcon(medal, "award");
      main.children[1].prepend(medal);
    }
    // Human mode: whether this week's slip is spare, and a warning when one more miss ends it.
    const slip = slipLine(habit, today);
    if (slip) main.createDiv({ cls: "brewin-habit-slip" + (slip.warn ? " is-warn" : ""), text: slip.text });
    if (!Object.keys(habit.log).length) {
      main.createDiv({
        cls: "brewin-habit-line",
        text: vice ? "Nothing logged: every day you leave it is a clean day." : "Nothing logged yet.",
      });
    }

    if (count) this.amountButton(row, habit, today, vice ? `${val}${unit}` : `${val} / ${habit.target}${unit}`, vice && val > habit.target);
    if (vice) {
      const logged = !count && val > 0;
      const btn = row.createEl("button", { cls: "brewin-habit-check" + (logged ? " breach" : ""), text: logged ? "Slipped" : "Log a slip" });
      btn.setAttr("aria-label", logged ? `${habit.title}: slipped today. Take it back` : `Log a slip: ${habit.title}`);
      btn.addEventListener("click", () => runAsync(async () => this.markAndReward(habit, count ? "inc" : "toggle")));
    }

    moreBtn(row, `More for ${habit.title}`, () => [
      ...this.dayItems(habit, today),
      { title: human ? "Switch to Robot mode (no slips)" : "Switch to Human mode (one slip a week)", icon: human ? "bot" : "user", run: () => runAsync(async () => this.switchMode(habit, human ? "robot" : "human")) },
      { title: "Just track it (no streak or points)", icon: "map-pin", run: () => runAsync(async () => this.switchPolarity(habit, "track")) },
      { title: "Pause habit", icon: "pause", run: () => this.confirmPause(habit) },
      { title: "Open note", icon: "file-text", run: () => this.openNote(habit.path) },
    ], ROW_BTN);
    this.history(row, main, habit, today);
  }

  /** The last seven days as one line of squares; a tap opens the weeks behind them under the row. */
  private history(row: HTMLElement, main: HTMLElement, habit: Habit, today: string): void {
    const open = this.historyOpen !== this.historyFlipped.has(habit.path);
    const btn = main.createEl("button", { cls: "clickable-icon brewin-habit-week" });
    if (!open) {
      const days = heatmapCells(habit, today, 2, this.plugin.settings.firstDayOfWeek).flat().filter((c) => c.date <= today).slice(-7);
      for (const c of days) btn.createSpan({ cls: `brewin-heat-cell ${this.cellClass(habit, c, today)}` });
    }
    setIcon(btn.createSpan({ cls: "brewin-habit-week-chev" }), open ? "chevron-up" : "chevron-down");
    btn.setAttr("aria-expanded", String(open));
    btn.setAttr("aria-label", `${open ? "Fold" : "Show"} the past weeks of ${habit.title}`);
    btn.addEventListener("click", () => {
      if (!this.historyFlipped.delete(habit.path)) this.historyFlipped.add(habit.path);
      void this.render();
    });
    if (open) this.heatmap(row.createDiv({ cls: "brewin-habit-history" }), habit, today);
  }

  /** A square's colour, the same in the week line and in the full squares. */
  private cellClass(habit: Habit, cell: HeatCell, today: string): string {
    if (cell.date > today) return "future";
    if (isTracked(habit)) return cell.satisfied ? "lvl4" : "lvl0";
    if (!cell.due) return "notdue";
    if (cell.forgiven) return "forgiven"; // Human mode let this miss go: not a gap in the streak
    if (cell.breach) return "breach"; // a vice went over — read as bad, not "progress"
    // A vice's good day is an untouched one, so clean days get the full colour (a clean run should
    // look like a streak, not like a gap) and use within an allowance a lighter one.
    if (isVice(habit)) return cell.ratio > 0 ? "lvl2" : "lvl4";
    return "lvl" + (cell.ratio >= 1 ? 4 : cell.ratio >= 0.66 ? 3 : cell.ratio >= 0.33 ? 2 : cell.ratio > 0 ? 1 : 0);
  }

  /**
   * A routine's card: its next habit as one big tick, then every habit in order, each tickable (out
   * of order too, when life demands it). Done, it folds to one ✓ line that opens again on a tap.
   */
  private stackCard(parent: HTMLElement, day: StackDay): void {
    const finished = day.total > 0 && day.done === day.total;
    const open = !finished || this.openStacks.has(day.path);
    const card = parent.createDiv({ cls: "brewin-stack-card" + (finished ? " is-done" : "") });
    const head = card.createDiv({ cls: "brewin-stack-head" });
    const title = head.createDiv({ cls: "brewin-stack-title" });
    if (finished) setIcon(title.createSpan({ cls: "brewin-habits-chev" }), open ? "chevron-down" : "chevron-right");
    title.createSpan({ text: day.title });
    head.createSpan({ cls: "brewin-stack-count", text: finished ? "done" : `${day.done} of ${day.total}`, attr: { "aria-label": `${day.done} of ${day.total} done` } });
    if (finished) {
      title.setAttr("role", "button");
      title.setAttr("tabindex", "0");
      title.setAttr("aria-expanded", String(open));
      const toggle = () => {
        if (open) this.openStacks.delete(day.path);
        else this.openStacks.add(day.path);
        void this.render();
      };
      title.addEventListener("click", toggle);
      title.addEventListener("keydown", (e: KeyboardEvent) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          toggle();
        }
      });
    }
    moreBtn(head, `More for ${day.title}`, () => [
      { title: "Edit routine…", icon: "pencil", run: () => this.editStack(day.path) },
      { title: "Open note", icon: "file-text", run: () => this.openNote(day.path) },
    ], ROW_BTN);
    if (!open) return;

    if (day.next) {
      const next = day.next;
      const amount = amountText(next);
      const big = card.createEl("button", { cls: "brewin-stack-next" });
      big.createSpan({ cls: "brewin-stack-next-label", text: "Next" });
      big.createSpan({ cls: "brewin-stack-next-name", text: `${next.title}${amount ? " · " + amount : ""}` });
      big.setAttr("aria-label", `Tick ${next.title}${amount ? ", " + amount : ""}, next in ${day.title}`);
      big.addEventListener("click", () => runAsync(async () => this.tick(day.path, next.key)));
    } else if (!day.total) {
      card.createDiv({ cls: "brewin-empty-small", text: "Nothing in this routine is due today." });
    }

    const list = card.createDiv({ cls: "brewin-stack-steps", attr: { role: "list" } });
    day.steps.forEach((s) => this.stackStep(list, day, s));
  }

  private stackStep(list: HTMLElement, day: StackDay, s: StepView): void {
    const amount = amountText(s);
    const isNext = day.next?.key === s.key;
    const row = list.createDiv({
      cls: "brewin-stack-step" + (s.done ? " is-done" : "") + (s.skip ? " is-skipped" : "") + (isNext ? " is-next" : ""),
      attr: { role: "listitem" },
    });
    const box = row.createEl("button", { cls: "brewin-habit-box brewin-stack-tick" + (s.done ? " is-done" : "") });
    if (s.done) setIcon(box, "check");
    box.setAttr("role", "checkbox");
    box.setAttr("aria-checked", String(s.done));
    box.setAttr("aria-label", `${s.title}${amount ? ", " + amount : ""}`);
    box.disabled = !!s.skip;
    box.addEventListener("click", () => runAsync(async () => this.tick(day.path, s.key)));
    row.createSpan({ cls: "brewin-stack-step-name", text: s.title });
    const why = s.skip === "not-due" ? "not today" : s.skip === "paused" ? "paused" : s.skip === "vice" ? "a vice" : s.skip === "tracked" ? "just tracked" : s.skip === "missing" ? "no such habit" : "";
    const meta = [amount, why].filter(Boolean).join(" · ");
    if (meta) row.createSpan({ cls: "brewin-stack-step-meta", text: meta });
  }

  private async tick(path: string, key: string): Promise<void> {
    const msg = await this.plugin.tickStep(path, key);
    if (msg) this.plugin.notifyUndo(msg, this.plugin.undo.latest());
    void this.render();
  }

  private editStack(path: string): void {
    const stack = this.plugin.stacks.get(path);
    if (stack) new StackModal(this.app, this.plugin, stack, () => runAsync(async () => this.render())).open();
  }

  /**
   * Habits whose day is met, folded to one line. Open, the cards work as they do above: a count
   * takes more, a tick can be taken back, and a habit back under its target returns to Due today.
   */
  private renderDone(root: HTMLElement, done: Habit[], today: string): void {
    const open = this.doneOpen;
    const head = root.createDiv({ cls: "brewin-section-header brewin-done-header" });
    setIcon(head.createSpan({ cls: "brewin-habits-chev" }), open ? "chevron-down" : "chevron-right");
    head.createSpan({ text: "Done today" });
    head.createSpan({ cls: "brewin-count", text: String(done.length) });
    head.setAttr("role", "button");
    head.setAttr("tabindex", "0");
    head.setAttr("aria-expanded", String(open));
    head.setAttr("aria-label", `${open ? "Fold" : "Show"} the ${done.length} habit${done.length === 1 ? "" : "s"} done today`);
    const toggle = () => {
      this.doneOpen = !this.doneOpen;
      this.app.saveLocalStorage(DONE_OPEN_KEY, this.doneOpen ? "1" : "0");
      void this.render();
    };
    head.addEventListener("click", toggle);
    head.addEventListener("keydown", (e: KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        toggle();
      }
    });
    if (!open) return;
    const list = root.createDiv({ cls: "brewin-habits-list brewin-done-list" });
    done.forEach((h) => this.habitRow(list, h, today, isDueOn(h, today)));
  }

  /** Paused habits stop counting as due, missed or behind, and drop out of the cards above — but
   *  stay listed here so they can be resumed, rather than vanishing. */
  private renderPaused(root: HTMLElement, paused: Habit[]): void {
    this.section(root, "Paused", paused.length);
    const list = root.createDiv({ cls: "brewin-paused-list" });
    for (const habit of paused) {
      const row = list.createDiv({ cls: "brewin-paused-row" });
      const link = row.createSpan({ cls: "brewin-task-link brewin-paused-title", text: habit.title });
      if (isVice(habit) || isTracked(habit)) row.createSpan({ cls: "brewin-habit-line", text: isVice(habit) ? "vice" : "tracked" });
      link.addEventListener("click", () => this.openNote(habit.path));
      row.createEl("button", { text: "Resume", cls: "brewin-habits-link" }).addEventListener("click", () => runAsync(async () => {
        this.plugin.notifyUndo(`${habit.title} resumed.`, await this.plugin.setActive(habit, true));
        void this.render();
      }));
    }
  }

  private async switchMode(habit: Habit, mode: HabitMode): Promise<void> {
    const entry = await this.plugin.setMode(habit, mode);
    this.plugin.notifyUndo(
      mode === "human"
        ? `${habit.title}: Human mode. One slip a week is forgiven; two misses in a row end the streak.`
        : `${habit.title}: Robot mode. Every due day, no slips.`,
      entry
    );
    void this.render();
  }

  private confirmPause(habit: Habit): void {
    new ConfirmModal(this.app, {
      title: `Pause ${habit.title}?`,
      body: isTracked(habit)
        ? "It leaves the Tracking list. Its history is kept, and you can resume it from the Paused list."
        : "While paused it isn't due, can't be missed, and doesn't count toward the backlog or a perfect day. " +
        "Its history is kept, and you can resume it from the Paused list.",
      cta: "Pause",
      onConfirm: () => runAsync(async () => {
        this.plugin.notifyUndo(`${habit.title} paused.`, await this.plugin.setActive(habit, false));
        void this.render();
      }),
    }).open();
  }

  /**
   * Mark a habit, then let the rewards store settle points/perfect-day against what was actually
   * written. Kept as one shared path (rather than repeating this at each of the three mark call
   * sites) so the two stores can never drift out of sync with each other.
   */
  private async markAndReward(habit: Habit, action: "toggle" | "inc" | "dec"): Promise<void> {
    const today = todayISO();
    const change = await this.plugin.habits.mark(habit, action, today);
    if (!change) return;
    await this.settle(change, today);
    // On the undo list for the command; the card itself shows the change, so no notice.
    this.plugin.recordCheckIn(change, today, `${habit.title} check-in`);
    void this.render();
  }

  /** Settle rewards for one write. `before`/`after` come from the file itself (never the possibly
   *  stale cache); the habit list gets `after` substituted so the perfect-day check sees it. */
  private async settle(change: HabitChange, dateISO: string): Promise<void> {
    await this.plugin.settle(change, dateISO);
  }

  private openLogDay(habit: Habit, startDate: string): void {
    new LogDayModal(this.app, habit, startDate, (dateISO, value, note) => this.logDay(habit, dateISO, value, note)).open();
  }

  /**
   * Back-fill an absolute value for one past day, then re-settle rewards for THAT date — the
   * same transition-based award/claw-back the today path uses (`recordHabitAction` is
   * date-parameterised), so points and perfect-day bonuses stay consistent with real history.
   */
  private async logDay(habit: Habit, dateISO: string, value: number, note: string): Promise<void> {
    // The note is written only when it changed, so saving a day never touches the note's file for nothing.
    if (note.replace(/\s+/g, " ").trim() !== (habit.notes?.[dateISO] ?? "")) await this.plugin.habits.setNote(habit, dateISO, note);
    if (valueOn(habit, dateISO) === value) {
      void this.render();
      return;
    }
    const change = await this.plugin.habits.setValue(habit, dateISO, value);
    if (!change) return;
    await this.settle(change, dateISO);
    this.plugin.notifyUndo(`${habit.title}: ${shortDay(dateISO)} updated.`, this.plugin.recordCheckIn(change, dateISO, `${habit.title} on ${shortDay(dateISO)}`));
    void this.render();
  }

  private heatmap(parent: HTMLElement, habit: Habit, today: string): void {
    const vice = isVice(habit);
    const tracked = isTracked(habit);
    // Month names and squares scroll together; the day's details sit below, outside the scroll.
    const scroller = parent.createDiv({ cls: "brewin-heat-scroll" });
    const cols = heatmapCells(habit, today, this.plugin.settings.heatmapWeeks, this.plugin.settings.firstDayOfWeek);
    const months = scroller.createDiv({ cls: "brewin-heat-months", attr: { "aria-hidden": "true" } });
    for (const label of heatMonthLabels(cols)) months.createDiv({ cls: "brewin-heat-month", text: label });
    const wrap = scroller.createDiv({ cls: "brewin-heatmap" });
    const detail = parent.createDiv({ cls: "brewin-heat-detail", attr: { "aria-live": "polite" } });
    let picked: HTMLElement | null = null;
    let pickedDate: string | null = null;
    // A tap picks a day and says it in words; a second tap on it, or Edit, opens the day.
    const pick = (el: HTMLElement, cell: (typeof cols)[number][number]) => {
      if (pickedDate === cell.date && cell.date <= today) {
        this.openLogDay(habit, cell.date);
        return;
      }
      picked?.removeClass("is-picked");
      el.addClass("is-picked");
      picked = el;
      pickedDate = cell.date;
      detail.empty();
      detail.createSpan({ text: dayDetail(habit, cell, today) });
      if (cell.date <= today) {
        detail.createEl("button", { cls: "brewin-chip brewin-chip-mini", text: "Edit" }).addEventListener("click", () => this.openLogDay(habit, cell.date));
      }
    };
    for (const col of cols) {
      const colEl = wrap.createDiv({ cls: "brewin-heat-col" });
      for (const cell of col) {
        const c = colEl.createDiv({ cls: "brewin-heat-cell" });
        c.addClass(this.cellClass(habit, cell, today));
        const off = cell.due || tracked ? "" : " (not due)";
        const state = tracked ? (cell.satisfied ? " — logged" : "") : (cell.breach ? " — over the limit" : cell.due && cell.satisfied ? (vice ? " — clean" : " — done") : "") + (cell.forgiven ? " — forgiven" : "");
        // Past cells: a tap says the day in words; a second tap (or Edit) opens the back-fill dialog.
        if (cell.date <= today) {
          c.addClass("brewin-heat-click");
          c.setAttr("role", "button");
          c.setAttr("tabindex", "0");
          c.addEventListener("click", () => pick(c, cell));
          c.addEventListener("keydown", (e: KeyboardEvent) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              pick(c, cell);
            }
          });
          c.setAttr("aria-label", `${cell.date}${off}${state}. Tap for details, twice to edit`);
          c.setAttr("title", dayDetail(habit, cell, today));
        } else {
          c.setAttr("aria-label", `${cell.date}${off}${state}`);
        }
      }
    }
  }

  private openNote(path: string): void {
    const f = this.app.vault.getAbstractFileByPath(path);
    if (f instanceof TFile) void this.app.workspace.getLeaf(false).openFile(f);
  }
}
