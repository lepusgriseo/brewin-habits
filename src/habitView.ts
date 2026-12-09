import { App, ItemView, Menu, Notice, TFile, WorkspaceLeaf } from "obsidian";
import { cadenceLine, currentStreak, dayDetail, heatMonthLabels, heatmapCells, isBreach, isDueOn, isVice, milestoneOf, modeOf, slipLine, valueOn } from "./habit";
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
import { Habit, HabitMode, Reward } from "./types";
import { runAsync } from "./runAsync";
import { amountText, StackDay, StepView } from "./stack";
import { StackModal } from "./stackModal";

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

/** Default date for the "log a past day" dialog — the most common thing you forgot. */
function yesterday(): string {
  return formatISO(addDays(parseISO(todayISO())!, -1));
}

/** A text-less button: Obsidian's `clickable-icon` styling (transparent, no button chrome — its
 *  `button:not(.clickable-icon)` rule otherwise paints every button grey) plus a spoken label. */
function iconButton(parent: HTMLElement, glyph: string, label: string, extraCls = ""): HTMLButtonElement {
  const b = parent.createEl("button", { text: glyph, cls: `clickable-icon brewin-icon-btn ${extraCls}`.trim() });
  b.setAttr("aria-label", label);
  return b;
}

export class HabitView extends ItemView {
  /** Starts folded: the habits are what you come here to act on, not the catalogue. */
  private rewardsOpen = loadRewardsOpen(this.app);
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
    root.empty();
    root.addClass("brewin-habits");
    const today = todayISO();

    const toolbar = root.createDiv({ cls: "brewin-toolbar" });
    toolbar.createEl("button", { text: "＋ New habit", cls: "mod-cta" }).addEventListener("click", () => {
      new HabitModal(this.app, this.plugin.habits, () => runAsync(async () => this.render()), "build", this.plugin.settings.vicesOn).open();
    });
    toolbar.createEl("button", { text: "＋ Routine", cls: "brewin-chip brewin-chip-mini" }).addEventListener("click", () => this.plugin.newRoutine());
    iconButton(toolbar, "⟳", "Refresh").addEventListener("click", () => runAsync(async () => this.render()));

    // Routines first: they're what to do next, in order.
    for (const day of this.plugin.stackDays(today)) this.stackCard(root, day);

    // A switched-off feature's notes stay; its cards don't show.
    const everything = this.plugin.habits.getHabits().filter((h) => this.plugin.settings.vicesOn || !isVice(h));
    const all = everything.filter((h) => h.active);
    const paused = everything.filter((h) => !h.active);

    // Rewards render regardless of whether any habits exist yet — a catalog and a balance can
    // outlive the habits that earned them, and shouldn't disappear along with the last one.
    if (this.plugin.settings.rewardsOn) await this.renderRewards(root, all, today);

    if (!all.length) {
      if (paused.length) root.createDiv({ cls: "brewin-empty", text: "No active habits. Press ＋ New habit, or resume one below." });
      else this.renderFirstUse(root);
    }

    const habits = all.filter((h) => !isVice(h));
    const vices = all.filter((h) => isVice(h));

    // Habits: due today first, since those are the ones to act on.
    const due = habits.filter((h) => isDueOn(h, today));
    const rest = habits.filter((h) => !isDueOn(h, today));
    if (due.length) root.createDiv({ cls: "brewin-section-header", text: "📌 Due today" });
    due.forEach((h) => this.habitCard(root, h, today, true));
    if (rest.length) root.createDiv({ cls: "brewin-section-header", text: "🗓 Not due today" });
    rest.forEach((h) => this.habitCard(root, h, today, false));

    // Vices are tracked the other way round — a clean day is one you didn't log.
    if (vices.length) {
      root.createDiv({ cls: "brewin-section-header brewin-vices-header", text: "🚭 Vices" });
      vices.forEach((h) => this.habitCard(root, h, today, isDueOn(h, today)));
    }

    if (paused.length) this.renderPaused(root, paused);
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
    const made = () => runAsync(async () => this.render());
    const vicesOn = this.plugin.settings.vicesOn;
    btns.createEl("button", { text: "＋ New habit", cls: "mod-cta" }).addEventListener("click", () => new HabitModal(this.app, this.plugin.habits, made, "build", vicesOn).open());
    if (vicesOn) btns.createEl("button", { text: "＋ New vice" }).addEventListener("click", () => new HabitModal(this.app, this.plugin.habits, made, "avoid").open());
  }

  /**
   * Points balance, today's cash-in chance, the reward catalog, and recent history. Folded, it is
   * one line — balance and odds (or 🔒) — so it never pushes the habits off the first screen.
   */
  private async renderRewards(root: HTMLElement, allHabits: Habit[], today: string): Promise<void> {
    const state = await this.plugin.rewards.getState();
    const ext = this.plugin.backlog.readExternal();
    const chance = this.plugin.rewards.chanceToday(allHabits, ext, today);
    const backlogOn = this.plugin.settings.crossPluginBacklogEnabled;
    const backlogItems = this.plugin.rewards.backlogItems(allHabits, ext, today);
    const blocked = backlogOn && isBacklogBlocked(backlogItems, this.plugin.settings.rewardBacklogBlockThreshold);

    const open = this.rewardsOpen;
    const box = root.createDiv({ cls: "brewin-rewards" + (open ? "" : " is-collapsed") });
    const head = box.createDiv({ cls: "brewin-rewards-head" });
    head.createSpan({ cls: "brewin-expander", text: open ? "▾" : "▸" });
    head.createEl("h4", { text: "🎁 Rewards" });
    head.createSpan({ cls: "brewin-rewards-points", text: `${state.points} pts` });
    head.createSpan({
      cls: "brewin-rewards-odds" + (blocked ? " is-blocked" : ""),
      text: blocked ? "🔒" : `${chance}%`,
      attr: { "aria-label": blocked ? "Cash-in blocked" : `Cash-in chance ${chance}%` },
    });
    head.setAttr("role", "button");
    head.setAttr("tabindex", "0");
    head.setAttr("aria-expanded", String(open));
    head.setAttr("aria-label", open ? "Collapse rewards" : "Expand rewards");
    const toggle = () => {
      this.rewardsOpen = !this.rewardsOpen;
      saveRewardsOpen(this.app, this.rewardsOpen);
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
      const cashBtn = actions.createEl("button", {
        text: blocked ? "🔒 Too far behind" : "🎲 Cash in",
        cls: "brewin-chip brewin-chip-mini",
      });
      const affordable = state.points >= reward.cost;
      const disabled = !affordable || blocked;
      cashBtn.toggleClass("brewin-chip-disabled", disabled);
      cashBtn.addEventListener("click", () => {
        if (!disabled) this.confirmCashIn(reward, chance, allHabits, ext, today);
      });
      iconButton(actions, "✎", `Edit ${reward.name}`).addEventListener("click", () => {
        new RewardModal(this.app, this.plugin.rewards, () => runAsync(async () => this.render()), reward).open();
      });
      iconButton(actions, "🗑", `Delete ${reward.name}`).addEventListener("click", () => this.confirmRemoveReward(reward));
    }

    box.createEl("button", { text: "＋ Add reward", cls: "brewin-chip brewin-chip-mini" }).addEventListener("click", () => {
      new RewardModal(this.app, this.plugin.rewards, () => runAsync(async () => this.render())).open();
    });

    if (state.redemptions.length) {
      const hist = box.createDiv({ cls: "brewin-rewards-history" });
      hist.createDiv({ cls: "brewin-rewards-history-label", text: "Recent" });
      for (const r of state.redemptions.slice(0, 5)) {
        hist.createDiv({
          cls: "brewin-rewards-history-row" + (r.won ? " won" : " lost"),
          text: `${r.date} — ${r.reward} (${r.cost} pts) — ${r.won ? "won 🎉" : "no luck"}`,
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
        if (res.won) this.plugin.notifyUndo(`🎉 You got it — "${reward.name}"!`, this.plugin.recordWin(reward.name, today));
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

  private habitCard(parent: HTMLElement, habit: Habit, today: string, dueToday: boolean): void {
    const vice = isVice(habit);
    const card = parent.createDiv({ cls: "brewin-habit-card" + (vice ? " brewin-vice-card" : "") });

    const head = card.createDiv({ cls: "brewin-habit-head" });
    const titleWrap = head.createDiv({ cls: "brewin-habit-titlewrap" });
    const link = titleWrap.createSpan({ cls: "brewin-task-link brewin-habit-title", text: habit.title });
    link.addEventListener("click", () => this.openNote(habit.path));
    const streak = currentStreak(habit, today);
    const human = modeOf(habit) === "human";
    // For a vice the streak is consecutive CLEAN days, which is the thing worth counting.
    titleWrap.createSpan({
      cls: "brewin-habit-streak",
      text: streak > 0 ? (vice ? `🌱 ${streak} clean` : `🔥 ${streak}`) : "—",
    });
    // Which rules the streak runs on, in words for screen readers and on hover.
    const modeWords = human ? "Human mode: one slip a week is forgiven" : "Robot mode: every due day, no slips";
    titleWrap.createSpan({
      cls: "brewin-habit-mode" + (human ? " is-human" : ""),
      text: human ? "🧑 Human" : "🤖 Robot",
      attr: { "aria-label": modeWords, title: modeWords },
    });
    const reached = milestoneOf(streak);
    if (reached) {
      titleWrap.createSpan({
        cls: "brewin-habit-milestone",
        text: `🏅 ${reached}`,
        attr: { "aria-label": `Past the ${reached}-day milestone`, title: `Past the ${reached}-day milestone` },
      });
    }
    if (vice && isBreach(habit, today)) {
      titleWrap.createSpan({ cls: "brewin-vice-breach", text: "over" });
    }
    // When it's due, in words: a vice is watched on those days rather than "due".
    titleWrap.createDiv({
      cls: "brewin-habit-cadence",
      text: vice ? `Watched: ${cadenceInSentence(habit.cadence)}` : cadenceLine(habit, today, describeCadence),
    });
    // Human mode: whether this week's slip is spare, and a warning when one more miss ends it.
    const slip = slipLine(habit, today);
    if (slip) titleWrap.createDiv({ cls: "brewin-habit-slip" + (slip.warn ? " is-warn" : ""), text: (slip.warn ? "⚠ " : "") + slip.text });

    // Today control
    const ctrl = head.createDiv({ cls: "brewin-habit-ctrl" });
    const val = valueOn(habit, today);
    if (habit.kind === "binary") {
      // A binary vice logs a slip, so the button's meaning flips.
      const logged = val > 0;
      const btn = ctrl.createEl("button", {
        cls: "brewin-habit-check" + (logged ? (vice ? " breach" : " done") : ""),
        text: vice ? (logged ? "✗ Slipped" : "Log a slip") : logged ? "✓ Done" : "Mark done",
      });
      if (!vice) btn.toggleClass("brewin-disabled", !dueToday && !logged);
      btn.addEventListener("click", () => runAsync(async () => this.markAndReward(habit, "toggle")));
    } else {
      const unit = habit.unit ? " " + habit.unit : "";
      const minus = ctrl.createEl("button", { cls: "brewin-habit-step", text: "−" });
      minus.setAttr("aria-label", `Less ${habit.title}`);
      // Nothing to take away at zero; and like the yes/no button, a habit that isn't due today
      // can't be added to (it would earn nothing), only corrected back down.
      minus.toggleClass("brewin-disabled", val <= 0);
      minus.addEventListener("click", () => runAsync(async () => this.markAndReward(habit, "dec")));
      // The amount is a button: tap it to type today's number rather than stepping to it.
      const count = ctrl.createEl("button", {
        cls: "brewin-habit-count" + (vice && val > habit.target ? " breach" : ""),
        // For a vice the target is a ceiling — say so in words rather than "0 / 0 max".
        text: vice
          ? `${val}${unit} today · ${habit.target > 0 ? `${habit.target}${unit} allowed` : "none allowed"}`
          : `${val} / ${habit.target}${unit}`,
      });
      count.setAttr("aria-label", `${habit.title}: ${val}${unit} today. Type an amount`);
      count.addEventListener("click", () => this.openLogDay(habit, today));
      const plus = ctrl.createEl("button", { cls: "brewin-habit-step", text: "＋" });
      plus.setAttr("aria-label", `More ${habit.title}`);
      if (!vice) plus.toggleClass("brewin-disabled", !dueToday);
      plus.addEventListener("click", () => runAsync(async () => this.markAndReward(habit, "inc")));
    }

    // Everything less frequent than today's tap lives behind one button, so the row stays short
    // on a phone. The heatmap's past cells are also a shortcut into "log a past day".
    iconButton(ctrl, "⋯", `More actions for ${habit.title}`, "brewin-habit-more").addEventListener("click", (evt) => {
      const menu = new Menu();
      menu.addItem((i) => i.setTitle("Log a past day…").setIcon("calendar").onClick(() => this.openLogDay(habit, yesterday())));
      menu.addItem((i) => i.setTitle("Note on today…").setIcon("pencil").onClick(() => this.openLogDay(habit, today)));
      menu.addItem((i) =>
        i
          .setTitle(human ? "Switch to Robot mode (no slips)" : "Switch to Human mode (one slip a week)")
          .setIcon(human ? "bot" : "user")
          .onClick(() => runAsync(async () => this.switchMode(habit, human ? "robot" : "human")))
      );
      menu.addItem((i) => i.setTitle("Pause habit").setIcon("pause").onClick(() => this.confirmPause(habit)));
      menu.addItem((i) => i.setTitle("Open note").setIcon("file-text").onClick(() => this.openNote(habit.path)));
      menu.showAtMouseEvent(evt);
    });

    // Heatmap
    this.heatmap(card, habit, today);
    if (!Object.keys(habit.log).length) {
      card.createDiv({
        cls: "brewin-empty-small",
        text: vice
          ? "Nothing logged: every day you leave it is a clean day. Log a slip when one happens; tap a past square to fill one in."
          : "Nothing logged yet. Tick it today and the first square fills; tap a past square for a day you forgot.",
      });
    }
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
    title.createSpan({ text: `${finished ? "✓" : day.icon} ${day.title}` });
    head.createSpan({ cls: "brewin-stack-count", text: `${day.done}/${day.total}`, attr: { "aria-label": `${day.done} of ${day.total} done` } });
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
    iconButton(head, "⋯", `More actions for ${day.title}`, "brewin-habit-more").addEventListener("click", (evt) => {
      const menu = new Menu();
      menu.addItem((i) => i.setTitle("Edit routine…").setIcon("pencil").onClick(() => this.editStack(day.path)));
      menu.addItem((i) => i.setTitle("Open note").setIcon("file-text").onClick(() => this.openNote(day.path)));
      menu.showAtMouseEvent(evt);
    });
    if (!open) return;

    if (day.next) {
      const next = day.next;
      const amount = amountText(next);
      const big = card.createEl("button", { cls: "brewin-stack-next mod-cta" });
      big.createSpan({ cls: "brewin-stack-next-label", text: "Next" });
      big.createSpan({ cls: "brewin-stack-next-name", text: `✓ ${next.title}${amount ? " · " + amount : ""}` });
      big.setAttr("aria-label", `Tick ${next.title}${amount ? ", " + amount : ""}, next in ${day.title}`);
      big.addEventListener("click", () => runAsync(async () => this.tick(day.path, next.key)));
    } else if (!day.total) {
      card.createDiv({ cls: "brewin-empty-small", text: "Nothing in this routine is due today." });
    }

    const list = card.createDiv({ cls: "brewin-stack-steps", attr: { role: "list" } });
    day.steps.forEach((s, i) => this.stackStep(list, day, s, i));
  }

  private stackStep(list: HTMLElement, day: StackDay, s: StepView, i: number): void {
    const amount = amountText(s);
    const isNext = day.next?.key === s.key;
    const row = list.createDiv({
      cls: "brewin-stack-step" + (s.done ? " is-done" : "") + (s.skip ? " is-skipped" : "") + (isNext ? " is-next" : ""),
      attr: { role: "listitem" },
    });
    row.createSpan({ cls: "brewin-stack-step-n", text: String(i + 1) });
    const box = row.createEl("button", { cls: "brewin-stack-tick" + (s.done ? " is-done" : ""), text: s.done ? "✓" : "" });
    box.setAttr("role", "checkbox");
    box.setAttr("aria-checked", String(s.done));
    box.setAttr("aria-label", `${s.title}${amount ? ", " + amount : ""}`);
    box.disabled = !!s.skip;
    box.addEventListener("click", () => runAsync(async () => this.tick(day.path, s.key)));
    row.createSpan({ cls: "brewin-stack-step-name", text: s.title });
    const why = s.skip === "not-due" ? "not today" : s.skip === "paused" ? "paused" : s.skip === "vice" ? "a vice" : s.skip === "missing" ? "no such habit" : "";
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

  /** Paused habits stop counting as due, missed or behind, and drop out of the cards above — but
   *  stay listed here so they can be resumed, rather than vanishing. */
  private renderPaused(root: HTMLElement, paused: Habit[]): void {
    root.createDiv({ cls: "brewin-section-header", text: "⏸ Paused" });
    const list = root.createDiv({ cls: "brewin-paused-list" });
    for (const habit of paused) {
      const row = list.createDiv({ cls: "brewin-paused-row" });
      const link = row.createSpan({ cls: "brewin-task-link brewin-paused-title", text: (isVice(habit) ? "🚭 " : "") + habit.title });
      link.addEventListener("click", () => this.openNote(habit.path));
      row.createEl("button", { text: "Resume", cls: "brewin-chip brewin-chip-mini" }).addEventListener("click", () => runAsync(async () => {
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
      body:
        "While paused it isn't due, can't be missed, and doesn't count toward the backlog or a perfect day. " +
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
    this.plugin.notifyUndo(`${habit.title}: ${dateISO} updated.`, this.plugin.recordCheckIn(change, dateISO, `${habit.title} on ${dateISO}`));
    void this.render();
  }

  private heatmap(parent: HTMLElement, habit: Habit, today: string): void {
    const vice = isVice(habit);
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
        if (cell.date > today) c.addClass("future");
        else if (!cell.due) c.addClass("notdue");
        else if (cell.forgiven) c.addClass("forgiven"); // Human mode let this miss go: not a gap in the streak
        else if (cell.breach) c.addClass("breach"); // a vice went over — read as bad, not "progress"
        else if (vice) {
          // A vice's good day is an untouched one, so clean days get the full colour (a clean run
          // should look like a streak, not like a gap) and use within an allowance a lighter one.
          c.addClass(cell.ratio > 0 ? "lvl2" : "lvl4");
        } else {
          // shade by ratio: 4 buckets
          const lvl = cell.ratio >= 1 ? 4 : cell.ratio >= 0.66 ? 3 : cell.ratio >= 0.33 ? 2 : cell.ratio > 0 ? 1 : 0;
          c.addClass("lvl" + lvl);
        }
        const state = (cell.breach ? " — over the limit" : cell.due && cell.satisfied ? (vice ? " — clean" : " — done") : "") + (cell.forgiven ? " — forgiven" : "");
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
          c.setAttr("aria-label", `${cell.date}${cell.due ? "" : " (not due)"}${state}. Tap for details, twice to edit`);
          c.setAttr("title", dayDetail(habit, cell, today));
        } else {
          c.setAttr("aria-label", `${cell.date}${cell.due ? "" : " (not due)"}${state}`);
        }
      }
    }
  }

  private openNote(path: string): void {
    const f = this.app.vault.getAbstractFileByPath(path);
    if (f instanceof TFile) void this.app.workspace.getLeaf(false).openFile(f);
  }
}
