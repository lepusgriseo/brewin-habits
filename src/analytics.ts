// Pure analytics for the heatmap dashboard. No Obsidian imports → unit-testable.

import { addDays, formatISO, parseISO, shortDate } from "./dates";
import { currentStreak, isBreach, isDueOn, isForgiven, modeOf, isSatisfied, isTracked, isVice, valueOn, notesInRange } from "./habit";
import { Habit, HabitKind, HabitMode } from "./types";

export interface DayScore {
  date: string;
  /** Habits due that day. 0 means nothing was scheduled. */
  due: number;
  /** How many of them were satisfied. */
  done: number;
  /** done/due, or null when nothing was due (an empty day, not a failed one). */
  ratio: number | null;
  /** A vice went over its allowance that day. */
  breach: boolean;
  future: boolean;
}

/**
 * Daily completion across a set of habits — the aggregate the heatmap shades.
 *
 * Days with nothing due score `null` rather than 0, so rest days don't read as failures.
 */
export function dailyScores(habits: Habit[], fromISO: string, toISO: string, todayISO: string): DayScore[] {
  const from = parseISO(fromISO);
  const to = parseISO(toISO);
  if (!from || !to || from > to) return [];

  const out: DayScore[] = [];
  let cursor = from;
  let guard = 0;
  while (cursor <= to && guard < 800) {
    const iso = formatISO(cursor);
    let due = 0;
    let done = 0;
    let breach = false;
    for (const h of habits) {
      if (!h.active) continue;
      if (!isDueOn(h, iso)) continue;
      due++;
      if (isSatisfied(h, iso)) done++;
      if (isBreach(h, iso)) breach = true;
    }
    out.push({
      date: iso,
      due,
      done,
      ratio: due > 0 ? done / due : null,
      breach,
      future: iso > todayISO,
    });
    cursor = addDays(cursor, 1);
    guard++;
  }
  return out;
}

/** A tracked thing's days: shaded when logged, blank (never a failure) when not. */
export function trackedScores(habit: Habit, fromISO: string, toISO: string, todayISO: string): DayScore[] {
  return dailyScores([], fromISO, toISO, todayISO).map((s) => (valueOn(habit, s.date) > 0 ? { ...s, due: 1, done: 1, ratio: 1 } : s));
}

/** Shade bucket 0–4 for a score, or -1 when there's nothing to shade. */
export function heatLevel(score: DayScore): number {
  if (score.future || score.ratio === null) return -1;
  const r = score.ratio;
  if (r >= 1) return 4;
  if (r >= 0.66) return 3;
  if (r >= 0.33) return 2;
  if (r > 0) return 1;
  return 0;
}

export interface HeatStats {
  /** Days where everything due was satisfied. */
  perfectDays: number;
  /** Days that had anything due (the denominator). */
  activeDays: number;
  /** Longest run of consecutive perfect days. */
  bestStreak: number;
  /** Days a vice went over. */
  breaches: number;
}

export function heatStats(scores: DayScore[]): HeatStats {
  let perfectDays = 0;
  let activeDays = 0;
  let bestStreak = 0;
  let run = 0;
  let breaches = 0;

  for (const s of scores) {
    if (s.future) continue;
    if (s.breach) breaches++;
    if (s.ratio === null) continue; // nothing due — neither breaks nor extends a run
    activeDays++;
    if (s.ratio >= 1) {
      perfectDays++;
      run++;
      if (run > bestStreak) bestStreak = run;
    } else {
      run = 0;
    }
  }
  return { perfectDays, activeDays, bestStreak, breaches };
}

// ── Weekly-review snapshot ───────────────────────────────────────────────────
//
// Per-habit + aggregate account of one ISO week, for the weekly-review note. The aggregate
// side reuses `dailyScores` / `heatStats` (already the week engine); the per-habit side walks
// the same days applying `isDueOn` / `isSatisfied` / `isBreach`.

export interface HabitWeekRow {
  habit: Habit;
  /** Due-days this week (per the habit's cadence, from its `created` date on). */
  due: number;
  /** Past due-days (plus today, if already satisfied) that were satisfied. Vice → clean days. */
  hit: number;
  /** Past due-days that were not satisfied. Vice → over-allowance days. */
  missed: number;
  /** Of those, how many Human mode forgave (the streak paused instead of ending). */
  forgiven: number;
  /** Due-days a vice went over its allowance (0 for a normal habit). */
  slips: number;
  /** Due-days still ahead this week, or today not yet satisfied — no verdict. */
  pending: number;
  /** `currentStreak(habit, todayISO)` — consecutive satisfied due-days as of now. */
  streak: number;
}

export interface WeekHabitReview {
  perHabit: HabitWeekRow[];
  totals: HeatStats;
  /** The range's per-day scores, kept for callers that want the raw days. */
  scores: DayScore[];
}

/**
 * Bucket one ISO week's habits. `todayISO` is the fence between "missed" (a past due-day that
 * wasn't satisfied) and "pending" (today-not-yet / future — no verdict). Habits not scheduled
 * at all this week are dropped.
 */
export function weekHabitReview(
  habits: Habit[],
  fromISO: string,
  toISO: string,
  todayISO: string
): WeekHabitReview {
  const scores = dailyScores(habits, fromISO, toISO, todayISO);
  const totals = heatStats(scores);
  const days = scores.map((s) => s.date);

  const perHabit: HabitWeekRow[] = [];
  for (const h of habits) {
    if (!h.active) continue;
    let due = 0;
    let hit = 0;
    let missed = 0;
    let slips = 0;
    let forgiven = 0;
    let pending = 0;
    for (const iso of days) {
      if (!isDueOn(h, iso)) continue;
      due++;
      if (isBreach(h, iso)) slips++;
      if (iso > todayISO) pending++;
      else if (iso === todayISO) isSatisfied(h, iso) ? hit++ : pending++;
      else isSatisfied(h, iso) ? hit++ : missed++;
      if (isForgiven(h, iso, todayISO)) forgiven++;
    }
    if (!due) continue;
    perHabit.push({ habit: h, due, hit, missed, forgiven, slips, pending, streak: currentStreak(h, todayISO) });
  }
  perHabit.sort((a, b) => a.habit.title.localeCompare(b.habit.title));

  return { perHabit, totals, scores };
}

/** One habit on one day, for the day note. */
export interface HabitDayRow {
  path: string;
  title: string;
  kind: HabitKind;
  vice: boolean;
  /** What was logged that day (binary: 1 = done). */
  value: number;
  /** Build: the minimum to hit. Vice: the most allowed. */
  target: number;
  unit: string;
  /** The weekly review's verdict for this one day: pending is today-not-yet or a future day. */
  verdict: "hit" | "missed" | "pending";
  /** A vice went over its allowance that day. */
  slipped: boolean;
  /** Human mode forgave that day's miss. */
  forgiven: boolean;
  /** "robot" or "human". */
  mode: HabitMode;
  /** The streak as it stood on that day (as of today, for a future day). */
  streak: number;
}

/** The habits due on one day and how each went — `weekHabitReview` over a one-day range. */
export function dayHabitReview(habits: Habit[], dateISO: string, todayISO: string): HabitDayRow[] {
  return weekHabitReview(habits, dateISO, dateISO, todayISO).perHabit.map((r) => ({
    path: r.habit.path,
    title: r.habit.title,
    kind: r.habit.kind,
    vice: isVice(r.habit),
    value: valueOn(r.habit, dateISO),
    target: r.habit.target,
    unit: r.habit.unit,
    verdict: r.hit ? "hit" : r.missed ? "missed" : "pending",
    slipped: r.slips > 0,
    forgiven: r.forgiven > 0,
    mode: modeOf(r.habit),
    streak: dateISO < todayISO ? currentStreak(r.habit, dateISO) : r.streak,
  }));
}

/** One habit over a stretch of days, for the weekly and monthly review notes. */
export interface HabitRangeRow {
  path: string;
  title: string;
  kind: HabitKind;
  vice: boolean;
  /** The weekly review's counts over the range (vice: hit = clean days, slips = days over). */
  due: number;
  hit: number;
  missed: number;
  /** Of the missed (or, for a vice, slipped) days, how many Human mode forgave. */
  forgiven: number;
  slips: number;
  pending: number;
  /** The streak as it stood on the range's last day (as of today, while the range is still running). */
  streak: number;
}

export interface HabitRangeReview {
  rows: HabitRangeRow[];
  totals: HeatStats;
  /** Notes written on days in the range, oldest first. Added in 1.10.0. */
  notes: ReturnType<typeof notesInRange>;
}

/** Every habit due in [fromISO, toISO] and how it went — `weekHabitReview` over any range. */
export function rangeHabitReview(habits: Habit[], fromISO: string, toISO: string, todayISO: string): HabitRangeReview {
  const r = weekHabitReview(habits, fromISO, toISO, todayISO);
  return {
    rows: r.perHabit.map((x) => ({
      path: x.habit.path,
      title: x.habit.title,
      kind: x.habit.kind,
      vice: isVice(x.habit),
      due: x.due,
      hit: x.hit,
      missed: x.missed,
      forgiven: x.forgiven,
      slips: x.slips,
      pending: x.pending,
      streak: toISO < todayISO ? currentStreak(x.habit, toISO) : x.streak,
    })),
    totals: r.totals,
    notes: notesInRange(habits.filter((h) => h.active && !isTracked(h)), fromISO, toISO),
  };
}

/**
 * The markdown that goes under `### Habits this week` in the review note — a per-habit table
 * plus a one-line aggregate. Returns the body only; the heading is owned by `fillSection`.
 */
export function formatWeekHabitBlock(
  r: WeekHabitReview,
  m: { weekLabel: string; startISO: string; endISO: string; generatedISO: string }
): string {
  const lines: string[] = [
    `*${m.weekLabel} · ${shortDate(m.startISO)} – ${shortDate(m.endISO)} · generated ${m.generatedISO}*`,
  ];

  if (!r.perHabit.length) {
    lines.push("", "_No active habits for this week._");
    return lines.join("\n");
  }

  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  lines.push("", "| Habit | Hit | Missed | Streak |", "| --- | --- | --- | --- |");
  for (const row of r.perHabit) {
    const vice = isVice(row.habit);
    const name = vice ? `${row.habit.title} (avoid)` : row.habit.title;
    const hit = vice ? `${row.hit} clean` : String(row.hit);
    const missed = (vice ? plural(row.slips, "slip") : String(row.missed)) + (row.forgiven ? ` (${row.forgiven} forgiven)` : "");
    lines.push(`| ${name} | ${hit} | ${missed} | ${row.streak} |`);
  }

  const t = r.totals;
  let summary = `**${t.perfectDays} / ${t.activeDays} full days · best run ${t.bestStreak}`;
  if (t.breaches > 0) summary += ` · ${plural(t.breaches, "slip")} this week`;
  lines.push("", summary + "**");

  if (r.perHabit.some((row) => row.pending > 0)) {
    lines.push("", "_Some days this week are still pending._");
  }

  return lines.join("\n");
}

/** Split a flat day list into week columns starting on `weekStart` (0=Sun, 1=Mon). */
export function toWeekColumns(scores: DayScore[], weekStart: number): (DayScore | null)[][] {
  if (!scores.length) return [];
  const cols: (DayScore | null)[][] = [];
  let col: (DayScore | null)[] = [];

  // Pad the first column so each row is a consistent weekday.
  const first = parseISO(scores[0].date)!;
  const lead = (first.getUTCDay() - weekStart + 7) % 7;
  for (let i = 0; i < lead; i++) col.push(null);

  for (const s of scores) {
    col.push(s);
    if (col.length === 7) {
      cols.push(col);
      col = [];
    }
  }
  if (col.length) {
    while (col.length < 7) col.push(null);
    cols.push(col);
  }
  return cols;
}
