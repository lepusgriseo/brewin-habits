import { ItemView, WorkspaceLeaf } from "obsidian";
import { addDays, formatISO, parseISO, todayISO } from "./dates";
import { dailyScores, heatLevel, heatStats, toWeekColumns, trackedScores } from "./analytics";
import { isTracked, isVice, shortDay, trackLine } from "./habit";
import { iconBtn, viewBar } from "./bar";
import { runAsync } from "./runAsync";
import type BrewinHabitsPlugin from "./main";

export const ANALYTICS_VIEW_TYPE = "brewin-analytics";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A year of consistency at a glance — one heatmap, nothing else competing with it. */
export class AnalyticsView extends ItemView {
  /** "" = every habit combined; otherwise a single habit's path. */
  private focus = "";

  constructor(leaf: WorkspaceLeaf, private plugin: BrewinHabitsPlugin) {
    super(leaf);
  }

  getViewType(): string {
    return ANALYTICS_VIEW_TYPE;
  }
  getDisplayText(): string {
    return "Analytics";
  }
  getIcon(): string {
    return "bar-chart";
  }

  async onOpen(): Promise<void> {
    this.render();
  }

  render(): void {
    const root = this.contentEl;
    root.empty();
    root.addClass("brewin-analytics");

    const today = todayISO();
    const all = this.plugin.habits.getHabits().filter((h) => this.plugin.settings.vicesOn || !isVice(h));

    // ── Toolbar: which habit(s) to show ──
    const bar = viewBar(root, "The year");
    const sel = bar.createEl("select", { cls: "dropdown brewin-habits-pick", attr: { "aria-label": "Which habit" } });
    sel.createEl("option", { text: "All habits", value: "" });
    all.forEach((h) =>
      sel.createEl("option", { text: h.title + (isVice(h) ? " (vice)" : isTracked(h) ? " (tracked)" : "") + (h.active ? "" : " (paused)"), value: h.path })
    );
    sel.value = this.focus;
    sel.addEventListener("change", () => {
      this.focus = sel.value;
      this.render();
    });
    iconBtn(bar, "flame", "Back to habits", () => runAsync(async () => this.plugin.activateHabits()));

    if (!all.length) {
      root.createDiv({ cls: "brewin-empty", text: "No habits yet. Make one in the Habits view (＋); this page then shows a year of each one, a square a day, with your full days and best run." });
      return;
    }

    // A single habit is shown with its whole history even while paused — scoring skips inactive
    // habits, which is right for "all habits" but left a paused habit's own year blank.
    const habits = this.focus ? all.filter((h) => h.path === this.focus).map((h) => ({ ...h, active: true })) : all.filter((h) => !isTracked(h));
    const tracked = this.focus ? habits.find(isTracked) : undefined;
    // At most a rolling year ending today, but no earlier than the first habit shown began: months
    // before anything existed are just empty columns, and on a phone they filled the whole screen.
    const yearAgo = formatISO(addDays(parseISO(today)!, -363));
    const firsts = habits
      .filter((h) => h.active)
      .map((h) => [h.created, ...Object.keys(h.log)].filter((d): d is string => !!d).sort()[0])
      .filter((d): d is string => !!d);
    const earliest = firsts.length ? firsts.sort()[0] : today;
    const start = earliest > today ? today : earliest > yearAgo ? earliest : yearAgo;
    const scores = tracked ? trackedScores(tracked, start, today, today) : dailyScores(habits, start, today, today);
    const cols = toWeekColumns(scores, this.plugin.settings.firstDayOfWeek);

    // ── Month labels, aligned to the week column each month starts in ──
    const scroller = root.createDiv({ cls: "brewin-hm-scroll" });
    const grid = scroller.createDiv({ cls: "brewin-hm" });
    const monthRow = grid.createDiv({ cls: "brewin-hm-months" });
    let lastMonth = -1;
    cols.forEach((col) => {
      const firstReal = col.find((c) => c !== null);
      const label = monthRow.createDiv({ cls: "brewin-hm-month" });
      if (firstReal) {
        const m = parseISO(firstReal.date)!.getUTCMonth();
        if (m !== lastMonth) {
          label.setText(MONTHS[m]);
          lastMonth = m;
        }
      }
    });

    // ── The heatmap ──
    const body = grid.createDiv({ cls: "brewin-hm-body" });
    for (const col of cols) {
      const colEl = body.createDiv({ cls: "brewin-hm-col" });
      for (const cell of col) {
        const c = colEl.createDiv({ cls: "brewin-hm-cell" });
        if (!cell) {
          c.addClass("pad");
          continue;
        }
        if (cell.future) c.addClass("future");
        else if (cell.breach) c.addClass("breach");
        else {
          const lvl = heatLevel(cell);
          c.addClass(lvl < 0 ? "empty" : "lvl" + lvl);
        }
        c.setAttr(
          "aria-label",
          tracked
            ? `${shortDay(cell.date)}: ${cell.done ? "logged" : "nothing logged"}`
            : cell.ratio === null
            ? `${shortDay(cell.date)}: nothing due`
            : `${shortDay(cell.date)}: ${cell.done}/${cell.due} done${cell.breach ? ", a vice went over" : ""}`
        );
      }
    }

    // ── Legend + the few numbers that make the colours readable ──
    const legend = root.createDiv({ cls: "brewin-hm-legend" });
    legend.createSpan({ text: "Less" });
    [0, 1, 2, 3, 4].forEach((l) => legend.createSpan({ cls: `brewin-hm-cell lvl${l}` }));
    legend.createSpan({ text: "More" });
    const breachKey = legend.createSpan({ cls: "brewin-hm-legend-item" });
    breachKey.createSpan({ cls: "brewin-hm-cell breach" });
    breachKey.createSpan({ text: "vice over limit" });

    // Newest weeks are on the right; open there, so a narrow pane shows recent days, not the oldest.
    window.requestAnimationFrame(() => {
      scroller.scrollLeft = scroller.scrollWidth;
    });

    if (tracked) {
      root.createDiv({ cls: "brewin-hm-stats", text: trackLine(tracked, today) });
      return;
    }
    const s = heatStats(scores);
    root.createDiv({
      cls: "brewin-hm-stats",
      text:
        `${s.perfectDays}/${s.activeDays} full days · best run ${s.bestStreak}` +
        (s.breaches ? ` · ${s.breaches} slip${s.breaches === 1 ? "" : "s"}` : ""),
    });
  }
}
