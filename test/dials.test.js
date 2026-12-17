import { test } from "node:test";
import assert from "node:assert/strict";
import { HR_COLOR, HR_ZONE_COLORS, ZONE_COLORS, cadenceDial, hrBar, powerDial, recentGraph, reviewChart, tracePath } from "../public/dials.js";

test("cadenceDial draws the target band and a needle only with a reading", () => {
  assert.equal((cadenceDial(null, [65, 75]).match(/<path/g) ?? []).length, 2);
  assert.match(cadenceDial(68, [65, 75]), /<line/);
  assert.doesNotMatch(cadenceDial(null, [65, 75]), /<line/);
});

test("powerDial lights only the current zone", () => {
  const svg = powerDial(184, 200);
  assert.equal((svg.match(/stroke-opacity="1"/g) ?? []).length, 1);
  assert.equal((powerDial(null, 200).match(/stroke-opacity="1"/g) ?? []).length, 0);
});

test("tracePath lifts the pen over gaps in the data", () => {
  const id = (v) => v;
  const d = tracePath([{ t: 0, g: 1 }, { t: 1000, g: 2 }, { t: 20_000, g: 3 }, { t: 21_000, g: null }, { t: 22_000, g: 4 }], "g", id, id);
  assert.equal(d, "M0.0 1.0 L1000.0 2.0 M20000.0 3.0 M22000.0 4.0");
});

test("recentGraph and reviewChart return SVG for each metric", () => {
  const samples = [{ t: 0, i: 0, s: 0, p: 150, c: 80, g: 10 }, { t: 1000, i: 0, s: 1, p: 160, c: 82, g: 10 }];
  assert.match(recentGraph(samples, 1000, 200).svg, /polyline/);
  const record = { ftp: 200, baseGear: 10, samples, tracks: [{ phase: "climb", durationMs: 60_000, cadence: [60, 70], steps: [{ atSec: 0, gear: 16 }, { atSec: 30, gear: 17 }] }] };
  for (const metric of ["gear", "power", "cadence"]) assert.match(reviewChart(record, metric), /<path d="M/);
  assert.equal((reviewChart(record, "gear").match(/<rect/g) ?? []).length, 2);
});

test("the Review cadence band follows the target for each moment of a climb", () => {
  const y = (c) => (250 - ((c - 40) / 90) * 230).toFixed(1);
  const steps = [{ atSec: 0, gear: 16 }];
  const climb = { phase: "climb", durationMs: 90_000, cadence: [60, 70], gear: [16, 18], steps, standing: [{ startSec: 30, endSec: 60 }] };
  const svg = reviewChart({ ftp: 200, baseGear: 10, samples: [], tracks: [climb] }, "cadence");
  const tops = [...svg.matchAll(/<rect x="[\d.]+" y="([\d.]+)"/g)].map((m) => m[1]);
  assert.deepEqual(tops, [y(70), y(65), y(70)]);
  const old = { ...climb, standing: undefined };
  assert.equal((reviewChart({ ftp: 200, baseGear: 10, samples: [], tracks: [old] }, "cadence").match(/<rect/g) ?? []).length, 1);
});

const hrLines = (svg) => [...svg.matchAll(new RegExp(`<polyline points="([^"]+)" fill="none" stroke="${HR_COLOR}"`, "g"))].map((m) => m[1]);
const ride = (hs) => hs.map((h, k) => ({ t: k * 1000, i: 0, s: k, p: 150, c: 80, g: 10, h }));

test("recentGraph draws no heart rate line when the samples have none", () => {
  const { svg, hrRuns } = recentGraph(ride([null, null, null]), 2000, 200, 185);
  assert.equal(hrLines(svg).length, 0);
  assert.equal(hrRuns, 0);
  assert.equal(svg, recentGraph(ride([null, null, null]), 2000, 200).svg);
  assert.doesNotMatch(svg, new RegExp(HR_COLOR));
});

test("recentGraph draws heart rate from 60 bpm at the bottom to max heart rate at the top", () => {
  assert.deepEqual(hrLines(recentGraph(ride([60, 185]), 1000, 200).svg), ["877.1,150.0 880.0,10.0"]);
  assert.deepEqual(hrLines(recentGraph(ride([60, 200, 230]), 2000, 200, 200).svg), ["874.1,150.0 877.1,10.0 880.0,10.0"]);
});

test("recentGraph breaks the heart rate line at a missing reading instead of drawing to 0", () => {
  const { svg, hrRuns } = recentGraph(ride([120, 121, null, 130, 131]), 4000, 200, 185);
  const lines = hrLines(svg);
  assert.equal(hrRuns, 2);
  assert.equal(lines.length, 2);
  for (const l of lines) assert.doesNotMatch(l, /,150\.0/);
});

test("hrBar lights only the current heart rate zone, in its zone color", () => {
  assert.equal(HR_ZONE_COLORS.length, 5);
  assert.deepEqual(HR_ZONE_COLORS, [ZONE_COLORS[0], ZONE_COLORS[1], ZONE_COLORS[3], ZONE_COLORS[5], ZONE_COLORS[6]]);
  const svg = hrBar(160, 200);
  assert.equal((svg.match(/fill-opacity="1"/g) ?? []).length, 1);
  assert.match(svg, new RegExp(`fill="${HR_ZONE_COLORS[3]}" fill-opacity="1"`));
  assert.match(svg, /<line/);
  assert.equal((hrBar(null, 200).match(/fill-opacity="1"/g) ?? []).length, 0);
  assert.doesNotMatch(hrBar(null, 200), /<line/);
});

test("the Review heart rate chart scales to max heart rate and breaks at missing readings", () => {
  const record = { ftp: 200, baseGear: 10, maxHr: 200, samples: ride([60, 200, null, 130]), tracks: [{ phase: "flat", durationMs: 4000, cadence: [85, 95], steps: [{ atSec: 0, gear: 10 }] }] };
  const d = reviewChart(record, "hr").match(/<path d="([^"]+)"/)[1];
  assert.equal(d, "M0.0 250.0 L304.0 20.0 M912.0 135.0");
  const old = { ...record, maxHr: undefined, samples: ride([185, 186]) };
  assert.match(reviewChart(old, "hr"), /<path d="M0\.0 20\.0 L304\.0 20\.0"/);
});

test("recentGraph reports no heart rate line when the readings are too sparse to draw one", () => {
  assert.equal(recentGraph(ride([null, null, 150]), 2000, 200).hrRuns, 0);
  const isolated = recentGraph(ride([120, null, 121, null, 122]), 4000, 200);
  assert.equal(isolated.hrRuns, 0);
  assert.equal(hrLines(isolated.svg).length, 0);
});

test("the Review heart rate chart ignores a junk max heart rate on the record", () => {
  const track = { phase: "flat", durationMs: 4000, cadence: [85, 95], steps: [{ atSec: 0, gear: 10 }] };
  const base = { ftp: 200, baseGear: 10, samples: ride([120, 150, 185]), tracks: [track] };
  const expected = reviewChart(base, "hr");
  for (const maxHr of [0, "abc", -5]) assert.equal(reviewChart({ ...base, maxHr }, "hr"), expected);
});
