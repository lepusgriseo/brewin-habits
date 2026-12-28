import { test } from "node:test";
import assert from "node:assert/strict";
import { currentStreak, dayDetail, habitCommandName, habitFromFrontmatter, habitReminders, heatmapCells, isDueOn, todayGroups, trackLine, trackStats } from "../src/habit";
import { dueUnmetToday, habitBacklogDays, habitsBehind } from "../src/backlog";
import { dayHabitReview, rangeHabitReview, trackedScores } from "../src/analytics";
import { isPerfectDay, settleHabitAction, vicesSlippedOn } from "../src/rewards";
import { stackSteps } from "../src/stack";

// Invented things to track; 2026-03-01 is a Sunday.
const make = (log: Record<string, number>, extra: Record<string, unknown> = {}) =>
  habitFromFrontmatter({ cadence: "FREQ=DAILY", kind: "count", target: 1, polarity: "track", created: "2026-03-01", log, ...extra }, "Habits/Headache.md", "Headache");
const walk = (log: Record<string, number>) => habitFromFrontmatter({ cadence: "FREQ=DAILY", kind: "binary", created: "2026-03-01", log }, "Habits/Walk.md", "Walk");
const TODAY = "2026-03-20";

test("track: read from `polarity: track`; anything unknown is still a habit", () => {
  assert.equal(make({}).polarity, "track");
  assert.equal(make({}, { polarity: " Track " }).polarity, "track");
  assert.equal(make({}, { polarity: "other" }).polarity, "build");
});

test("track: never due, so never missed, behind, reminded or on a streak", () => {
  const h = make({ "2026-03-18": 1, "2026-03-19": 1 }, { remind_at: "20:00" });
  assert.equal(isDueOn(h, TODAY), false);
  assert.equal(currentStreak(h, TODAY), 0);
  assert.equal(habitsBehind([h], TODAY, 7), 0);
  assert.equal(habitBacklogDays([h], TODAY, 7), 0);
  assert.equal(dueUnmetToday([h], TODAY), 0);
  assert.deepEqual(habitReminders([h], TODAY), []);
  assert.deepEqual(todayGroups([h], TODAY, true), { due: [], rest: [], done: [] });
});

test("track: no points, no slip, and it neither makes nor breaks a perfect day", () => {
  const before = make({});
  const after = make({ [TODAY]: 1 });
  const done = walk({ [TODAY]: 1 });
  const state = { points: 50, rewards: [], perfectDays: [], redemptions: [] };
  assert.deepEqual(settleHabitAction(state, before, after, [after, done], TODAY, 10, 25), state);
  assert.equal(vicesSlippedOn([after], TODAY), 0);
  assert.equal(isPerfectDay([before, done], TODAY), true);
  assert.equal(isPerfectDay([after], TODAY), false);
});

test("track: left out of the day note and the reviews, notes included", () => {
  const h = make({ [TODAY]: 1 }, { notes: { [TODAY]: "after the storm" } });
  assert.deepEqual(dayHabitReview([h], TODAY, TODAY), []);
  const r = rangeHabitReview([h, walk({ [TODAY]: 1 })], "2026-03-16", "2026-03-22", TODAY);
  assert.deepEqual(r.rows.map((x) => x.title), ["Walk"]);
  assert.deepEqual(r.notes, []);
});

test("track: when it last happened and how often", () => {
  const h = make({ "2026-02-26": 1, "2026-03-04": 2, "2026-03-14": 1, "2026-03-25": 1, "2026-03-16": 0 });
  assert.deepEqual(trackStats(h, TODAY), { last: "2026-03-14", daysAgo: 6, thisMonth: 2, averageGap: 8 });
  assert.equal(trackLine(h, TODAY), "Last: 6 days ago, Sat 14 Mar · 2 days this month · every 8 days on average");
  assert.equal(trackLine(make({}), TODAY), "Nothing logged yet");
  assert.equal(trackLine(make({ [TODAY]: 1 }), TODAY), "Last: today · 1 day this month");
  assert.equal(trackLine(make({ "2025-12-31": 1 }), "2026-01-01"), "Last: yesterday, Wed 31 Dec 2025 · 0 days this month");
});

test("track: heatmap, day details, command and routines say it was logged, not done", () => {
  const h = make({ "2026-03-18": 1 });
  const cells = heatmapCells(h, TODAY, 1, 1)[0];
  const on = cells.find((c) => c.date === "2026-03-18")!;
  const off = cells.find((c) => c.date === "2026-03-17")!;
  assert.equal(on.satisfied, true);
  assert.equal(off.satisfied, false);
  assert.equal(dayDetail(h, on, TODAY), "Wed 18 Mar · 1 logged");
  assert.equal(dayDetail(h, off, TODAY), "Tue 17 Mar · nothing logged");
  assert.equal(habitCommandName(h), "Log: Headache");
  assert.deepEqual(trackedScores(h, "2026-03-17", "2026-03-18", TODAY).map((s) => s.ratio), [null, 1]);
  const stack = { path: "S.md", title: "S", when: "morning" as const, habits: ["Headache"], amounts: {}, log: {}, active: true };
  assert.equal(stackSteps(stack, [h], TODAY)[0].skip, "tracked");
});
