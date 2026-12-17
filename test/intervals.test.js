import { test } from "node:test";
import assert from "node:assert/strict";
import { beepFor, intervalAt, intervalLabels, validIntervals } from "../public/intervals.js";

const tabata = { startSec: 15, workSec: 20, restSec: 10, rounds: 8 };

test("validIntervals accepts whole-second protocols and rejects junk", () => {
  assert.deepEqual(validIntervals(tabata), tabata);
  assert.equal(validIntervals({ ...tabata, workSec: 0 }), null);
  assert.equal(validIntervals({ ...tabata, rounds: 2.5 }), null);
  assert.equal(validIntervals({ startSec: 0, workSec: 20 }), null);
  assert.equal(validIntervals(null), null);
});

test("intervalAt counts down to the first round", () => {
  assert.deepEqual(intervalAt(tabata, 5), { phase: "before", round: 1, rounds: 8, remaining: 10 });
});

test("intervalAt walks through work and rest", () => {
  assert.deepEqual(intervalAt(tabata, 15), { phase: "work", round: 1, rounds: 8, remaining: 20 });
  assert.deepEqual(intervalAt(tabata, 34.5), { phase: "work", round: 1, rounds: 8, remaining: 0.5 });
  assert.deepEqual(intervalAt(tabata, 35), { phase: "rest", round: 1, rounds: 8, remaining: 10 });
  assert.deepEqual(intervalAt(tabata, 45), { phase: "work", round: 2, rounds: 8, remaining: 20 });
  assert.deepEqual(intervalAt(tabata, 15 + 7 * 30 + 5), { phase: "work", round: 8, rounds: 8, remaining: 15 });
});

test("intervalAt ends after the last work period, with no final rest", () => {
  assert.equal(intervalAt(tabata, 15 + 7 * 30 + 20).phase, "done");
  assert.equal(intervalAt(tabata, 400).phase, "done");
});

test("beepFor marks go, rest, the 3-2-1 ticks and the end", () => {
  const at = (s) => intervalAt(tabata, s);
  assert.equal(beepFor(at(34.9), at(35)), "rest");
  assert.equal(beepFor(at(44.9), at(45)), "go");
  assert.equal(beepFor(at(41.8), at(42.1)), "tick");
  assert.equal(beepFor(at(42.1), at(42.4)), null);
  assert.equal(beepFor(at(30), at(31)), null);
  assert.equal(beepFor(at(244.9), at(245)), "end");
  assert.equal(beepFor(at(250), at(251)), null);
  assert.equal(beepFor(null, at(13)), "tick");
});

test("the countdown says Sprint and Recover when the rest is real recovery, Work and Rest in a Tabata", () => {
  assert.deepEqual(intervalLabels({ ...tabata, workSec: 20, restSec: 40 }), { before: "Get ready", work: "Sprint", rest: "Recover", done: "Done" });
  assert.deepEqual(intervalLabels(tabata), { before: "Get ready", work: "Work", rest: "Rest", done: "Done" });
});
