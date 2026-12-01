import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gearDiff, gearFromCue, gearSteps, nextGearChange, rideType, stepAt, targetGearText } from "../public/targets.js";
import { rideFromFile } from "../public/ride.js";

const saturday = rideFromFile(JSON.parse(readFileSync(new URL("../public/rides/2026-11-28-saturday-mixed.json", import.meta.url))), 10);

test("gearFromCue reads the ways a coach calls gears", () => {
  assert.equal(gearFromCue("Flat road plus six. Bump one every time I call it.", 10, 10), 16);
  assert.equal(gearFromCue("Bump.", 16, 10), 17);
  assert.equal(gearFromCue("Bump one more and come out of the saddle.", 16, 10), 17);
  assert.equal(gearFromCue("Add two gears.", 12, 10), 14);
  assert.equal(gearFromCue("Drop three. Breathe.", 24, 10), 21);
  assert.equal(gearFromCue("Find your flat road now.", 8, 10), 10);
  assert.equal(gearFromCue("Flat road minus four, ride with the beat.", 10, 10), 6);
  assert.equal(gearFromCue("That's flat road plus six, that's gear 16.", 10, 10), 16);
});

test("gearFromCue ignores heads-ups and cues without a gear", () => {
  assert.equal(gearFromCue("Sprints next. Drop to flat road plus three.", 24, 10), null);
  assert.equal(gearFromCue("Sit, keep the gear on.", 15, 10), null);
  assert.equal(gearFromCue("Hold it. Every stroke counts.", 24, 10), null);
  assert.equal(gearFromCue("Your address is on file.", 10, 10), null);
});

test("gearSteps turns the staircase into one step per bump", () => {
  const stairs = saturday.tracks[7];
  const steps = gearSteps(stairs, 10);
  assert.deepEqual(
    steps.map((s) => s.gear),
    [16, 17, 18, 19, 20, 21, 22, 23, 24, 21, 22, 23, 24],
  );
  assert.equal(steps[0].atSec, 0);
  assert.equal(steps[0].called, true);
  assert.equal(steps[1].atSec, 30);
});

test("gearSteps keeps targets inside the song's gear range", () => {
  const track = { gear: [12, 14], cues: [{ atSec: 2, text: "Flat road plus eight." }, { atSec: 40, text: "Drop six." }] };
  assert.deepEqual(gearSteps(track, 10), [{ atSec: 0, gear: 14, called: true }, { atSec: 40, gear: 12 }]);
});

test("stepAt, nextGearChange and targetGearText follow the song clock", () => {
  const steps = [{ atSec: 0, gear: 16 }, { atSec: 30, gear: 17 }, { atSec: 45, gear: 18 }];
  assert.equal(stepAt(steps, 29), 0);
  assert.equal(stepAt(steps, 30), 1);
  assert.deepEqual(nextGearChange(steps, 38), { index: 2, inSec: 7, from: 17, to: 18 });
  assert.equal(nextGearChange(steps, 50), null);
  assert.equal(targetGearText({ gear: [16, 24] }, steps, 31), "17");
  assert.equal(targetGearText({ gear: [10, 11] }, [{ atSec: 0, gear: 10 }], 31), "10–11");
});

test("gearDiff compares to the step, or to the range when a song has no steps", () => {
  const steps = [{ atSec: 0, gear: 16 }, { atSec: 30, gear: 17 }];
  assert.equal(gearDiff(16, { gear: [16, 24] }, steps, 35), -1);
  assert.equal(gearDiff(17, { gear: [16, 24] }, steps, 35), 0);
  const flat = [{ atSec: 0, gear: 10 }];
  assert.equal(gearDiff(11, { gear: [10, 11] }, flat, 5), 0);
  assert.equal(gearDiff(13, { gear: [10, 11] }, flat, 5), 2);
  assert.equal(gearDiff(null, { gear: [10, 11] }, flat, 5), null);
  const called = [{ atSec: 0, gear: 13, called: true }];
  assert.equal(gearDiff(12, { gear: [12, 14] }, called, 5), -1);
  assert.equal(targetGearText({ gear: [12, 14] }, called, 5), "13");
});

test("rideType maps phases to the five ride colors", () => {
  assert.deepEqual(saturday.tracks.map(rideType), [
    "easy", "flat", "flat", "climb", "easy", "flat", "flat", "climb", "sprint", "easy", "intervals", "climb", "sprint", "easy",
  ]);
});
