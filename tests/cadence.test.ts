import { test } from "node:test";
import assert from "node:assert/strict";
import { describeCadence } from "../src/rrule";
import { cadenceLine, nextDueOn } from "../src/habit";
import type { Habit } from "../src/types";

test("describeCadence: the rules this vault uses, in plain words", () => {
  assert.equal(describeCadence("FREQ=DAILY"), "Every day");
  assert.equal(describeCadence("FREQ=DAILY;INTERVAL=2"), "Every 2 days");
  assert.equal(describeCadence("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"), "Weekdays");
  assert.equal(describeCadence("FREQ=WEEKLY;BYDAY=FR,MO,WE"), "Mon, Wed, Fri");
  assert.equal(describeCadence("FREQ=WEEKLY;BYDAY=SU,SA"), "Weekends");
  assert.equal(describeCadence("FREQ=WEEKLY;INTERVAL=2;BYDAY=SA"), "Every 2 weeks: Sat");
  assert.equal(describeCadence("FREQ=MONTHLY;BYDAY=-1SU"), "Last Sunday of the month");
  assert.equal(describeCadence("FREQ=MONTHLY;BYDAY=2MO"), "2nd Monday of the month");
  assert.equal(describeCadence("FREQ=MONTHLY;BYMONTHDAY=1,15"), "Monthly on the 1st and 15th");
  assert.equal(describeCadence("nonsense"), "nonsense");
});

const habit = (cadence: string): Habit =>
  ({ path: "h.md", title: "H", cadence, kind: "binary", polarity: "build", target: 1, unit: "", step: 1, log: {}, active: true, created: "2026-01-01", modified: null }) as Habit;

test("cadenceLine: due today says which day; otherwise when it's next", () => {
  const mwf = habit("FREQ=WEEKLY;BYDAY=MO,WE,FR");
  assert.equal(cadenceLine(mwf, "2026-12-04", describeCadence), "Mon, Wed, Fri · due today, Friday");
  assert.equal(cadenceLine(mwf, "2026-12-05", describeCadence), "Mon, Wed, Fri · next Mon 7 Dec");
  assert.equal(cadenceLine(mwf, "2026-12-06", describeCadence), "Mon, Wed, Fri · due tomorrow");
  assert.equal(cadenceLine(habit("FREQ=DAILY"), "2026-12-05", describeCadence), "Every day");
  assert.equal(nextDueOn(mwf, "2026-12-05"), "2026-12-07");
});

test("weeklyRule / ruleDays: picked days round-trip; all or none is every day", async () => {
  const { weeklyRule, ruleDays } = await import("../src/rrule");
  assert.equal(weeklyRule([5, 1, 3]), "FREQ=WEEKLY;BYDAY=MO,WE,FR");
  assert.equal(weeklyRule([0, 6]), "FREQ=WEEKLY;BYDAY=SA,SU");
  assert.equal(weeklyRule([]), "FREQ=DAILY");
  assert.equal(weeklyRule([0, 1, 2, 3, 4, 5, 6]), "FREQ=DAILY");
  assert.deepEqual(ruleDays("FREQ=WEEKLY;BYDAY=MO,WE,FR"), [1, 3, 5]);
  assert.deepEqual(ruleDays("FREQ=DAILY"), [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(ruleDays("FREQ=MONTHLY;BYDAY=-1SU"), null);
});

test("cadenceInSentence: lower-case lead, day names keep capitals", async () => {
  const { cadenceInSentence } = await import("../src/rrule");
  assert.equal(cadenceInSentence("FREQ=DAILY"), "every day");
  assert.equal(cadenceInSentence("FREQ=WEEKLY;BYDAY=MO,WE"), "Mon, Wed");
});
