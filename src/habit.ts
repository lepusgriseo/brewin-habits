// Pure habit logic + frontmatter mapping. No Obsidian imports → unit-testable.
// A habit is a recurring behaviour with a per-day completion log; consistency
// (streaks, heatmap) is what matters, not a due/deadline.

import { addDays, coerceISO, formatISO, parseISO } from "./dates";
import { occursOnISO } from "./rrule";
import { Habit, HabitKind, HabitMode, HabitPolarity } from "./types";

export const HABIT_TAG = "habit";

/** `mode: human` → human; anything else (or nothing) → robot, today's rules. */
export function asMode(v: unknown): HabitMode {
  return typeof v === "string" && v.trim().toLowerCase() === "human" ? "human" : "robot";
}

function asKind(v: unknown): HabitKind {
  return String(v ?? "binary").toLowerCase() === "count" ? "count" : "binary";
}
function num(v: unknown, dflt: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : dflt;
}
function asLog(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (v && typeof v === "object" && !Array.isArray(v)) {
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      const iso = coerceISO(k);
      if (!iso) continue;
      const n = Number(val);
      out[iso] = Number.isFinite(n) ? n : (val ? 1 : 0);
    }
  }
  return out;
}

function asPolarity(v: unknown): HabitPolarity {
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  return s === "avoid" || s === "track" ? s : "build";
}

export function habitFromFrontmatter(fm: Record<string, unknown>, path: string, basename: string): Habit {
  const kind = asKind(fm.kind);
  const polarity = asPolarity(fm.polarity);
  const title = typeof fm.title === "string" && fm.title.trim() ? fm.title.trim() : basename;
  return {
    path,
    title,
    cadence: fm.cadence ? String(fm.cadence) : "FREQ=DAILY",
    kind,
    polarity,
    // A binary vice allows 0 (any occurrence is a slip); a binary habit needs 1.
    target:
      kind === "binary"
        ? polarity === "avoid"
          ? Math.max(0, num(fm.target, 0))
          : 1
        : Math.max(polarity === "avoid" ? 0 : 1, num(fm.target, polarity === "avoid" ? 0 : 1)),
    unit: fm.unit ? String(fm.unit) : "",
    step: Math.max(1, num(fm.step, 1)),
    log: asLog(fm.log),
    active: fm.active === undefined ? true : Boolean(fm.active),
    created: coerceISO(fm.created),
    modified: coerceISO(fm.modified),
    remindAt: asHM(fm.remind_at),
    mode: asMode(fm.mode),
    notes: asNotes(fm.notes),
    goal: linkPath(fm.goal),
    pillar: typeof fm.pillar === "string" && fm.pillar.trim() ? fm.pillar.trim() : null,
  };
}

/** "[[Goals/Fit by June|Fit]]" → "Goals/Fit by June"; a plain value as it is; null for none. */
export function linkPath(v: unknown): string | null {
  const first: unknown = Array.isArray(v) ? (v as unknown[])[0] : v;
  if (typeof first !== "string") return null;
  const m = /^\s*\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]\s*$/.exec(first);
  const p = (m ? m[1] : first).trim();
  return p || null;
}

function asNotes(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (v && typeof v === "object" && !Array.isArray(v)) {
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      const iso = coerceISO(k);
      const text = typeof val === "string" ? val.trim() : typeof val === "number" ? String(val) : "";
      if (iso && text) out[iso] = text;
    }
  }
  return out;
}

/** The notes with `text` on `dateISO` (blank removes it), sorted by date. Never mutates. */
export function withNote(notes: Record<string, string> | undefined, dateISO: string, text: string): Record<string, string> {
  const all: Record<string, string> = { ...(notes ?? {}) };
  const t = text.replace(/\s+/g, " ").trim();
  if (t) all[dateISO] = t;
  else delete all[dateISO];
  const out: Record<string, string> = {};
  for (const k of Object.keys(all).sort()) out[k] = all[k];
  return out;
}

/** Notes in [fromISO, toISO], oldest first, with whether the day was a hit (for the review's reflections). */
export function notesInRange(habits: readonly Habit[], fromISO: string, toISO: string): { date: string; path: string; title: string; vice: boolean; hit: boolean; text: string }[] {
  const out: { date: string; path: string; title: string; vice: boolean; hit: boolean; text: string }[] = [];
  for (const h of habits) {
    for (const [date, text] of Object.entries(h.notes ?? {})) {
      if (date < fromISO || date > toISO) continue;
      out.push({ date, path: h.path, title: h.title, vice: isVice(h), hit: isSatisfied(h, date), text });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
}

/**
 * "HH:MM" from a `remind_at:` value. An unquoted 20:00 read by a YAML 1.1 parser arrives as the
 * sexagesimal number 1200 (minutes), so a whole number under a day is taken as minutes.
 */
export function asHM(v: unknown): string | null {
  if (typeof v === "number" && Number.isInteger(v) && v >= 0 && v < 1440) {
    return `${String(Math.floor(v / 60)).padStart(2, "0")}:${String(v % 60).padStart(2, "0")}`;
  }
  const m = /^(\d{1,2}):(\d{2})$/.exec(typeof v === "string" ? v.trim() : "");
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return `${m[1].padStart(2, "0")}:${m[2]}`;
}

/** Value logged on a date (0 if none). */
export function valueOn(habit: Habit, dateISO: string): number {
  return habit.log[dateISO] ?? 0;
}

export function isVice(habit: Habit): boolean {
  return habit.polarity === "avoid";
}

/** Just tracked: a record of when, with no target, streak, points or misses. */
export function isTracked(habit: Pick<Habit, "polarity">): boolean {
  return habit.polarity === "track";
}

/**
 * Was the day a success? For a habit that means reaching the target; for a vice it means
 * staying at or under the allowed maximum (so an untouched day is already a win). For something
 * just tracked it only means it was logged.
 */
export function isSatisfied(habit: Habit, dateISO: string): boolean {
  const v = valueOn(habit, dateISO);
  if (isTracked(habit)) return v > 0;
  return isVice(habit) ? v <= habit.target : v >= habit.target;
}

/**
 * The Today view's habit groups (vices and tracked things are left out: they have no "done"). With `doneOn`, a habit
 * whose day is met moves to `done`, due or not, and moves back the moment it falls short again;
 * off, done habits stay in `due` or `rest` as before. Order within each group is kept.
 */
export function todayGroups(habits: Habit[], iso: string, doneOn: boolean): { due: Habit[]; rest: Habit[]; done: Habit[] } {
  const out = { due: [] as Habit[], rest: [] as Habit[], done: [] as Habit[] };
  for (const h of habits) {
    if (isVice(h) || isTracked(h)) continue;
    if (doneOn && isSatisfied(h, iso)) out.done.push(h);
    else if (isDueOn(h, iso)) out.due.push(h);
    else out.rest.push(h);
  }
  return out;
}

/** Did a vice exceed its allowance on this date? Always false for a normal habit. */
export function isBreach(habit: Habit, dateISO: string): boolean {
  return isVice(habit) && valueOn(habit, dateISO) > habit.target;
}

/**
 * Progress toward the day's goal, 0–1. For a vice this is "allowance used", so 1 means
 * you're at the limit and anything above it is a breach.
 */
export function ratioOn(habit: Habit, dateISO: string): number {
  const v = valueOn(habit, dateISO);
  if (isTracked(habit)) return v > 0 ? 1 : 0;
  if (isVice(habit)) {
    if (habit.target <= 0) return v > 0 ? 1 : 0; // abstinence: any use is "full"
    return Math.max(0, Math.min(1, v / habit.target));
  }
  if (habit.target <= 0) return 0;
  return Math.max(0, Math.min(1, v / habit.target));
}

/**
 * Is the habit scheduled (due) on `dateISO` per its cadence? Something just tracked never is, which
 * is what keeps it out of misses, streaks, perfect days, the backlog, reminders and the reviews.
 */
export function isDueOn(habit: Habit, dateISO: string): boolean {
  if (isTracked(habit)) return false;
  return occursOnISO(habit.cadence, habit.created, dateISO);
}

/** The next day on or after `fromISO` the habit is due, looking up to a year ahead; null if none. */
export function nextDueOn(habit: Habit, fromISO: string): string | null {
  let d = parseISO(fromISO);
  for (let i = 0; d && i < 400; i++) {
    const iso = formatISO(d);
    if (isDueOn(habit, iso)) return iso;
    d = addDays(d, 1);
  }
  return null;
}

/**
 * The card's cadence line: the rule in plain words, then why it's due today or when it's due next.
 * "Mon, Wed, Fri · due today, Friday" · "Mon, Wed, Fri · next Mon 7 Dec" · "Every day".
 */
export function cadenceLine(habit: Habit, todayISO: string, describe: (rule: string) => string): string {
  const words = describe(habit.cadence);
  const everyDay = words === "Every day";
  if (isDueOn(habit, todayISO)) return everyDay ? words : `${words} · due today, ${weekdayName(todayISO)}`;
  const next = nextDueOn(habit, todayISO);
  if (!next) return `${words} · not due again`;
  const tomorrow = formatISO(addDays(parseISO(todayISO)!, 1));
  if (next === tomorrow) return `${words} · due tomorrow`;
  return `${words} · next ${weekdayName(next).slice(0, 3)} ${Number(next.slice(8))} ${MONTHS[Number(next.slice(5, 7)) - 1]}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function weekdayName(iso: string): string {
  return ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][parseISO(iso)!.getUTCDay()];
}

// ── Robot and Human mode ─────────────────────────────────────────────────────

/** Human mode forgives one miss in any this-many days (the miss itself and the 6 before it). */
export const GRACE_DAYS = 7;

export function modeOf(habit: Habit): HabitMode {
  return habit.mode === "human" ? "human" : "robot";
}

/** A past due-day that wasn't satisfied (for a vice: went over). Today is never a miss: it's still open. */
export function isMiss(habit: Habit, dateISO: string, todayISO: string): boolean {
  return dateISO < todayISO && isDueOn(habit, dateISO) && !isSatisfied(habit, dateISO);
}

/** The last due-day strictly before `dateISO`, looking back up to a year; null if none. */
export function prevDueBefore(habit: Habit, dateISO: string): string | null {
  let d = parseISO(dateISO);
  for (let i = 0; d && i < 400; i++) {
    d = addDays(d, -1);
    const iso = formatISO(d);
    if (habit.created && iso < habit.created) return null;
    if (isDueOn(habit, iso)) return iso;
  }
  return null;
}

/**
 * Human mode's forgiven miss: a miss with no other miss in the 6 days before it, whose previous
 * due-day was not missed either. So one slip a week is let go, but two in a row (even on a weekly
 * habit, a week apart) or a second within 7 days are not. Always false in Robot mode.
 */
export function isForgiven(habit: Habit, dateISO: string, todayISO: string): boolean {
  if (modeOf(habit) !== "human" || !isMiss(habit, dateISO, todayISO)) return false;
  const prev = prevDueBefore(habit, dateISO);
  if (prev && isMiss(habit, prev, todayISO)) return false;
  const d = parseISO(dateISO)!;
  for (let i = 1; i < GRACE_DAYS; i++) {
    if (isMiss(habit, formatISO(addDays(d, -i)), todayISO)) return false;
  }
  return true;
}

/** What a Human-mode card says about its slip; null in Robot mode. */
export interface SlipState {
  /** No miss in the last 6 days: a slip today would be forgiven. */
  spare: boolean;
  /** The most recent miss within the window, if any. */
  lastMiss: string | null;
  /** The day a slip is spare again (the last miss + 7 days); null when it already is. */
  spareAgain: string | null;
  /** The previous due-day was missed and today is due and not yet done: missing today ends the streak. */
  warn: boolean;
}

export function slipState(habit: Habit, todayISO: string): SlipState | null {
  if (modeOf(habit) !== "human") return null;
  const today = parseISO(todayISO);
  if (!today) return null;
  let lastMiss: string | null = null;
  for (let i = 1; i < GRACE_DAYS; i++) {
    const iso = formatISO(addDays(today, -i));
    if (isMiss(habit, iso, todayISO)) {
      lastMiss = iso;
      break;
    }
  }
  const prev = prevDueBefore(habit, todayISO);
  const warn = !!prev && isMiss(habit, prev, todayISO) && isDueOn(habit, todayISO) && !isSatisfied(habit, todayISO);
  return {
    spare: !lastMiss,
    lastMiss,
    spareAgain: lastMiss ? formatISO(addDays(parseISO(lastMiss)!, GRACE_DAYS)) : null,
    warn,
  };
}

/** The Human-mode line on a card: "1 slip spare this week" · "Slip used · spare again Wed 16 Dec" · the warning. */
export function slipLine(habit: Habit, todayISO: string): { text: string; warn: boolean } | null {
  const s = slipState(habit, todayISO);
  if (!s) return null;
  const vice = isVice(habit);
  if (s.warn) {
    const prev = prevDueBefore(habit, todayISO)!;
    const yesterday = formatISO(addDays(parseISO(todayISO)!, -1));
    const when = prev === yesterday ? "yesterday" : `on ${shortDay(prev)}`;
    return { text: vice ? `Over the limit ${when}: stay clean today or the streak ends` : `Missed ${when}: don't miss today or the streak ends`, warn: true };
  }
  if (s.spare) return { text: "1 slip spare this week", warn: false };
  return { text: `Slip used · spare again ${shortDay(s.spareAgain!)}`, warn: false };
}

/** "Thu 10 Dec". */
export function shortDay(iso: string): string {
  return `${weekdayName(iso).slice(0, 3)} ${Number(iso.slice(8))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
}

/**
 * Current streak = consecutive **due-days** ending at the most recent one that are satisfied.
 * Today counts as "still pending" — an unsatisfied today does not break the streak; we look
 * back from yesterday in that case. In Human mode a forgiven miss pauses it: the day adds nothing
 * and the count carries on past it.
 */
export function currentStreak(habit: Habit, todayISO: string): number {
  if (isTracked(habit)) return 0;
  let streak = 0;
  let cursor = parseISO(todayISO);
  if (!cursor) return 0;
  let guard = 0;
  const MAX = 366 * 5;
  while (guard < MAX) {
    const iso = formatISO(cursor);
    if (isDueOn(habit, iso)) {
      if (isSatisfied(habit, iso)) {
        streak++;
      } else if (iso === todayISO) {
        // pending today — skip without breaking
      } else if (isForgiven(habit, iso, todayISO)) {
        // Human mode's one slip a week: the streak pauses here rather than ending
      } else {
        break;
      }
    }
    cursor = addDays(cursor, -1);
    guard++;
  }
  return streak;
}

/** Heatmap cells for the last `weeks` weeks up to `todayISO` (oldest → newest), week-aligned. */
export interface HeatCell {
  date: string;
  due: boolean;
  ratio: number; // 0..1
  satisfied: boolean;
  /** A vice went over its allowance on this day. */
  breach: boolean;
  /** Human mode let this miss go: the streak paused rather than ended. */
  forgiven: boolean;
}

export function heatmapCells(habit: Habit, todayISO: string, weeks: number, weekStart: number): HeatCell[][] {
  const today = parseISO(todayISO)!;
  // Find the start of the current week, then go back (weeks-1) weeks.
  const dow = today.getUTCDay(); // 0=Sun..6=Sat
  const backToWeekStart = (dow - weekStart + 7) % 7;
  const curWeekStart = addDays(today, -backToWeekStart);
  const gridStart = addDays(curWeekStart, -(weeks - 1) * 7);

  const cols: HeatCell[][] = [];
  for (let w = 0; w < weeks; w++) {
    const col: HeatCell[] = [];
    for (let d = 0; d < 7; d++) {
      const cell = addDays(gridStart, w * 7 + d);
      const iso = formatISO(cell);
      col.push({
        date: iso,
        due: isDueOn(habit, iso),
        ratio: ratioOn(habit, iso),
        satisfied: isSatisfied(habit, iso),
        breach: isBreach(habit, iso),
        forgiven: isForgiven(habit, iso, todayISO),
      });
    }
    cols.push(col);
  }
  return cols;
}

/** Apply a completion action, returning a new log (does not mutate). */
export function withMarked(habit: Habit, dateISO: string, action: "toggle" | "inc" | "dec" | "clear"): Record<string, number> {
  const log = { ...habit.log };
  const cur = log[dateISO] ?? 0;
  // A binary vice logs a slip: 1 = it happened. Same mechanic, opposite meaning.
  if (habit.kind === "binary") {
    if (action === "clear" || (action === "toggle" && cur >= 1)) delete log[dateISO];
    else log[dateISO] = 1;
    return log;
  }
  // count
  if (action === "clear") {
    delete log[dateISO];
  } else if (action === "dec") {
    const next = tidy(cur - habit.step);
    if (next <= 0) delete log[dateISO];
    else log[dateISO] = next;
  } else {
    // inc or toggle → add a step (toggle behaves as inc for counts)
    log[dateISO] = tidy(cur + habit.step);
  }
  return log;
}

/** Float dust away: 0.1 + 0.2 is 0.3, and an amount keeps at most two decimals. */
const tidy = (n: number) => Math.round(n * 100) / 100;

/**
 * An amount typed by hand: "23", "1.5" or "1,5" (a decimal comma is fine here, where one number is
 * typed at a time). Null when it isn't a number; never negative.
 */
export function parseAmount(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? Math.max(0, tidy(n)) : null;
}

/**
 * Set an ABSOLUTE logged value for one day, returning a new log — the back-fill path for a day
 * you forgot to record. A binary habit stores 1 for "yes" (any positive input) and drops the
 * entry for 0; a count stores the floored value and drops it at 0. Never mutates.
 */
export function withValue(habit: Habit, dateISO: string, value: number): Record<string, number> {
  const log = { ...habit.log };
  // Count habits keep decimals (1.5 km, 6.8 g); a yes/no habit is 1 or nothing.
  const v = Number.isFinite(value) ? Math.max(0, tidy(value)) : 0;
  if (v <= 0) delete log[dateISO];
  else log[dateISO] = habit.kind === "binary" ? 1 : v;
  return log;
}

// ── Just tracked ─────────────────────────────────────────────────────────────

export interface TrackStats {
  /** The last day it was logged, on or before today; null when it never was. */
  last: string | null;
  /** Days since then (0 = today). */
  daysAgo: number | null;
  /** Days logged this calendar month. */
  thisMonth: number;
  /** Mean days between one logged day and the next; null until there are two. */
  averageGap: number | null;
}

/** When it last happened and how often: all a tracked card has to say. Counts days, not amounts. */
export function trackStats(habit: Habit, todayISO: string): TrackStats {
  const logged = Object.keys(habit.log)
    .filter((d) => d <= todayISO && habit.log[d] > 0)
    .sort();
  const last = logged.length ? logged[logged.length - 1] : null;
  const between = (a: string, b: string) => Math.round((parseISO(b)!.getTime() - parseISO(a)!.getTime()) / 86400000);
  return {
    last,
    daysAgo: last ? between(last, todayISO) : null,
    thisMonth: logged.filter((d) => d.slice(0, 7) === todayISO.slice(0, 7)).length,
    averageGap: last && logged.length > 1 ? between(logged[0], last) / (logged.length - 1) : null,
  };
}

/** "Last: 6 days ago, Mon 21 Dec · 2 days this month · every 12 days on average". */
export function trackLine(habit: Habit, todayISO: string): string {
  const s = trackStats(habit, todayISO);
  if (!s.last || s.daysAgo === null) return "Nothing logged yet";
  const year = s.last.slice(0, 4) === todayISO.slice(0, 4) ? "" : ` ${s.last.slice(0, 4)}`;
  const ago = s.daysAgo === 0 ? "today" : `${s.daysAgo === 1 ? "yesterday" : `${s.daysAgo} days ago`}, ${shortDay(s.last)}${year}`;
  const parts = [`Last: ${ago}`, `${s.thisMonth} day${s.thisMonth === 1 ? "" : "s"} this month`];
  if (s.averageGap !== null) {
    const gap = Math.round(s.averageGap);
    parts.push(gap <= 1 ? "about every day" : `every ${gap} days on average`);
  }
  return parts.join(" · ");
}

// ── A command per habit ──────────────────────────────────────────────────────

/** The command's id, from the note's file name so renaming the title on the card doesn't change it. */
export function habitCommandId(habit: Pick<Habit, "path">): string {
  const base = (habit.path.split("/").pop() ?? habit.path).replace(/\.md$/i, "");
  return "check-" + (base.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "habit");
}

/** What the command says it does: "Done: Reading", "Add 500 ml: Drink water", "Log a slip: Cigars". */
export function habitCommandName(habit: Pick<Habit, "title" | "kind" | "polarity" | "step" | "unit">): string {
  const vice = habit.polarity === "avoid";
  if (isTracked(habit)) return `Log: ${habit.title}`;
  if (habit.kind === "binary") return `${vice ? "Log a slip" : "Done"}: ${habit.title}`;
  const amount = `${Math.round(habit.step * 100) / 100}${habit.unit ? " " + habit.unit : ""}`;
  return `${vice ? "Log" : "Add"} ${amount}: ${habit.title}`;
}

// ── Streak milestones ────────────────────────────────────────────────────────

export const MILESTONES = [7, 30, 100, 365];

/** The highest milestone a streak has reached, or null below the first. */
export function milestoneOf(streak: number): number | null {
  let out: number | null = null;
  for (const m of MILESTONES) if (streak >= m) out = m;
  return out;
}

/** The milestone a change in streak just crossed (before < m ≤ after), or null. Never on the way down. */
export function crossedMilestone(before: number, after: number): number | null {
  let out: number | null = null;
  for (const m of MILESTONES) if (before < m && after >= m) out = m;
  return out;
}

/** What to say, once, when a milestone is crossed. */
export function milestoneText(title: string, m: number): string {
  const words: Record<number, string> = { 7: "a week", 30: "a month", 100: "a hundred days", 365: "a year" };
  return `🏅 ${title}: ${m} in a row — ${words[m] ?? `${m} days`}.`;
}

// ── Heatmap labels and day details ───────────────────────────────────────────

/**
 * A month name over the column a month starts in (its 1st falls in that week), else "". The first
 * column is named too unless a new month starts within its next two columns, so labels never crowd.
 */
export function heatMonthLabels(cols: readonly (readonly { date: string }[])[]): string[] {
  const starts = cols.map((col) => col.find((c) => c.date.endsWith("-01")) ?? null);
  const out = starts.map((c) => (c ? MONTHS[Number(c.date.slice(5, 7)) - 1] : ""));
  if (cols.length && !out[0] && !out.slice(1, 3).some(Boolean)) out[0] = MONTHS[Number(cols[0][0].date.slice(5, 7)) - 1];
  return out;
}

/** One heatmap day in words: "Fri 4 Dec · 6.8 of 6.8 g · done", "Tue 1 Dec · not due", "… · over the limit". */
export function dayDetail(habit: Habit, cell: HeatCell, todayISO: string): string {
  const d = parseISO(cell.date)!;
  const when = `${weekdayName(cell.date).slice(0, 3)} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${cell.date === todayISO ? " (today)" : ""}`;
  if (cell.date > todayISO) return `${when} · to come`;
  const v = valueOn(habit, cell.date);
  const unit = habit.unit ? " " + habit.unit : "";
  if (isTracked(habit)) {
    const text = habit.notes?.[cell.date];
    return `${when} · ${v <= 0 ? "nothing logged" : habit.kind === "count" ? `${v}${unit} logged` : "logged"}${text ? ` · “${text}”` : ""}`;
  }
  const vice = isVice(habit);
  const parts = [when];
  if (habit.kind === "count") parts.push(vice ? `${v}${unit}${habit.target > 0 ? ` of ${habit.target}${unit} allowed` : ""}` : `${v} of ${habit.target}${unit}`);
  if (!cell.due) parts.push(v > 0 ? "not due, logged anyway" : "not due");
  else if (cell.breach) parts.push(cell.forgiven ? "over the limit, forgiven (Human mode)" : "over the limit");
  else if (vice) parts.push(v > 0 ? "within the allowance" : "clean");
  else parts.push(cell.satisfied ? "done" : cell.date === todayISO ? "not yet" : (v > 0 ? "part done" : "missed") + (cell.forgiven ? ", forgiven (Human mode)" : ""));
  const note = habit.notes?.[cell.date];
  return parts.join(" · ") + (note ? ` · “${note}”` : "");
}

// ── Reminders ────────────────────────────────────────────────────────────────

/** One habit reminder for a day, in the shape Brewin Planner's reminders take. */
export interface HabitReminder {
  key: string;
  title: string;
  subtitle: string;
  path: string;
  /** "HH:MM" */
  at: string;
}

/** Habits with a reminder time that are due on `iso` and not done yet. Vices and paused habits never remind. */
export function habitReminders(habits: readonly Habit[], iso: string): HabitReminder[] {
  const out: HabitReminder[] = [];
  for (const h of habits) {
    if (!h.remindAt || !h.active || isVice(h) || !isDueOn(h, iso) || isSatisfied(h, iso)) continue;
    const unit = h.unit ? " " + h.unit : "";
    out.push({
      key: `habit|${h.path}|${iso}|${h.remindAt}`,
      title: h.title,
      subtitle: h.kind === "count" ? `habit · ${valueOn(h, iso)} of ${h.target}${unit} so far` : "habit",
      path: h.path,
      at: h.remindAt,
    });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at) || a.title.localeCompare(b.title));
}

/** Reminders whose time falls in (fromMin, toMin], minutes after midnight. */
export function remindersBetween(rems: readonly HabitReminder[], fromMin: number, toMin: number): HabitReminder[] {
  return rems.filter((r) => {
    const [h, m] = r.at.split(":").map(Number);
    const at = h * 60 + m;
    return at > fromMin && at <= toMin;
  });
}

// ── What a habit serves ──────────────────────────────────────────────────────

/** Hits of due days over the 7 days ending `iso`. Today counts once it's settled: a habit done, or a vice slipped. */
export function weekHits(habit: Habit, iso: string): { hit: number; due: number } {
  let hit = 0;
  let due = 0;
  let d = parseISO(iso);
  for (let i = 0; d && i < 7; i++) {
    const day = formatISO(d);
    if (isDueOn(habit, day)) {
      const ok = isSatisfied(habit, day);
      if (day !== iso || ok !== isVice(habit)) {
        due++;
        if (ok) hit++;
      }
    }
    d = addDays(d, -1);
  }
  return { hit, due };
}
