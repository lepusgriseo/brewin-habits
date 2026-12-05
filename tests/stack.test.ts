import { test } from "node:test";
import assert from "node:assert/strict";
import { amountText, stackDay, linkName, nextStep, orderStacks, parseHM, stackFromFrontmatter, stackProgress, stackSteps, stepAmount, withAdded, withStackTick } from "../src/stack.ts";
import { Habit } from "../src/types.ts";

function mk(p: Partial<Habit>): Habit {
  return {
    path: "Habits/h.md", title: "h", cadence: "FREQ=DAILY", kind: "binary", polarity: "build", target: 1, unit: "", step: 1,
    log: {}, active: true, created: "2026-07-01", modified: "2026-07-01", ...p,
  };
}

const water = mk({ path: "Habits/Drink water.md", title: "Drink water", kind: "count", target: 3000, unit: "ml", step: 500 });
const pills = mk({ path: "Habits/Vitamins.md", title: "Vitamins", kind: "count", target: 2, unit: "g", step: 1 });
const read = mk({ path: "Habits/Reading.md", title: "Reading" });
const gym = mk({ path: "Habits/Gym.md", title: "Gym", cadence: "FREQ=WEEKLY;BYDAY=MO" });
const vice = mk({ path: "Habits/Snacks.md", title: "Snacks", polarity: "avoid", target: 0 });
const paused = mk({ path: "Habits/Stretch.md", title: "Stretch", active: false });

test("linkName: links, paths, aliases and plain names", () => {
  assert.equal(linkName("[[Drink water]]"), "Drink water");
  assert.equal(linkName("[[Habits/Drink water|Water]]"), "Drink water");
  assert.equal(linkName("Habits/Drink water.md"), "Drink water");
  assert.equal(linkName("  Reading "), "Reading");
});

test("stackFromFrontmatter reads order, amounts and the routine's log; defaults to any time", () => {
  const s = stackFromFrontmatter(
    { when: "Morning", habits: ["[[Drink water]]", "[[Vitamins]]", "[[drink water]]"], amounts: { "Drink water": 500, Vitamins: "1.5", Bad: -1 }, log: { "2026-12-05": ["Drink water"], nope: ["x"] } },
    "Habits/Morning.md", "Morning"
  );
  assert.equal(s.when, "morning");
  assert.deepEqual(s.habits, ["Drink water", "Vitamins"]); // a repeat is dropped
  assert.deepEqual(s.amounts, { "Drink water": 500, Vitamins: 1.5 });
  assert.deepEqual(s.log, { "2026-12-05": ["Drink water"] });
  assert.equal(stackFromFrontmatter({}, "p", "t").when, "anytime");
});

test("stackSteps: done from the routine's own log; passed-over habits say why", () => {
  const s = stackFromFrontmatter({ habits: ["Drink water", "Reading", "Gym", "Snacks", "Stretch", "Gone"], log: { "2026-12-05": ["Reading"] } }, "p", "R");
  const steps = stackSteps(s, [water, read, gym, vice, paused], "2026-12-05"); // a Saturday
  assert.deepEqual(steps.map((x) => [x.name, x.done, x.skip]), [
    ["Drink water", false, null],
    ["Reading", true, null],
    ["Gym", false, "not-due"],
    ["Snacks", false, "vice"],
    ["Stretch", false, "paused"],
    ["Gone", false, "missing"],
  ]);
  assert.equal(nextStep(steps)?.name, "Drink water");
  assert.deepEqual(stackProgress(steps), { done: 1, total: 2 });
});

test("water logged outside the routine doesn't tick the routine's step", () => {
  const w = { ...water, log: { "2026-12-05": 1000 } };
  const s = stackFromFrontmatter({ habits: ["Drink water"] }, "p", "R");
  assert.equal(stackSteps(s, [w], "2026-12-05")[0].done, false);
});

test("stepAmount: the routine's amount, else the habit's step; 1 for yes/no", () => {
  const s = stackFromFrontmatter({ habits: ["Drink water", "Vitamins", "Reading"], amounts: { "drink water": 250 } }, "p", "R");
  assert.equal(stepAmount(s, water), 250);
  assert.equal(stepAmount(s, pills), 1);
  assert.equal(stepAmount(s, read), 1);
});

test("orderStacks: the current part of the day first, then any time, then the other", () => {
  const list = [{ title: "Evening", when: "evening" as const }, { title: "Anytime", when: "anytime" as const }, { title: "Morning", when: "morning" as const }];
  assert.deepEqual(orderStacks(list, 7 * 60, 12 * 60).map((x) => x.title), ["Morning", "Anytime", "Evening"]);
  assert.deepEqual(orderStacks(list, 19 * 60, 12 * 60).map((x) => x.title), ["Evening", "Anytime", "Morning"]);
  assert.equal(parseHM("12:00"), 720);
  assert.equal(parseHM("25:00"), null);
});

test("withStackTick ticks and unticks one name for one day, without mutating", () => {
  const log = { "2026-12-04": ["A"] };
  const on = withStackTick(log, "2026-12-05", "B", true);
  assert.deepEqual(on, { "2026-12-04": ["A"], "2026-12-05": ["B"] });
  assert.deepEqual(withStackTick(on, "2026-12-05", "b", false), { "2026-12-04": ["A"] });
  assert.deepEqual(log, { "2026-12-04": ["A"] });
});

test("withAdded keeps decimals, drops a day at zero, and sets yes/no habits", () => {
  const c = mk({ kind: "count", step: 3.4, target: 6.8, log: { "2026-12-05": 3.4 } });
  assert.deepEqual(withAdded(c, "2026-12-05", 3.4), { "2026-12-05": 6.8 });
  assert.deepEqual(withAdded(c, "2026-12-05", -3.4), {});
  assert.deepEqual(withAdded(read, "2026-12-05", 1), { "2026-12-05": 1 });
  assert.deepEqual(withAdded({ ...read, log: { "2026-12-05": 1 } }, "2026-12-05", -1), {});
});

test("stackDay: the routine's day for the API, with the next step and amounts", () => {
  const s = stackFromFrontmatter({ when: "morning", habits: ["[[Drink water]]", "[[Reading]]"], amounts: { "Drink water": 500 }, log: { "2026-12-05": ["Drink water"] } }, "Habits/Morning.md", "Morning");
  const d = stackDay(s, [water, read], "2026-12-05");
  assert.equal(d.icon, "☀️");
  assert.deepEqual([d.done, d.total], [1, 2]);
  assert.equal(d.next?.key, "Reading");
  assert.equal(amountText(d.steps[0]), "500 ml");
  assert.equal(amountText({ kind: "count", amount: 6.8000001, unit: "g" }), "6.8 g");
  assert.equal(amountText(d.steps[1]), "");
});

test("a yes/no habit ticked on its own card counts as done in the routine", () => {
  const r = { ...read, log: { "2026-12-05": 1 } };
  const s = stackFromFrontmatter({ habits: ["Reading", "Drink water"] }, "p", "R");
  const steps = stackSteps(s, [r, { ...water, log: { "2026-12-05": 500 } }], "2026-12-05");
  assert.deepEqual(steps.map((x) => x.done), [true, false]);
});
