import { test } from "node:test";
import assert from "node:assert/strict";
import { cadenceDial, powerDial, recentGraph, reviewChart, tracePath } from "../public/dials.js";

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
  assert.match(recentGraph(samples, 1000, 200), /polyline/);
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
