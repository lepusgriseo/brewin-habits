// Habit stacks ("routines"): a few habits done one after another at a set time of day, worked
// through from one card. Pure — no Obsidian imports — so it stays unit-testable.
//
// A routine is a note in the habits folder tagged `habit-stack`:
//
//   when: morning            # morning | evening | anytime
//   habits:                  # in order; drag them in Obsidian's properties panel to reorder
//     - "[[Drink water]]"
//     - "[[Creatine]]"
//   amounts:                 # what one tick logs for a count habit (else the habit's own step)
//     Drink water: 500
//     Creatine: 6.8
//   log:                     # date → the habits ticked in this routine that day, written by the plugin
//     2026-12-05: [Drink water, Creatine]
//
// A yes/no habit counts as done in the routine however it was ticked. The routine keeps its own log
// for count habits, which are done in parts: 500 ml in the morning
// routine and 500 ml in the evening one are both on the habit's own log, and only the routine's log
// can say which routine each came from.

import type { Habit } from "./types";
import { isDueOn, isTracked, isVice, valueOn } from "./habit";

export const STACK_TAG = "habit-stack";

export type StackWhen = "morning" | "evening" | "anytime";
export const STACK_WHEN: StackWhen[] = ["morning", "evening", "anytime"];
export const WHEN_LABEL: Record<StackWhen, string> = { morning: "Morning", evening: "Evening", anytime: "Any time" };
export const WHEN_ICON: Record<StackWhen, string> = { morning: "☀️", evening: "🌙", anytime: "🔁" };

export interface HabitStack {
  path: string;
  title: string;
  when: StackWhen;
  /** Habit names (note basenames), in the order they're done. */
  habits: string[];
  /** Per habit name: what one tick logs for a count habit. */
  amounts: Record<string, number>;
  /** date → habit names ticked in this routine that day. */
  log: Record<string, string[]>;
  active: boolean;
}

/** The note name a link or a plain value points to: "[[Habits/Drink water|Water]]" → "Drink water". */
export function linkName(v: unknown): string {
  let s = String(v ?? "").trim();
  const m = /^\[\[([^\]]+)\]\]$/.exec(s);
  if (m) s = m[1];
  s = s.split("|")[0].split("#")[0];
  s = s.split("/").pop() ?? s;
  return s.replace(/\.md$/i, "").trim();
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The name a routine uses for a habit: its note's file name. */
export function habitName(h: Pick<Habit, "path">): string {
  return linkName(h.path);
}

/** Whether `name` (from a routine) is this habit: its file name, or its title. */
export function isHabitNamed(h: Pick<Habit, "path" | "title">, name: string): boolean {
  return same(habitName(h), name) || same(h.title, name);
}

export function stackFromFrontmatter(fm: Record<string, unknown>, path: string, basename: string): HabitStack {
  const when = STACK_WHEN.find((w) => w === String(fm.when ?? "").trim().toLowerCase()) ?? "anytime";
  const raw = Array.isArray(fm.habits) ? fm.habits : typeof fm.habits === "string" ? [fm.habits] : [];
  const habits: string[] = [];
  for (const h of raw) {
    const name = linkName(h);
    if (name && !habits.some((x) => same(x, name))) habits.push(name);
  }
  const amounts: Record<string, number> = {};
  if (fm.amounts && typeof fm.amounts === "object" && !Array.isArray(fm.amounts)) {
    for (const [k, v] of Object.entries(fm.amounts as Record<string, unknown>)) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) amounts[linkName(k)] = n;
    }
  }
  const log: Record<string, string[]> = {};
  if (fm.log && typeof fm.log === "object" && !Array.isArray(fm.log)) {
    for (const [date, v] of Object.entries(fm.log as Record<string, unknown>)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      const names = (Array.isArray(v) ? v : [v]).map(linkName).filter(Boolean);
      if (names.length) log[date] = names;
    }
  }
  return { path, title: basename, when, habits, amounts, log, active: fm.active !== false };
}

/** Why a step is passed over today, or null when it's there to do. */
export type StepSkip = "missing" | "paused" | "not-due" | "vice" | "tracked";

export interface StackStep {
  /** The name as the routine writes it, which its log uses. */
  key: string;
  /** The habit's title, for showing. */
  name: string;
  habit: Habit | null;
  /** What a tick logs: the routine's amount or the habit's step for a count habit; 1 for yes/no. */
  amount: number;
  done: boolean;
  skip: StepSkip | null;
}

/** What one tick of `habit` in `stack` logs. */
export function stepAmount(stack: HabitStack, habit: Habit): number {
  if (habit.kind !== "count") return 1;
  const key = Object.keys(stack.amounts).find((k) => isHabitNamed(habit, k));
  return key ? stack.amounts[key] : habit.step > 0 ? habit.step : 1;
}

/** The routine's steps on `iso`: each habit, whether it was ticked here, and whether it's passed over. */
export function stackSteps(stack: HabitStack, habits: readonly Habit[], iso: string): StackStep[] {
  const ticked = stack.log[iso] ?? [];
  return stack.habits.map((name) => {
    const habit = habits.find((h) => isHabitNamed(h, name)) ?? null;
    const skip: StepSkip | null = !habit ? "missing" : !habit.active ? "paused" : isVice(habit) ? "vice" : isTracked(habit) ? "tracked" : !isDueOn(habit, iso) ? "not-due" : null;
    return {
      key: name,
      name: habit?.title ?? name,
      habit,
      amount: habit ? stepAmount(stack, habit) : 1,
      // A yes/no habit is done wherever it was ticked; a count habit only by this routine's tick,
      // since its other amounts may belong to another routine or to the habit's own card.
      done: ticked.some((t) => same(t, name)) || (habit?.kind === "binary" && valueOn(habit, iso) > 0),
      skip,
    };
  });
}

/** The first step still to do, in order. */
export function nextStep(steps: readonly StackStep[]): StackStep | null {
  return steps.find((s) => !s.done && !s.skip) ?? null;
}

/** Done of the steps there are to do today (passed-over ones don't count either way). */
export function stackProgress(steps: readonly StackStep[]): { done: number; total: number } {
  const live = steps.filter((s) => !s.skip);
  return { done: live.filter((s) => s.done).length, total: live.length };
}

/** "HH:MM" → minutes after midnight; null when it isn't a time. */
export function parseHM(hm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hm.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h <= 24 && min < 60 ? h * 60 + min : null;
}

/**
 * Routines in the order to show them now: the current part of the day's first (morning before
 * `switchAt`, evening from it), then any-time ones, then the other part of the day's; by name within.
 */
export function orderStacks<T extends Pick<HabitStack, "when" | "title">>(stacks: readonly T[], nowMin: number, switchAt: number): T[] {
  const now: StackWhen = nowMin < switchAt ? "morning" : "evening";
  const rank = (w: StackWhen) => (w === now ? 0 : w === "anytime" ? 1 : 2);
  return [...stacks].sort((a, b) => rank(a.when) - rank(b.when) || a.title.localeCompare(b.title));
}

/** The routine's log with `name` ticked (on) or unticked (off) on `iso`. Never mutates. */
export function withStackTick(log: Record<string, string[]>, iso: string, name: string, on: boolean): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(log)) out[k] = [...v];
  const day = (out[iso] ?? []).filter((n) => !same(n, name));
  if (on) day.push(name);
  if (day.length) out[iso] = day;
  else delete out[iso];
  return out;
}

/**
 * A habit's log with `delta` added on `iso` — a count habit's amount, or for yes/no habits 1 (on) or
 * -1 (off). Decimals are kept (6.8 g stays 6.8) and float dust rounded away. Never mutates.
 */
export function withAdded(habit: Habit, iso: string, delta: number): Record<string, number> {
  const log = { ...habit.log };
  if (habit.kind !== "count") {
    if (delta > 0) log[iso] = 1;
    else delete log[iso];
    return log;
  }
  const next = Math.round((valueOn(habit, iso) + delta) * 1e6) / 1e6;
  if (next <= 0) delete log[iso];
  else log[iso] = next;
  return log;
}

/** One step as callers outside this plugin see it (the Planner's card, the day note). */
export interface StepView {
  key: string;
  title: string;
  done: boolean;
  skip: StepSkip | null;
  kind: "binary" | "count";
  amount: number;
  unit: string;
}

/** One routine's day, as the API hands it out. */
export interface StackDay {
  path: string;
  title: string;
  when: StackWhen;
  icon: string;
  label: string;
  done: number;
  total: number;
  next: StepView | null;
  steps: StepView[];
}

export function stackDay(stack: HabitStack, habits: readonly Habit[], iso: string): StackDay {
  const steps = stackSteps(stack, habits, iso);
  const view = (s: StackStep): StepView => ({
    key: s.key,
    title: s.name,
    done: s.done,
    skip: s.skip,
    kind: s.habit?.kind ?? "binary",
    amount: s.amount,
    unit: s.habit?.unit ?? "",
  });
  const next = nextStep(steps);
  return {
    path: stack.path,
    title: stack.title,
    when: stack.when,
    icon: WHEN_ICON[stack.when],
    label: WHEN_LABEL[stack.when],
    ...stackProgress(steps),
    next: next ? view(next) : null,
    steps: steps.map(view),
  };
}

/** "500 ml", "6.8 g", "" for a yes/no habit. */
export function amountText(s: Pick<StepView, "kind" | "amount" | "unit">): string {
  return s.kind === "count" ? `${Number(s.amount.toFixed(2))}${s.unit ? " " + s.unit : ""}` : "";
}
