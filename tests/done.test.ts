import { test } from "node:test";
import assert from "node:assert/strict";
import { todayGroups } from "../src/habit.ts";
import { Habit } from "../src/types.ts";

function mk(title: string, p: Partial<Habit>): Habit {
  return {
    path: `Habits/${title}.md`,
    title,
    cadence: "FREQ=DAILY",
    kind: "binary",
    polarity: "build",
    target: 1,
    unit: "",
    step: 1,
    log: {},
    active: true,
    created: "2026-07-01",
    modified: "2026-07-01",
    ...p,
  };
}

const DAY = "2026-07-27"; // a Monday
const titles = (hs: Habit[]) => hs.map((h) => h.title);

test("a ticked habit moves to done; an unticked one stays due", () => {
  const read = mk("Read", { log: { [DAY]: 1 } });
  const walk = mk("Walk", {});
  const g = todayGroups([read, walk], DAY, true);
  assert.deepEqual(titles(g.due), ["Walk"]);
  assert.deepEqual(titles(g.done), ["Read"]);
  assert.deepEqual(g.rest, []);
});

test("a count moves only at its target, and stays done past it", () => {
  const under = mk("Water", { kind: "count", target: 3000, step: 500, log: { [DAY]: 2500 } });
  const at = mk("Pages", { kind: "count", target: 20, log: { [DAY]: 20 } });
  const over = mk("Steps", { kind: "count", target: 8000, log: { [DAY]: 12000 } });
  const g = todayGroups([under, at, over], DAY, true);
  assert.deepEqual(titles(g.due), ["Water"]);
  assert.deepEqual(titles(g.done), ["Pages", "Steps"]);
});

test("taking a count back under its target moves it back up", () => {
  const water = mk("Water", { kind: "count", target: 3000, log: { [DAY]: 3000 } });
  assert.deepEqual(titles(todayGroups([water], DAY, true).done), ["Water"]);
  water.log[DAY] = 2500;
  const g = todayGroups([water], DAY, true);
  assert.deepEqual(titles(g.due), ["Water"]);
  assert.deepEqual(g.done, []);
});

test("done yesterday is not done today", () => {
  const read = mk("Read", { log: { "2026-07-26": 1 } });
  assert.deepEqual(titles(todayGroups([read], DAY, true).due), ["Read"]);
});

test("a habit not due today but done anyway goes to done", () => {
  const tue = mk("Gym", { cadence: "FREQ=WEEKLY;BYDAY=TU", created: "2026-07-06", log: { [DAY]: 1 } });
  const tue2 = mk("Swim", { cadence: "FREQ=WEEKLY;BYDAY=TU", created: "2026-07-06" });
  const g = todayGroups([tue, tue2], DAY, true);
  assert.deepEqual(titles(g.done), ["Gym"]);
  assert.deepEqual(titles(g.rest), ["Swim"]);
});

test("vices are left out", () => {
  const vice = mk("Sugar", { polarity: "avoid", target: 0 });
  const g = todayGroups([vice], DAY, true);
  assert.deepEqual([...g.due, ...g.rest, ...g.done], []);
});

test("switched off, done habits stay where they were", () => {
  const read = mk("Read", { log: { [DAY]: 1 } });
  const gym = mk("Gym", { cadence: "FREQ=WEEKLY;BYDAY=TU", created: "2026-07-06", log: { [DAY]: 1 } });
  const g = todayGroups([read, gym], DAY, false);
  assert.deepEqual(titles(g.due), ["Read"]);
  assert.deepEqual(titles(g.rest), ["Gym"]);
  assert.deepEqual(g.done, []);
});

test("order within each group is kept", () => {
  const hs = ["A", "B", "C", "D"].map((t, i) => mk(t, { log: i % 2 ? { [DAY]: 1 } : {} }));
  const g = todayGroups(hs, DAY, true);
  assert.deepEqual(titles(g.due), ["A", "C"]);
  assert.deepEqual(titles(g.done), ["B", "D"]);
});
