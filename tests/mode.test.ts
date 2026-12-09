import { test } from "node:test";
import assert from "node:assert/strict";
import { asMode, currentStreak, habitFromFrontmatter, heatmapCells, isForgiven, slipLine, slipState } from "../src/habit";
import { habitsBehind, habitBacklogDays } from "../src/backlog";
import { rangeHabitReview } from "../src/analytics";

// Invented habits; 2026-03-01 is a Sunday.
const daily = (log: string[], mode?: string, extra: Record<string, unknown> = {}) =>
  habitFromFrontmatter(
    { cadence: "FREQ=DAILY", kind: "binary", created: "2026-03-01", log: Object.fromEntries(log.map((d) => [d, 1])), ...(mode ? { mode } : {}), ...extra },
    "Habits/Stretch.md",
    "Stretch"
  );
const days = (from: number, to: number, skip: number[] = []) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i).filter((d) => !skip.includes(d)).map((d) => `2026-03-${String(d).padStart(2, "0")}`);

test("mode: only `human` is Human; anything else is Robot", () => {
  assert.equal(asMode("human"), "human");
  assert.equal(asMode(" Human "), "human");
  assert.equal(asMode("robot"), "robot");
  assert.equal(asMode(undefined), "robot");
  assert.equal(asMode("lenient"), "robot");
  assert.equal(daily([]).mode, "robot");
});

test("robot: one miss ends the streak, as it always has", () => {
  const h = daily(days(1, 10, [6])); // missed the 6th
  assert.equal(currentStreak(h, "2026-03-11"), 4); // 7..10
  assert.equal(isForgiven(h, "2026-03-06", "2026-03-11"), false);
  assert.equal(slipState(h, "2026-03-11"), null);
});

test("human: one miss pauses the streak; the missed day adds nothing", () => {
  const h = daily(days(1, 10, [6]), "human");
  assert.equal(isForgiven(h, "2026-03-06", "2026-03-11"), true);
  assert.equal(currentStreak(h, "2026-03-11"), 9); // 1..5 + 7..10
});

test("human: two misses in a row end it", () => {
  const h = daily(days(1, 10, [6, 7]), "human");
  assert.equal(isForgiven(h, "2026-03-06", "2026-03-11"), true);
  assert.equal(isForgiven(h, "2026-03-07", "2026-03-11"), false);
  assert.equal(currentStreak(h, "2026-03-11"), 3); // 8..10
});

test("human: every other day does not keep a streak alive", () => {
  const h = daily(days(1, 12).filter((_, i) => i % 2 === 0), "human"); // 1, 3, 5 … 11
  // The 2nd is the first miss and is forgiven; the 4th is a second miss within the week and ends it.
  assert.equal(isForgiven(h, "2026-03-02", "2026-03-13"), true);
  assert.equal(isForgiven(h, "2026-03-04", "2026-03-13"), false);
  assert.equal(currentStreak(h, "2026-03-12"), 1); // just the 11th; the 10th's miss broke it
});

test("human: six days a week keeps it going, one slip each week", () => {
  const h = daily(days(1, 21, [7, 14, 21]), "human");
  assert.equal(currentStreak(h, "2026-03-21"), 18); // today (21) still open; 14 and 7 forgiven
  const h2 = daily(days(1, 21, [7, 12]), "human"); // two misses 5 days apart
  assert.equal(isForgiven(h2, "2026-03-12", "2026-03-22"), false);
  assert.equal(currentStreak(h2, "2026-03-22"), 9); // 13..21
});

test("human: a weekly habit's two misses in a row are a week apart and still end it", () => {
  const mondays = ["2026-03-02", "2026-03-09", "2026-03-16", "2026-03-23"];
  const h = habitFromFrontmatter(
    { cadence: "FREQ=WEEKLY;BYDAY=MO", kind: "binary", created: "2026-02-01", mode: "human", log: { "2026-03-02": 1, "2026-03-23": 1 } },
    "Habits/Long run.md",
    "Long run"
  );
  assert.equal(isForgiven(h, mondays[1], "2026-03-24"), true);
  assert.equal(isForgiven(h, mondays[2], "2026-03-24"), false); // the due-day before it was missed
  assert.equal(currentStreak(h, "2026-03-24"), 1);
});

test("human vice: one day over is forgiven, the clean run carries on", () => {
  const h = habitFromFrontmatter(
    { cadence: "FREQ=DAILY", kind: "binary", polarity: "avoid", created: "2026-02-20", mode: "human", log: { "2026-03-05": 1 } },
    "Habits/Vape.md",
    "Vape"
  );
  assert.equal(isForgiven(h, "2026-03-05", "2026-03-10"), true);
  assert.equal(currentStreak(h, "2026-03-10"), currentStreak({ ...h, log: {} }, "2026-03-10") - 1);
});

test("the slip line: spare, used, and the warning", () => {
  assert.deepEqual(slipLine(daily(days(1, 10), "human"), "2026-03-11"), { text: "1 slip spare this week", warn: false });
  assert.deepEqual(slipLine(daily(days(1, 10, [8]), "human"), "2026-03-11"), { text: "Slip used · spare again Sun 15 Mar", warn: false });
  assert.deepEqual(slipLine(daily(days(1, 10, [10]), "human"), "2026-03-11"), { text: "Missed yesterday: don't miss today or the streak ends", warn: true });
  // Done today: no warning, just the used slip.
  assert.equal(slipLine(daily([...days(1, 9), "2026-03-11"], "human"), "2026-03-11")!.warn, false);
  assert.equal(slipLine(daily(days(1, 10)), "2026-03-11"), null);
});

test("heatmap marks forgiven days; the backlog doesn't count them", () => {
  const h = daily(days(1, 10, [8]), "human");
  const cells = heatmapCells(h, "2026-03-11", 2, 1).flat();
  assert.deepEqual(cells.filter((c) => c.forgiven).map((c) => c.date), ["2026-03-08"]);
  assert.equal(habitsBehind([h], "2026-03-11", 7), 0);
  assert.equal(habitBacklogDays([h], "2026-03-11", 7), 0);
  const robot = daily(days(1, 10, [8]));
  assert.equal(habitsBehind([robot], "2026-03-11", 7), 1);
});

test("reviews still show the miss, and say it was forgiven", () => {
  const h = daily(days(1, 10, [8]), "human");
  const row = rangeHabitReview([h], "2026-03-02", "2026-03-08", "2026-03-11").rows[0];
  assert.equal(row.missed, 1);
  assert.equal(row.forgiven, 1);
});
