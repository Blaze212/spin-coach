import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_MAX_HR, HR_ZONES, arcPath, coachNote, dialAngle, ftpPct, hasRecent, hrPct, hrZoneIndex, parseMaxHr, previousRide, summarize, windowPoints, workKj, zoneIndex } from "../public/metrics.js";

test("zoneIndex uses the seven Coggan power zones", () => {
  assert.equal(zoneIndex(100, 200), 0);
  assert.equal(zoneIndex(110, 200), 1);
  assert.equal(zoneIndex(184, 200), 3);
  assert.equal(zoneIndex(212, 230), 3);
  assert.equal(zoneIndex(330, 230), 5);
  assert.equal(zoneIndex(600, 200), 6);
  assert.equal(ftpPct(212, 230), 92);
});

test("dial geometry spans 270 degrees and clamps", () => {
  assert.equal(dialAngle(40, 40, 130), -135);
  assert.equal(dialAngle(130, 40, 130), 135);
  assert.equal(dialAngle(85, 40, 130), 0);
  assert.equal(dialAngle(200, 40, 130), 135);
  assert.equal(arcPath(-135, 135), "M 52.2 207.8 A 110 110 0 1 1 207.8 207.8");
});

test("workKj integrates power over time and skips long gaps", () => {
  const samples = [0, 1000, 2000, 3000].map((t) => ({ t, p: 200 }));
  assert.equal(workKj(samples), 1);
  assert.equal(workKj([{ t: 0, p: 200 }, { t: 60_000, p: 200 }]), 1);
});

test("windowPoints keeps the last five minutes and splits runs at gaps", () => {
  const samples = [0, 400_000, 401_000, 402_000, 598_000, 599_000, 600_000].map((t) => ({ t, p: 100 }));
  assert.deepEqual(windowPoints(samples, 600_000, "p", () => 10, 880), ["293.3,10.0 296.3,10.0 299.2,10.0", "874.1,10.0 877.1,10.0 880.0,10.0"]);
  assert.deepEqual(windowPoints([{ t: 600_000, p: 100 }], 600_000, "p", () => 10), []);
});

const record = {
  id: "2",
  title: "Test ride",
  startedAt: 2,
  ftp: 200,
  tracks: [
    { name: "Easy", label: "Warm up", phase: "warmup", durationMs: 60_000, cadence: [80, 90], gear: [8, 8], steps: [{ atSec: 0, gear: 8 }] },
    { name: "Hill", label: "Climb", phase: "climb", durationMs: 60_000, cadence: [60, 70], gear: [16, 18], steps: [{ atSec: 0, gear: 16 }, { atSec: 30, gear: 18 }] },
  ],
  samples: [
    ...Array.from({ length: 60 }, (_, k) => ({ t: k * 1000, i: 0, s: k, g: 8, c: 85, p: 100, h: 120, d: 0 })),
    ...Array.from({ length: 60 }, (_, k) => ({ t: 60_000 + k * 1000, i: 1, s: k, g: 16, c: 65, p: 300, h: 160, d: 0.5 + k / 100 })),
  ],
};

test("summarize totals the ride and grades each song", () => {
  const sum = summarize(record);
  assert.equal(sum.avgPower, 200);
  assert.equal(sum.kj, 24);
  assert.equal(sum.maxHr, 160);
  assert.equal(sum.cadenceOnPct, 100);
  assert.equal(sum.gearOnPct, 75);
  assert.equal(sum.distance, 1.1);
  assert.equal(sum.zoneMin[0], 1);
  assert.equal(sum.zoneMin[6], 1);
  assert.deepEqual(sum.songs.map((s) => [s.target, s.avgGear, s.gearOff, s.type, s.samples]), [["8", 8, 0, "easy", 60], ["16–18", 16, -1, "climb", 60]]);
});

test("Review grades a sprint's recoveries against the recovery targets", () => {
  const sprint = {
    name: "Go",
    label: "Sprints",
    phase: "sprint",
    durationMs: 60_000,
    cadence: [100, 115],
    gear: [12, 14],
    intervals: { startSec: 0, workSec: 20, restSec: 40, rounds: 1 },
    steps: [{ atSec: 0, gear: 12, called: true }],
  };
  const samples = Array.from({ length: 60 }, (_, k) => (k < 20 ? { t: k * 1000, i: 0, s: k, g: 12, c: 105, p: 400 } : { t: k * 1000, i: 0, s: k, g: 8, c: 80, p: 120 }));
  const sum = summarize({ id: "s", title: "S", startedAt: 1, ftp: 200, baseGear: 10, tracks: [sprint], samples });
  assert.equal(sum.gearOnPct, 100);
  assert.equal(sum.cadenceOnPct, 100);
  assert.equal(sum.songs[0].gearOff, 0);
  assert.equal(sum.songs[0].type, "intervals");
});

test("coachNote calls out the song that fell furthest under target", () => {
  const sum = summarize(record);
  sum.songs[1].gearOff = -3;
  assert.match(coachNote(sum), /Hill about 3 gears under target/);
  assert.match(coachNote({ songs: [{ avgGear: null }] }), /No bike data/);
  assert.match(coachNote({ songs: [{ avgGear: 10, gearOff: 0, samples: 60 }], cadenceOnPct: 95 }), /held your targets/);
  assert.match(coachNote({ songs: [{ name: "Skipped", avgGear: 4, gearOff: -6, samples: 2 }], cadenceOnPct: 95 }), /held your targets/);
});

test("previousRide finds the last ride of the same class", () => {
  const history = [record, { id: "1", title: "Test ride", startedAt: 1 }, { id: "0", title: "Other", startedAt: 0 }];
  assert.equal(previousRide(history, record).id, "1");
  assert.equal(previousRide(history, history[1]), null);
});

test("hrZoneIndex uses five zones as a percent of max heart rate", () => {
  assert.deepEqual(HR_ZONES.map((z) => z.from), [50, 60, 70, 80, 90]);
  assert.equal(hrZoneIndex(100, 200), 0);
  assert.equal(hrZoneIndex(119, 200), 0);
  assert.equal(hrZoneIndex(120, 200), 1);
  assert.equal(hrZoneIndex(140, 200), 2);
  assert.equal(hrZoneIndex(160, 200), 3);
  assert.equal(hrZoneIndex(180, 200), 4);
  assert.equal(hrZoneIndex(215, 200), 4);
  assert.equal(hrZoneIndex(70, 200), 0);
  assert.equal(hrPct(148, 185), 80);
});

test("parseMaxHr takes a whole number from 100 to 230 bpm and nothing else", () => {
  assert.equal(DEFAULT_MAX_HR, 185);
  assert.equal(parseMaxHr("190"), 190);
  assert.equal(parseMaxHr("185.6"), 186);
  assert.equal(parseMaxHr("100"), 100);
  assert.equal(parseMaxHr("230"), 230);
  for (const bad of ["", null, undefined, "abc", "99", "231", "-5"]) assert.equal(parseMaxHr(bad), null);
});

test("summarize counts minutes in each heart rate zone from the ride's max heart rate", () => {
  assert.deepEqual(summarize(record).hrZoneMin, [0, 1, 0, 1, 0]);
  assert.deepEqual(summarize({ ...record, maxHr: 240 }).hrZoneMin, [1, 1, 0, 0, 0]);
  const noHr = { ...record, samples: record.samples.map((s) => ({ ...s, h: null })) };
  assert.equal(summarize(noHr).hrZoneMin, null);
});

test("hasRecent looks only at the last five minutes", () => {
  const samples = [{ t: 0, h: 120 }, { t: 400_000, h: null }];
  assert.equal(hasRecent(samples, 600_000, "h"), false);
  assert.equal(hasRecent(samples, 200_000, "h"), true);
});
