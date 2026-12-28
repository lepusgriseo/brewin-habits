// Pure data model — no Obsidian imports, so this stays unit-testable.

export type HabitKind = "binary" | "count";

/**
 * `build` — something to do (target is a minimum to reach).
 * `avoid` — a vice: the target is an allowed MAXIMUM, and a clean day is one at or under it.
 * `track` — neither: just a record of when it happened. Never due, so never missed, behind, on a
 *   streak or part of a perfect day, and it earns and costs nothing.
 */
export type HabitPolarity = "build" | "avoid" | "track";

/**
 * How strict the streak is (`mode:`).
 * `robot` — every due day without fail: any miss ends the streak. The default, and how it always was.
 * `human` — one slip in any 7 days is forgiven: the streak pauses on it rather than ending. Two
 * misses in a row, or a second miss within the week, end it — so every-other-day can't keep it alive.
 */
export type HabitMode = "robot" | "human";

export interface Habit {
  path: string;
  title: string;
  /** iCal RRULE describing when the habit is "due" (e.g. FREQ=DAILY, FREQ=WEEKLY;BYDAY=MO,WE,FR). */
  cadence: string;
  kind: HabitKind;
  polarity: HabitPolarity;
  /** For `build`: the minimum to hit. For `avoid`: the most you'll allow (0 = abstain). */
  target: number;
  unit: string;
  /** Increment applied per tap for count habits. */
  step: number;
  /** date (ISO) → value logged that day. Binary satisfied = 1. */
  log: Record<string, number>;
  active: boolean;
  created: string | null;
  modified: string | null;
  /** date (ISO) → a short note on that day: how it went, or why it slipped (`notes:`). */
  notes?: Record<string, string>;
  /** The goal it serves, as a link path (`goal: "[[…]]"`, as projects join a goal). */
  goal?: string | null;
  /** The Self pillar it serves (`pillar:`), free text: "Body", "Mindset"… */
  pillar?: string | null;
  /** Robot (no slips) or Human (one slip a week forgiven). Absent = robot. */
  mode?: HabitMode;
  /** "HH:MM" to be reminded on a due day it isn't done yet (`remind_at:`); null for none. */
  remindAt?: string | null;
}

// ── Habit rewards ────────────────────────────────────────────────────────────

export interface Reward {
  name: string;
  /** Points required to attempt cashing this in. */
  cost: number;
}

export interface Redemption {
  date: string; // ISO
  reward: string;
  cost: number;
  won: boolean;
}

export interface RewardsState {
  points: number;
  rewards: Reward[];
  /** Dates the perfect-day bonus already fired — lets it be clawed back if the day stops
   *  being perfect (a habit gets unmarked), and stops it firing twice for the same date. */
  perfectDays: string[];
  /** Most-recent-first, capped. */
  redemptions: Redemption[];
}
