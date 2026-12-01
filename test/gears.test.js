import { test } from "node:test";
import assert from "node:assert/strict";
import { clampGear, describeGear, describeRamp, rampSequence, spokenGear, toGears } from "../public/gears.js";

test("clampGear keeps gears between 1 and 24", () => {
  assert.equal(clampGear(0), 1);
  assert.equal(clampGear(30), 24);
  assert.equal(clampGear(12.4), 12);
});

test("toGears adds offsets to the flat road gear", () => {
  assert.deepEqual(toGears([5, 8], 10), [15, 18]);
  assert.deepEqual(toGears([-6, -2], 5), [1, 3]);
  assert.deepEqual(toGears([6, 14], 12), [18, 24]);
});

test("describeGear shows offsets and real gears", () => {
  assert.equal(describeGear([0, 0], 10), "flat road · gear 10");
  assert.equal(describeGear([5, 8], 10), "flat +5 to +8 · gears 15–18");
  assert.equal(describeGear([-3, -1], 10), "flat −3 to −1 · gears 7–9");
});

test("spokenGear reads like an instructor", () => {
  assert.equal(spokenGear([0, 0], 10), "flat road, gear 10");
  assert.equal(spokenGear([6, 6], 10), "flat road plus 6, gear 16");
  assert.equal(spokenGear([-3, -1], 10), "flat road minus 3, gear 7 to 9");
});

test("rampSequence bumps one at a time, drops three and climbs back", () => {
  const ramp = { startOffset: 6, step: 1, everySec: [5, 10], peakOffset: 14, dropBy: 3 };
  assert.deepEqual(rampSequence(ramp, 10), [16, 17, 18, 19, 20, 21, 22, 23, 24, 21, 22, 23, 24]);
  assert.deepEqual(rampSequence(ramp, 12), [18, 19, 20, 21, 22, 23, 24, 21, 22, 23, 24]);
});

test("rampSequence handles bigger steps that overshoot the peak", () => {
  assert.deepEqual(rampSequence({ startOffset: 0, step: 2, everySec: [30, 60], peakOffset: 9 }, 10), [10, 12, 14, 16, 18, 19]);
});

test("describeRamp summarises the climb", () => {
  const stair = { startOffset: 6, step: 1, everySec: [5, 10], peakOffset: 14, dropBy: 3 };
  assert.equal(describeRamp(stair, 10), "16 → 24, drop to 21, back to 24, +1 every 5–10 s");
  assert.equal(describeRamp({ startOffset: 5, step: 1, everySec: [60, 60], peakOffset: 13 }, 10), "15 → 23, +1 every 60 s");
});
