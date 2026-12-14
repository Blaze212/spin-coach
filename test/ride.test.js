import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildPrompt,
  dueCues,
  fallbackRide,
  findTrackIndex,
  formatDuration,
  nextCue,
  normalizeRide,
  planPhases,
  spaceCues,
  targetsFor,
  trimToLength,
} from "../public/ride.js";

const tracks = [
  { uri: "a", name: "One", artist: "X", durationMs: 120_000 },
  { uri: "b", name: "Two", artist: "Y", durationMs: 180_000 },
  { uri: "c", name: "Three", artist: "Z", durationMs: 200_000 },
  { uri: "d", name: "Four", artist: "W", durationMs: 150_000 },
];

test("planPhases bookends with warm up and cool down", () => {
  assert.deepEqual(planPhases(4, "hills"), ["warmup", "climb", "recovery", "cooldown"]);
  assert.deepEqual(planPhases(2), ["warmup", "cooldown"]);
  assert.deepEqual(planPhases(1), ["endurance"]);
  assert.deepEqual(planPhases(0), []);
});

test("planPhases falls back to mixed for unknown styles", () => {
  assert.deepEqual(planPhases(3, "nope"), ["warmup", "endurance", "cooldown"]);
});

test("targetsFor counts gears from the flat road gear", () => {
  assert.deepEqual(targetsFor("climb", 2, 10), { cadence: [60, 75], gearOffset: [5, 8], gear: [15, 18] });
  assert.deepEqual(targetsFor("climb", 3, 12), { cadence: [65, 80], gearOffset: [6, 9], gear: [18, 21] });
});

test("targetsFor keeps easy phases below flat road at any intensity", () => {
  assert.deepEqual(targetsFor("cooldown", 3, 8).gearOffset, [-6, -2]);
  assert.deepEqual(targetsFor("cooldown", 3, 4).gear, [1, 2]);
});

test("template cues speak gears the way an instructor does", () => {
  const ride = fallbackRide(tracks, { style: "hills", baseGear: 11 });
  assert.equal(ride.baseGear, 11);
  assert.match(ride.tracks[1].cues[0].text, /flat road plus 5, gear 16 to 19\./);
  assert.match(ride.tracks[1].cues[1].text, /^Bump one\./);
  assert.match(ride.tracks[0].cues[0].text, /flat road minus 3, gear 8 to 11\./);
});

test("fallbackRide gives every track an opening cue and a heads-up", () => {
  const ride = fallbackRide(tracks, { style: "intervals", intensity: 2 });
  assert.equal(ride.source, "template");
  assert.equal(ride.tracks.length, 4);
  ride.tracks.forEach((t) => {
    assert.ok(t.cues[0].atSec <= 5);
    assert.ok(t.cues.every((c) => c.atSec * 1000 < t.durationMs));
  });
  assert.match(ride.tracks[0].cues.at(-1).text, /Next up/);
  assert.match(ride.tracks.at(-1).cues.at(-1).text, /Great work/);
});

test("intervals alternate on and off every thirty seconds", () => {
  const ride = fallbackRide(tracks, { style: "intervals" });
  const sprint = ride.tracks[1];
  assert.equal(sprint.phase, "sprint");
  assert.match(sprint.cues[1].text, /^Go!/);
  assert.match(sprint.cues[2].text, /recover/);
});

test("spaceCues sorts, clamps and drops cues closer than 12s", () => {
  const cues = spaceCues(
    [
      { atSec: 50, text: "b" },
      { atSec: 2, text: "a" },
      { atSec: 55, text: "too close" },
      { atSec: 500, text: "past the end" },
    ],
    100,
  );
  assert.deepEqual(
    cues.map((c) => [c.atSec, c.text]),
    [
      [2, "a"],
      [50, "b"],
      [97, "past the end"],
    ],
  );
});

test("normalizeRide fills gaps and rejects bad phases", () => {
  const raw = {
    title: "Hill day",
    summary: "s",
    tracks: [
      { index: 0, phase: "warmup", cadenceMin: 85, cadenceMax: 80, gearOffsetMin: 12, gearOffsetMax: 40, cues: [{ atSec: 3, text: " Go " }] },
      { index: 1, phase: "flying", cadenceMin: 90, cadenceMax: 100, gearOffsetMin: 3, gearOffsetMax: 1, cues: [{ atSec: 4, text: "" }] },
    ],
  };
  const ride = normalizeRide(raw, tracks, "ai", 12);
  assert.equal(ride.title, "Hill day");
  assert.deepEqual(ride.tracks[0].cadence, [85, 85]);
  assert.deepEqual(ride.tracks[0].gearOffset, [12, 14]);
  assert.deepEqual(ride.tracks[0].gear, [24, 24]);
  assert.deepEqual(ride.tracks[1].gearOffset, [3, 3]);
  assert.deepEqual(ride.tracks[3].gear, [12, 13]);
  assert.equal(ride.tracks[0].cues[0].text, "Go");
  assert.equal(ride.tracks[0].uri, "a");
  assert.equal(ride.tracks[1].phase, "endurance");
  assert.deepEqual(ride.tracks[1].cues, []);
  assert.equal(ride.tracks[3].phase, "endurance");
});

test("dueCues fires once, inside the late window only", () => {
  const ride = fallbackRide(tracks);
  const fired = new Set();
  assert.deepEqual(dueCues(ride, 0, 1000, fired), []);
  const due = dueCues(ride, 0, 2500, fired);
  assert.equal(due.length, 1);
  assert.equal(due[0].id, "0:0");
  fired.add(due[0].id);
  assert.deepEqual(dueCues(ride, 0, 3000, fired), []);
  assert.deepEqual(dueCues(ride, 0, 60_000 + 10_000, new Set()), []);
  assert.deepEqual(dueCues(ride, 99, 0, fired), []);
});

test("findTrackIndex matches relinked uris and prefers the nearest repeat", () => {
  const ride = { tracks: [{ uri: "a" }, { uri: "b" }, { uri: "a" }] };
  assert.equal(findTrackIndex(ride, ["x", "b"]), 1);
  assert.equal(findTrackIndex(ride, ["a"], 2), 2);
  assert.equal(findTrackIndex(ride, ["a"], 0), 0);
  assert.equal(findTrackIndex(ride, ["zzz", undefined]), -1);
});

test("nextCue looks ahead into later tracks", () => {
  const ride = {
    tracks: [
      { cues: [{ atSec: 2, text: "a" }] },
      { cues: [{ atSec: 5, text: "b" }] },
    ],
  };
  assert.equal(nextCue(ride, 0, 0).text, "a");
  assert.deepEqual(nextCue(ride, 0, 10_000), { trackIndex: 1, atSec: 5, text: "b" });
  assert.equal(nextCue(ride, 1, 9_000), null);
});

test("buildPrompt lists every song with its length", () => {
  const [system, user] = buildPrompt(tracks, { style: "hills", intensity: 3, notes: "bad knee", baseGear: 9 });
  assert.equal(system.role, "system");
  assert.match(system.content, /flat road gear is 9\./);
  assert.match(user.content, /Style: hills\. Intensity: hard\. Rider notes: bad knee\./);
  assert.match(user.content, /3\. "Four" by W \(150s\)/);
});

test("formatDuration pads seconds", () => {
  assert.equal(formatDuration(65_000), "1:05");
  assert.equal(formatDuration(-5), "0:00");
});

test("trimToLength keeps songs from the top until it is closest to the target", () => {
  const songs = Array.from({ length: 20 }, (_, i) => ({ uri: String(i), name: "", artist: "", durationMs: 210_000 }));
  const picked = trimToLength(songs, 40);
  assert.equal(picked.length, 11);
  assert.deepEqual(picked, songs.slice(0, 11));
});

test("trimToLength returns everything for no length, and at least one song", () => {
  assert.equal(trimToLength(tracks, 0), tracks);
  assert.equal(trimToLength(tracks, 60).length, tracks.length);
  assert.deepEqual(trimToLength([{ uri: "x", durationMs: 600_000 }], 1).length, 1);
});
