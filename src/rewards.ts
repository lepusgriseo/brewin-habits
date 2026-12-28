// Pure habit-rewards logic. No Obsidian imports → unit-testable.
//
// Points are earned continuously (per habit completion, plus a bonus for a fully clean/
// complete day) and spent trying to cash in a user-defined reward. Vices don't dock points
// directly — they reduce the CHANCE that a cash-in attempt succeeds, and that cost is real:
// the points are spent on the attempt whether it wins or loses (see resolveCashIn). A refund
// on a loss would make the chance cosmetic, which is exactly what would make vices toothless.
//
// Award/claw-back is TRANSITION-based throughout (compare before vs. after), not state-based —
// that's what makes marking a habit and then unmarking it net to zero rather than an exploit.
// For that to hold exactly, the balance is NOT floored at zero on a claw-back: flooring made
// "undo near zero, then redo" mint up to a completion's worth of points from nothing. Spending
// still can't take it below zero (resolveCashIn refuses), so a negative balance only ever means
// "points were earned, spent, and then the habits that earned them were unmarked".

import { isBreach, isDueOn, isSatisfied, isTracked, isVice } from "./habit";
import { Habit, Redemption, RewardsState } from "./types";

const MAX_REDEMPTIONS = 20;

/** How many DISTINCT vices went over their allowance on `dateISO`. Use within an allowance is not
 *  a slip (two coffees against an allowance of two is a clean day), and one vice hammered
 *  repeatedly still only counts once — the penalty is for "how many different vices", not "how
 *  much of one". For an abstain-completely vice (allowance 0) any use is over. */
export function vicesSlippedOn(habits: Habit[], dateISO: string): number {
  return habits.filter((h) => h.active && isVice(h) && isBreach(h, dateISO)).length;
}

/** Today's cash-in success chance (a percentage, 0–100), floored so it's never zero. */
export function todaysChance(
  vicesSlippedToday: number,
  baseChance: number,
  penaltyPerVice: number,
  minChance: number
): number {
  return Math.max(minChance, baseChance - vicesSlippedToday * penaltyPerVice);
}

/**
 * Every ACTIVE habit actually due today — build or vice — satisfied. A day with nothing due
 * isn't "perfect", it's just empty; there's nothing to reward.
 */
export function isPerfectDay(habits: Habit[], dateISO: string): boolean {
  const due = habits.filter((h) => h.active && isDueOn(h, dateISO));
  if (!due.length) return false;
  return due.every((h) => isSatisfied(h, dateISO));
}

/**
 * Points for ONE habit's transition on `dateISO` — false→true awards, true→false claws back,
 * no change otherwise. "Satisfied" here already folds in due-ness (the caller passes false for
 * a habit that isn't due, regardless of its raw log value) so nothing is rewarded for a day the
 * habit was never asking anything of you.
 */
export function applyCompletionTransition(
  state: RewardsState,
  wasSatisfied: boolean,
  isSatisfiedNow: boolean,
  pointsPerCompletion: number
): RewardsState {
  if (wasSatisfied === isSatisfiedNow) return state;
  const delta = isSatisfiedNow ? pointsPerCompletion : -pointsPerCompletion;
  return { ...state, points: state.points + delta };
}

/**
 * Add/remove the perfect-day bonus so it fires exactly once per date and reverses cleanly if
 * the day stops being perfect (a habit gets unmarked after the bonus already landed).
 */
export function syncPerfectDay(state: RewardsState, dateISO: string, isPerfect: boolean, bonus: number): RewardsState {
  const already = state.perfectDays.includes(dateISO);
  if (isPerfect && !already) {
    return { ...state, points: state.points + bonus, perfectDays: [...state.perfectDays, dateISO].sort() };
  }
  if (!isPerfect && already) {
    return {
      ...state,
      points: state.points - bonus,
      perfectDays: state.perfectDays.filter((d) => d !== dateISO),
    };
  }
  return state;
}

/**
 * Settle the reward state after ONE habit changed on `dateISO`. `before`/`after` are that habit
 * either side of the write; `allHabits` is the full list with `after` already in it, for the
 * perfect-day check.
 *
 * Only BUILD habits earn per-completion points. A vice never docks points directly: a slip costs
 * you through the cash-in chance (vicesSlippedOn) and by breaking the perfect day, and that is the
 * whole of it. Due-ness is folded into "satisfied" — nothing is earned or lost for a day the habit
 * wasn't due.
 */
export function settleHabitAction(
  state: RewardsState,
  before: Habit,
  after: Habit,
  allHabits: Habit[],
  dateISO: string,
  pointsPerCompletion: number,
  perfectDayBonus: number
): RewardsState {
  // Just tracked: logging it, even on a past day, never touches the points or that day's bonus.
  if (isTracked(after)) return state;
  let next = state;
  if (!isVice(after)) {
    const wasSatisfied = isDueOn(before, dateISO) && isSatisfied(before, dateISO);
    const isSatisfiedNow = isDueOn(after, dateISO) && isSatisfied(after, dateISO);
    next = applyCompletionTransition(next, wasSatisfied, isSatisfiedNow, pointsPerCompletion);
  }
  return syncPerfectDay(next, dateISO, isPerfectDay(allHabits, dateISO), perfectDayBonus);
}

/**
 * Vice penalty, then backlog penalty, applied in sequence. Two sequential floor-clamped
 * subtractions compose the same as one combined subtraction once the floor is hit (a second
 * clamp on an already-floored value is a no-op) — so this reuses todaysChance twice rather than
 * inventing a second formula.
 */
export function combinedChance(
  vicesSlippedToday: number,
  backlogItems: number,
  baseChance: number,
  penaltyPerVice: number,
  penaltyPerBacklogItem: number,
  minChance: number
): number {
  const afterVices = todaysChance(vicesSlippedToday, baseChance, penaltyPerVice, minChance);
  return todaysChance(backlogItems, afterVices, penaltyPerBacklogItem, minChance);
}

/**
 * Backlog bad enough that a cash-in is refused outright rather than merely unlikely. Deliberately
 * scoped to backlog only — vices continue to only ever degrade odds down to the existing floor,
 * never block, so today's vice-only behaviour is unchanged when there's no backlog.
 */
export function isBacklogBlocked(backlogItems: number, threshold: number): boolean {
  return threshold > 0 && backlogItems >= threshold;
}

export interface CashInResult {
  ok: boolean;
  /** Only meaningful when ok is true. */
  won?: boolean;
  /** Only meaningful when ok is false — why nothing happened. */
  reason?: string;
  /** Only meaningful when ok is true — the state to persist. */
  state?: RewardsState;
}

/**
 * Attempt to cash in `rewardName`. `rng` is injected (rather than calling Math.random directly)
 * so this stays deterministic and testable; the caller supplies Math.random in real use.
 * Points are spent on the attempt regardless of outcome — see the module note above for why.
 */
export function resolveCashIn(
  state: RewardsState,
  rewardName: string,
  chancePercent: number,
  todayISO: string,
  rng: () => number
): CashInResult {
  const reward = state.rewards.find((r) => r.name === rewardName);
  if (!reward) return { ok: false, reason: "That reward no longer exists." };
  if (state.points < reward.cost) return { ok: false, reason: "Not enough points yet." };

  const won = rng() < chancePercent / 100;
  const redemption: Redemption = { date: todayISO, reward: reward.name, cost: reward.cost, won };
  return {
    ok: true,
    won,
    state: {
      ...state,
      points: state.points - reward.cost,
      redemptions: [redemption, ...state.redemptions].slice(0, MAX_REDEMPTIONS),
    },
  };
}

// ── Said on screen ────────────────────────────────────────────────────────────

export interface EconomySettings {
  pointsPerCompletion: number;
  perfectDayBonus: number;
  rewardBaseChance: number;
  rewardChancePenaltyPerVice: number;
  rewardMinChance: number;
  rewardChancePenaltyPerBacklogItem: number;
  rewardBacklogBlockThreshold: number;
  crossPluginBacklogEnabled: boolean;
}

/** How points work, from the settings in force, one rule per line. */
export function economyRules(s: EconomySettings): string[] {
  const lines = [
    `Each habit done earns ${s.pointsPerCompletion} points; unticking it takes them back.`,
    `A perfect day (every habit due done, no vice over its limit) adds ${s.perfectDayBonus} more.`,
    `Cashing in a reward spends its points whether you win or not. The chance starts at ${s.rewardBaseChance}%.`,
    `Each vice slipped today takes ${s.rewardChancePenaltyPerVice} points off the chance.`,
  ];
  if (s.crossPluginBacklogEnabled) {
    lines.push(
      `Each backlog item (a habit behind, a task overdue, a workout missed) takes ${s.rewardChancePenaltyPerBacklogItem} off.` +
        (s.rewardBacklogBlockThreshold > 0 ? ` At ${s.rewardBacklogBlockThreshold} items, cashing in is locked until you catch up.` : "")
    );
  }
  lines.push(`The chance never goes below ${s.rewardMinChance}%.`);
  return lines;
}

/** Today's chance as a sum: "90% − 1 vice × 15 − 3 backlog × 5 = 60%". */
export function chanceSum(s: EconomySettings, vices: number, backlog: number): string {
  const parts = [`${s.rewardBaseChance}%`];
  if (vices) parts.push(`${vices} vice${vices === 1 ? "" : "s"} × ${s.rewardChancePenaltyPerVice}`);
  const items = s.crossPluginBacklogEnabled ? backlog : 0;
  if (items) parts.push(`${items} backlog × ${s.rewardChancePenaltyPerBacklogItem}`);
  const result = s.crossPluginBacklogEnabled
    ? combinedChance(vices, items, s.rewardBaseChance, s.rewardChancePenaltyPerVice, s.rewardChancePenaltyPerBacklogItem, s.rewardMinChance)
    : todaysChance(vices, s.rewardBaseChance, s.rewardChancePenaltyPerVice, s.rewardMinChance);
  const raw = s.rewardBaseChance - vices * s.rewardChancePenaltyPerVice - items * s.rewardChancePenaltyPerBacklogItem;
  return parts.length === 1 ? `${result}%` : `${parts.join(" − ")} = ${result}%${raw < result ? ` (the floor)` : ""}`;
}

/**
 * Take back a WON cash-in: its points return and the redemption goes. A lost one can't be undone —
 * undoing a loss and drawing again would make the chance meaningless. Matches the newest redemption
 * of that reward on that date that was won; null when there isn't one.
 */
export function refundWin(state: RewardsState, rewardName: string, dateISO: string): RewardsState | null {
  const i = state.redemptions.findIndex((r) => r.reward === rewardName && r.date === dateISO && r.won);
  if (i < 0) return null;
  const r = state.redemptions[i];
  return { ...state, points: state.points + r.cost, redemptions: state.redemptions.filter((_, j) => j !== i) };
}
