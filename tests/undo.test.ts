import { test } from "node:test";
import assert from "node:assert/strict";
import { UndoStack } from "../src/undo";
import { refundWin } from "../src/rewards";
import type { RewardsState } from "../src/types";

test("UndoStack: newest first, capped, and a stale button can't undo a newer change", async () => {
  const done: string[] = [];
  const s = new UndoStack(2);
  const e = (l: string) => ({ label: l, revert: async () => void done.push(l) });
  const a = e("a"), b = e("b"), c = e("c");
  s.push(a); s.push(b); s.push(c);
  assert.equal(s.size, 2);
  assert.equal(await s.undoIfLatest(b), null);
  assert.equal(await s.undo(), "c");
  assert.equal(await s.undoIfLatest(b), "b");
  assert.equal(await s.undo(), null);
  assert.deepEqual(done, ["c", "b"]);
});

test("refundWin: a won cash-in comes back; a lost one doesn't", () => {
  const state: RewardsState = {
    points: 10,
    rewards: [{ name: "Takeaway", cost: 100 }],
    perfectDays: [],
    redemptions: [
      { date: "2026-12-05", reward: "Takeaway", cost: 100, won: false },
      { date: "2026-12-05", reward: "Takeaway", cost: 100, won: true },
    ],
  } as RewardsState;
  const next = refundWin(state, "Takeaway", "2026-12-05")!;
  assert.equal(next.points, 110);
  assert.deepEqual(next.redemptions.map((r) => r.won), [false]);
  assert.equal(refundWin(next, "Takeaway", "2026-12-05"), null);
});
