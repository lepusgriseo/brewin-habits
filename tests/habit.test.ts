import { test } from "node:test";
import assert from "node:assert/strict";
import {
  habitFromFrontmatter,
  isDueOn,
  isSatisfied,
  isBreach,
  isVice,
  currentStreak,
  withMarked,
  withValue,
  heatmapCells,
  ratioOn,
} from "../src/habit.ts";
import { Habit } from "../src/types.ts";

function mk(p: Partial<Habit>): Habit {
  return {
    path: "Habits/h.md",
    title: "h",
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

test("parse binary vs count from frontmatter", () => {
  const b = habitFromFrontmatter({ kind: "binary", cadence: "FREQ=DAILY", log: { "2026-07-24": 1 } }, "Habits/Meditate.md", "Meditate");
  assert.equal(b.kind, "binary");
  assert.equal(b.target, 1);
  assert.equal(b.log["2026-07-24"], 1);

  const c = habitFromFrontmatter({ kind: "count", target: 3000, unit: "ml", step: 500, log: { "2026-07-24": 2500 } }, "Habits/Water.md", "Water");
  assert.equal(c.kind, "count");
  assert.equal(c.target, 3000);
  assert.equal(c.step, 500);
  assert.equal(c.log["2026-07-24"], 2500);
});

test("isDueOn: daily is always due; weekly respects BYDAY", () => {
  const daily = mk({ cadence: "FREQ=DAILY" });
  assert.equal(isDueOn(daily, "2026-07-24"), true);
  assert.equal(isDueOn(daily, "2026-07-25"), true);

  const mon = mk({ cadence: "FREQ=WEEKLY;BYDAY=MO", created: "2026-07-06" });
  assert.equal(isDueOn(mon, "2026-07-27"), true); // Monday
  assert.equal(isDueOn(mon, "2026-07-28"), false); // Tuesday
});

test("count satisfaction + ratio", () => {
  const w = mk({ kind: "count", target: 3000, step: 500, log: { "2026-07-24": 2500, "2026-07-23": 3000 } });
  assert.equal(isSatisfied(w, "2026-07-24"), false);
  assert.equal(isSatisfied(w, "2026-07-23"), true);
  assert.equal(ratioOn(w, "2026-07-24"), 2500 / 3000);
});

test("daily streak: consecutive days, today pending does not break", () => {
  const h = mk({ cadence: "FREQ=DAILY", log: { "2026-07-22": 1, "2026-07-23": 1, "2026-07-24": 1 } });
  assert.equal(currentStreak(h, "2026-07-24"), 3);

  const pending = mk({ cadence: "FREQ=DAILY", log: { "2026-07-22": 1, "2026-07-23": 1 } });
  assert.equal(currentStreak(pending, "2026-07-24"), 2); // today not done yet, streak intact

  const gap = mk({ cadence: "FREQ=DAILY", log: { "2026-07-24": 1, "2026-07-22": 1 } }); // 23 missing
  assert.equal(currentStreak(gap, "2026-07-24"), 1); // breaks at 23
});

test("weekly streak counts only due-days", () => {
  const mon = mk({ cadence: "FREQ=WEEKLY;BYDAY=MO", created: "2026-07-06", log: { "2026-07-13": 1, "2026-07-20": 1, "2026-07-27": 1 } });
  assert.equal(currentStreak(mon, "2026-07-27"), 3);
});

test("withMarked: binary toggles, count increments/decrements", () => {
  const b = mk({ kind: "binary" });
  const on = withMarked(b, "2026-07-24", "toggle");
  assert.equal(on["2026-07-24"], 1);
  const off = withMarked({ ...b, log: on }, "2026-07-24", "toggle");
  assert.equal(off["2026-07-24"], undefined);

  const c = mk({ kind: "count", target: 3000, step: 500, log: {} });
  let log = withMarked(c, "2026-07-24", "inc");
  assert.equal(log["2026-07-24"], 500);
  log = withMarked({ ...c, log }, "2026-07-24", "inc");
  assert.equal(log["2026-07-24"], 1000);
  log = withMarked({ ...c, log }, "2026-07-24", "dec");
  assert.equal(log["2026-07-24"], 500);
  log = withMarked({ ...c, log }, "2026-07-24", "dec");
  assert.equal(log["2026-07-24"], undefined); // dropped to 0
});

test("withValue: sets an absolute value for a back-filled day", () => {
  const b = mk({ kind: "binary" });
  assert.equal(withValue(b, "2026-07-20", 1)["2026-07-20"], 1);
  assert.equal(withValue(b, "2026-07-20", 5)["2026-07-20"], 1); // binary clamps to 1
  assert.equal(withValue({ ...b, log: { "2026-07-20": 1 } }, "2026-07-20", 0)["2026-07-20"], undefined);

  const c = mk({ kind: "count", target: 3000, step: 500, log: { "2026-07-20": 500 } });
  assert.equal(withValue(c, "2026-07-20", 2200)["2026-07-20"], 2200); // absolute, not additive
  assert.equal(withValue(c, "2026-07-20", 0)["2026-07-20"], undefined);
  assert.equal(withValue(c, "2026-07-20", -3)["2026-07-20"], undefined); // never negative
  assert.equal(withValue(c, "2026-07-20", 12.9)["2026-07-20"], 12.9); // decimals kept (1.5 km, 6.8 g)

  // does not mutate the input log
  const original = { "2026-07-20": 500 };
  withValue({ ...c, log: original }, "2026-07-20", 999);
  assert.equal(original["2026-07-20"], 500);
});

// ── Vices (polarity: "avoid") ────────────────────────────────────────────────

test("a vice is satisfied by NOT doing it — an untouched day is already a win", () => {
  const smoke = mk({ polarity: "avoid", kind: "binary", target: 0, log: { "2026-07-23": 1 } });
  assert.equal(isSatisfied(smoke, "2026-07-22"), true); // nothing logged → clean
  assert.equal(isSatisfied(smoke, "2026-07-23"), false); // slipped
  assert.equal(isBreach(smoke, "2026-07-23"), true);
  assert.equal(isBreach(smoke, "2026-07-22"), false);
});

test("a vice with an allowance breaches only ABOVE the limit", () => {
  // "at most 2 a day"
  const v = mk({ polarity: "avoid", kind: "count", target: 2, step: 1, log: { "2026-07-22": 2, "2026-07-23": 3 } });
  assert.equal(isSatisfied(v, "2026-07-22"), true); // exactly at the limit is fine
  assert.equal(isBreach(v, "2026-07-22"), false);
  assert.equal(isSatisfied(v, "2026-07-23"), false); // over
  assert.equal(isBreach(v, "2026-07-23"), true);
});

test("a vice's streak counts consecutive CLEAN days and a slip breaks it", () => {
  // Created 1 Jul, never logged → every day since counts as clean (1st–24th = 24 days).
  const clean = mk({ polarity: "avoid", kind: "binary", target: 0, log: {}, created: "2026-07-01" });
  assert.equal(currentStreak(clean, "2026-07-24"), 24);

  const slipped = mk({ polarity: "avoid", kind: "binary", target: 0, log: { "2026-07-22": 1 } });
  assert.equal(currentStreak(slipped, "2026-07-24"), 2); // the 23rd and 24th only
});

test("a normal habit is unaffected by the vice logic", () => {
  const h = mk({ polarity: "build", kind: "count", target: 3000, log: { "2026-07-24": 3000 } });
  assert.equal(isSatisfied(h, "2026-07-24"), true);
  assert.equal(isBreach(h, "2026-07-24"), false); // exceeding a build target is never a breach
  assert.equal(isVice(h), false);
});

test("heatmap marks a vice breach distinctly from progress", () => {
  const v = mk({ polarity: "avoid", kind: "binary", target: 0, log: { "2026-07-24": 1 } });
  const cell = heatmapCells(v, "2026-07-24", 1, 1).flat().find((c) => c.date === "2026-07-24")!;
  assert.equal(cell.breach, true);
  assert.equal(cell.satisfied, false);
});

test("heatmapCells returns weeks×7 grid ending at current week", () => {
  const h = mk({ cadence: "FREQ=DAILY", log: { "2026-07-24": 1 } });
  const grid = heatmapCells(h, "2026-07-24", 12, 1); // Monday start
  assert.equal(grid.length, 12);
  grid.forEach((col) => assert.equal(col.length, 7));
  // the cell for today should be satisfied
  const flat = grid.flat();
  const today = flat.find((c) => c.date === "2026-07-24");
  assert.ok(today && today.satisfied);
});

test("parseAmount: whole, decimal point or comma; junk is null; never negative", async () => {
  const { parseAmount } = await import("../src/habit");
  assert.equal(parseAmount("23"), 23);
  assert.equal(parseAmount("1,5"), 1.5);
  assert.equal(parseAmount(" 6.8 "), 6.8);
  assert.equal(parseAmount("abc"), null);
  assert.equal(parseAmount(""), null);
  assert.equal(parseAmount("-3"), 0);
});

test("count habits keep decimals without float dust", async () => {
  const { withMarked, withValue } = await import("../src/habit");
  const h = { kind: "count", step: 0.1, log: { "2026-12-05": 0.2 } } as never;
  assert.equal(withMarked(h, "2026-12-05", "inc")["2026-12-05"], 0.3);
  assert.equal(withValue(h, "2026-12-05", 1.25)["2026-12-05"], 1.25);
});

test("habit commands: a stable id from the file name, and a name that says what one tap does", async () => {
  const { habitCommandId, habitCommandName } = await import("../src/habit");
  assert.equal(habitCommandId({ path: "Habits/Drink water.md" }), "check-drink-water");
  const base = { title: "Drink water", kind: "count", polarity: "build", step: 500, unit: "ml" } as const;
  assert.equal(habitCommandName(base), "Add 500 ml: Drink water");
  assert.equal(habitCommandName({ ...base, title: "Reading", kind: "binary" }), "Done: Reading");
  assert.equal(habitCommandName({ ...base, title: "Cigars", kind: "binary", polarity: "avoid" }), "Log a slip: Cigars");
  assert.equal(habitCommandName({ ...base, title: "Vape", polarity: "avoid", step: 1, unit: "" }), "Log 1: Vape");
});

test("milestones: the highest reached, and crossing only on the way up", async () => {
  const { milestoneOf, crossedMilestone, milestoneText } = await import("../src/habit");
  assert.equal(milestoneOf(6), null);
  assert.equal(milestoneOf(7), 7);
  assert.equal(milestoneOf(99), 30);
  assert.equal(crossedMilestone(6, 7), 7);
  assert.equal(crossedMilestone(7, 8), null);
  assert.equal(crossedMilestone(30, 29), null);
  assert.equal(crossedMilestone(29, 100), 100);
  assert.equal(milestoneText("Reading", 30), "🏅 Reading: 30 in a row — a month.");
});

test("heatMonthLabels / dayDetail: month names where months start; a day said in words", async () => {
  const { heatMonthLabels, dayDetail, heatmapCells } = await import("../src/habit");
  const h = { path: "h.md", title: "Creatine", cadence: "FREQ=DAILY", kind: "count", polarity: "build", target: 6.8, unit: "g", step: 3.4, log: { "2026-12-04": 6.8, "2026-12-03": 3.4 }, active: true, created: "2026-01-01", modified: null } as never;
  const cols = heatmapCells(h, "2026-12-05", 8, 1);
  const labels = heatMonthLabels(cols);
  assert.equal(labels.filter(Boolean).join(","), "Nov,Dec"); // Oct held back: Nov starts two columns in
  assert.equal(labels.indexOf("Dec"), cols.findIndex((c) => c.some((x) => x.date === "2026-12-01")));
  const cell = (iso: string) => cols.flat().find((c) => c.date === iso)!;
  assert.equal(dayDetail(h, cell("2026-12-04"), "2026-12-05"), "Fri 4 Dec · 6.8 of 6.8 g · done");
  assert.equal(dayDetail(h, cell("2026-12-03"), "2026-12-05"), "Thu 3 Dec · 3.4 of 6.8 g · part done");
  assert.equal(dayDetail(h, cell("2026-12-05"), "2026-12-05"), "Sat 5 Dec (today) · 0 of 6.8 g · not yet");
});

test("reminders: remind_at read (quoted or sexagesimal); only due, undone, active habits remind", async () => {
  const { asHM, habitReminders, remindersBetween, habitFromFrontmatter } = await import("../src/habit");
  assert.equal(asHM("20:00"), "20:00");
  assert.equal(asHM("7:30"), "07:30");
  assert.equal(asHM(1200), "20:00");
  assert.equal(asHM("25:00"), null);
  const make = (title: string, extra: Record<string, unknown>) =>
    habitFromFrontmatter({ cadence: "FREQ=DAILY", kind: "binary", polarity: "build", created: "2026-01-01", remind_at: "20:00", ...extra }, `Habits/${title}.md`, title);
  const habits = [
    make("Journal", {}),
    make("Reading", { log: { "2026-12-05": 1 } }),
    make("Vape", { polarity: "avoid" }),
    make("Run", { active: false }),
    make("Water", { kind: "count", target: 3000, unit: "ml", step: 500, log: { "2026-12-05": 500 }, remind_at: "09:00" }),
    make("Quiet", { remind_at: undefined }),
  ];
  const rems = habitReminders(habits, "2026-12-05");
  assert.deepEqual(rems.map((r) => `${r.at} ${r.title}`), ["09:00 Water", "20:00 Journal"]);
  assert.equal(rems[0].subtitle, "habit · 500 of 3000 ml so far");
  assert.deepEqual(remindersBetween(rems, 19 * 60 + 59, 20 * 60).map((r) => r.title), ["Journal"]);
  assert.deepEqual(remindersBetween(rems, 20 * 60, 20 * 60 + 1), []);
});

test("notes: read, written (blank removes), shown on the day and listed for a range", async () => {
  const { habitFromFrontmatter, withNote, notesInRange, dayDetail, heatmapCells } = await import("../src/habit");
  const h = habitFromFrontmatter({ cadence: "FREQ=DAILY", kind: "binary", polarity: "build", created: "2026-01-01", log: { "2026-12-01": 1 }, notes: { "2026-12-02": "  late shift ", "2026-12-01": "", bad: "x" } }, "Habits/Journal.md", "Journal");
  assert.deepEqual(h.notes, { "2026-12-02": "late shift" });
  assert.deepEqual(withNote(h.notes, "2026-12-01", "good\nday"), { "2026-12-01": "good day", "2026-12-02": "late shift" });
  assert.deepEqual(withNote(h.notes, "2026-12-02", "  "), {});
  const withBoth = { ...h, notes: withNote(h.notes, "2026-12-01", "good day") };
  assert.deepEqual(notesInRange([withBoth], "2026-11-30", "2026-12-06").map((n) => `${n.date} ${n.hit ? "hit" : "miss"} ${n.text}`), ["2026-12-01 hit good day", "2026-12-02 miss late shift"]);
  const cell = heatmapCells(withBoth, "2026-12-05", 2, 1).flat().find((c) => c.date === "2026-12-02")!;
  assert.equal(dayDetail(withBoth, cell, "2026-12-05"), "Wed 2 Dec · missed · “late shift”");
});

test("links: goal and pillar read; a week's hits leave an open today out", async () => {
  const { habitFromFrontmatter, linkPath, weekHits } = await import("../src/habit");
  assert.equal(linkPath('[[Goals/Fit by June|Fit]]'), "Goals/Fit by June");
  assert.equal(linkPath(["[[Read 20 books]]"]), "Read 20 books");
  assert.equal(linkPath(""), null);
  const h = habitFromFrontmatter({ cadence: "FREQ=DAILY", kind: "binary", polarity: "build", created: "2026-01-01", goal: "[[Read 20 books]]", pillar: " Knowledge ", log: { "2026-12-01": 1, "2026-12-03": 1 } }, "Habits/Reading.md", "Reading");
  assert.equal(h.goal, "Read 20 books");
  assert.equal(h.pillar, "Knowledge");
  assert.deepEqual(weekHits(h, "2026-12-05"), { hit: 2, due: 6 });
  assert.deepEqual(weekHits({ ...h, log: { ...h.log, "2026-12-05": 1 } }, "2026-12-05"), { hit: 3, due: 7 });
});

test("weekHits: a vice's slip today counts as a miss; a clean today isn't counted yet", async () => {
  const { habitFromFrontmatter, weekHits } = await import("../src/habit");
  const v = habitFromFrontmatter({ cadence: "FREQ=DAILY", kind: "binary", polarity: "avoid", target: 0, created: "2026-01-01", log: { "2026-12-02": 1 } }, "Habits/Vape.md", "Vape");
  assert.deepEqual(weekHits(v, "2026-12-05"), { hit: 5, due: 6 });
  assert.deepEqual(weekHits({ ...v, log: { ...v.log, "2026-12-05": 1 } }, "2026-12-05"), { hit: 5, due: 7 });
});
