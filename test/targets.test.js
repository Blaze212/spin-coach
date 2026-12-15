import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { POSITION_LABELS, gearDiff, gearFromCue, gearSteps, nextGearChange, rideType, stepAt, targetGearText, targetsAt } from "../public/targets.js";
import { emptyNudgeState, nextNudge } from "../public/nudges.js";
import { fallbackRide, rideFromFile } from "../public/ride.js";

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

test("rideType puts tempo with flat road", () => {
  assert.equal(rideType({ phase: "tempo" }), "flat");
});

const sprintSong = fallbackRide(
  [
    { uri: "a", name: "A", artist: "", durationMs: 180_000 },
    { uri: "s", name: "S", artist: "", durationMs: 240_000 },
    { uri: "b", name: "B", artist: "", durationMs: 180_000 },
  ],
  { style: "intervals", intensity: 2, baseGear: 10 },
).tracks[1];

test("a sprint's work periods use the sprint targets, its recoveries the recovery targets", () => {
  const steps = gearSteps(sprintSong, 10);
  const { startSec, workSec } = sprintSong.intervals;
  const work = targetsAt(sprintSong, steps, startSec + 5, 10);
  assert.deepEqual(work.cadence, sprintSong.cadence);
  assert.equal(targetGearText(work, work.steps, startSec + 5), "12");
  const rest = targetsAt(sprintSong, steps, startSec + workSec + 5, 10);
  assert.deepEqual(rest.cadence, [75, 85]);
  assert.deepEqual(rest.gear, [7, 9]);
  assert.equal(targetGearText(rest, rest.steps, startSec + workSec + 5), "7–9");
  assert.equal(gearDiff(13, rest, rest.steps, startSec + workSec + 5), 4);
  assert.equal(gearDiff(8, rest, rest.steps, startSec + workSec + 5), 0);
});

test("before the first sprint and after the last, the targets are recovery", () => {
  const steps = gearSteps(sprintSong, 10);
  assert.deepEqual(targetsAt(sprintSong, steps, 5, 10).gear, [7, 9]);
  assert.deepEqual(targetsAt(sprintSong, steps, 235, 10).cadence, [75, 85]);
});

test("a Tabata's ten second rests ease the cadence but keep the gear", () => {
  const tabata = saturday.tracks[10];
  const steps = gearSteps(tabata, 10);
  const work = targetsAt(tabata, steps, 20, 10);
  assert.deepEqual(work.cadence, [95, 120]);
  assert.equal(targetGearText(work, work.steps, 20), "13");
  const rest = targetsAt(tabata, steps, 37, 10);
  assert.deepEqual(rest.cadence, [75, 85]);
  assert.equal(targetGearText(rest, rest.steps, 37), "13");
  assert.equal(gearDiff(13, rest, rest.steps, 37), 0);
});

test("a song without intervals keeps its targets for the whole song", () => {
  const old = saturday.tracks[8];
  const steps = gearSteps(old, 10);
  [0, 60, 170].forEach((sec) => {
    const t = targetsAt(old, steps, sec, 10);
    assert.deepEqual([t.cadence, t.gear, t.steps, t.period], [old.cadence, old.gear, steps, null]);
  });
});

test("targetsAt names the period and how long is left in it", () => {
  const steps = gearSteps(sprintSong, 10);
  const { startSec, workSec } = sprintSong.intervals;
  assert.deepEqual(targetsAt(sprintSong, steps, startSec + 5, 10).period, { key: "work:1", leftMs: (workSec - 5) * 1000 });
  assert.equal(targetsAt(sprintSong, steps, startSec + workSec, 10).period.key, "rest:1");
});

test("after the last sprint, nudges count the time left in the song", () => {
  const steps = gearSteps(sprintSong, 10);
  const { startSec, workSec, restSec, rounds } = sprintSong.intervals;
  const end = startSec + rounds * (workSec + restSec) - restSec;
  const done = targetsAt(sprintSong, steps, end + 5, 10).period;
  assert.equal(done.key.split(":")[0], "done");
  assert.equal(done.leftMs, (240 - end - 5) * 1000);
  assert.equal(targetsAt(sprintSong, steps, 5, 10).period.leftMs, (startSec - 5) * 1000);
});

test("a Tabata's get-ready and finish use full recovery targets, only its rests keep the gear", () => {
  const tabata = saturday.tracks[10];
  const steps = gearSteps(tabata, 10);
  const before = targetsAt(tabata, steps, 5, 10);
  assert.deepEqual([before.cadence, before.gear], [[75, 85], [7, 9]]);
  const done = targetsAt(tabata, steps, 250, 10);
  assert.deepEqual([done.cadence, done.gear], [[75, 85], [7, 9]]);
  assert.equal(targetGearText(done, done.steps, 250), "7–9");
});

const climbRide = (intensity = 2) =>
  fallbackRide(
    [
      { uri: "a", name: "A", artist: "", durationMs: 180_000 },
      { uri: "c", name: "C", artist: "", durationMs: 240_000 },
      { uri: "b", name: "B", artist: "", durationMs: 180_000 },
    ],
    { style: "hills", intensity, baseGear: 10 },
  );
const climbSong = climbRide().tracks[1];
const climbAt = (sec, track = climbSong) => targetsAt(track, gearSteps(track, 10), sec, 10);

test("a template climb has seated and standing sections, each started by its own cue", () => {
  assert.ok(climbSong.standing.length >= 1);
  const positions = climbSong.cues.map((c) => climbAt(c.atSec + 1).position);
  assert.ok(positions.includes("seated") && positions.includes("standing"));
  climbSong.standing.forEach(({ startSec }) => {
    const cue = climbSong.cues.find((c) => c.atSec === startSec);
    assert.match(cue.text, /\bstand\b/i);
  });
  const sitAgain = climbSong.cues.find((c) => c.atSec === climbSong.standing[0].endSec);
  assert.match(sitAgain.text, /\bsit\b/i);
  assert.match(climbSong.cues[0].text, /\bseated\b/i);
});

test("a climb's cadence target comes down as the gear goes up", () => {
  const steps = gearSteps(climbSong, 10);
  const top = steps.at(-1);
  assert.ok(top.gear > steps[0].gear);
  const start = climbAt(5);
  const summit = climbAt(top.atSec + 1);
  assert.deepEqual(start.cadence, climbSong.cadence);
  assert.ok(summit.cadence[0] < start.cadence[0] && summit.cadence[1] < start.cadence[1]);
});

test("standing gets its own lower cadence range at the same gear", () => {
  const [first] = climbSong.standing;
  const standing = climbAt(first.endSec - 1);
  const seated = climbAt(first.endSec + 1);
  assert.equal(standing.position, "standing");
  assert.equal(seated.position, "seated");
  assert.equal(targetGearText(standing, standing.steps, first.endSec - 1), targetGearText(seated, seated.steps, first.endSec + 1));
  assert.deepEqual(standing.cadence, [seated.cadence[0] - 5, seated.cadence[1] - 5]);
});

test("a climb's cadence target never drops below 50", () => {
  const steep = { ...climbSong, cadence: [55, 70], standing: [{ startSec: 0, endSec: 240 }], cues: [{ atSec: 2, text: "Gear 10." }, { atSec: 60, text: "Gear 24." }] };
  const t = targetsAt({ ...steep, gear: [10, 24] }, gearSteps({ ...steep, gear: [10, 24] }, 10), 100, 10);
  assert.deepEqual(t.cadence, [50, 65]);
});

test("a climb with no standing sections is a seated climb whose cadence still follows the gear", () => {
  const seatedOnly = { ...climbSong, standing: [] };
  const top = gearSteps(seatedOnly, 10).at(-1).atSec + 1;
  const t = targetsAt(seatedOnly, gearSteps(seatedOnly, 10), top, 10);
  assert.equal(t.position, "seated");
  assert.ok(t.cadence[0] < climbSong.cadence[0]);
});

test("saved climbs without standing sections keep one cadence and no position", () => {
  [3, 7, 11].forEach((i) => {
    const old = saturday.tracks[i];
    const steps = gearSteps(old, 10);
    [5, 100, 200].forEach((sec) => {
      const t = targetsAt(old, steps, sec, 10);
      assert.deepEqual(t.cadence, old.cadence);
      assert.equal(t.position ?? null, null);
    });
  });
});

test("off-target nudges use the climb's cadence for that moment", () => {
  const [, last] = climbSong.standing;
  const sec = last.startSec + 1;
  const now = climbAt(sec);
  assert.ok(now.cadence[0] < climbSong.cadence[0]);
  let state = emptyNudgeState();
  const said = [];
  for (let k = 0; k < 10; k++) {
    const out = nextNudge(state, { reading: { cadence: now.cadence[0] - 5, gear: null }, track: now, period: now.period, positionMs: (sec + k) * 1000, now: k * 1000 });
    state = out.state;
    if (out.text) said.push(out.text);
  }
  assert.deepEqual(said, [`Cadence ${now.cadence[0] - 5}. Lift it to ${now.cadence[0]}.`]);
});

test("POSITION_LABELS names seated and standing for the ride screen", () => {
  assert.deepEqual(POSITION_LABELS, { seated: "Seated", standing: "Standing" });
});
