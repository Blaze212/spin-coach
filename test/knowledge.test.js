import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { blockStarts, matchesSearch, patternStats, peakStart, usageCounts } from "../public/knowledge.js";

const load = (name) => JSON.parse(readFileSync(new URL(`../public/knowledge/${name}`, import.meta.url), "utf8"));
const { activities, categories } = load("activities.json");
const { patterns, principles } = load("class-patterns.json");
const byId = new Map(activities.map((a) => [a.id, a]));

const inRange = ([lo, hi], min, max) => lo <= hi && lo >= min && hi <= max;

test("activity ids are unique", () => {
  assert.equal(byId.size, activities.length);
});

test("activities have valid categories, ranges and cues", () => {
  for (const a of activities) {
    assert.ok(categories[a.category], `${a.id} category ${a.category}`);
    assert.ok(["seated", "standing", "mixed"].includes(a.position), `${a.id} position`);
    assert.ok(inRange(a.cadence, 40, 130), `${a.id} cadence`);
    assert.ok(inRange(a.gear, -8, 14), `${a.id} gear offset`);
    if (a.ramp) {
      assert.equal(a.ramp.startOffset, a.gear[0], `${a.id} ramp starts at its low gear`);
      assert.equal(a.ramp.peakOffset, a.gear[1], `${a.id} ramp peaks at its high gear`);
    }
    assert.ok(inRange(a.rpe, 1, 10), `${a.id} rpe`);
    assert.ok(["match", "half", "free"].includes(a.beat), `${a.id} beat`);
    assert.ok(a.cues.length >= 2, `${a.id} cues`);
  }
});

test("pattern ids are unique and lengths are 30 to 60 minutes", () => {
  assert.equal(new Set(patterns.map((p) => p.id)).size, patterns.length);
  for (const p of patterns) assert.ok(p.minutes >= 30 && p.minutes <= 60, p.id);
});

test("pattern blocks reference real activities and add up to the class length", () => {
  for (const p of patterns) {
    for (const b of p.blocks) assert.ok(byId.has(b.activity), `${p.id} → ${b.activity}`);
    const total = p.blocks.reduce((sum, b) => sum + b.min, 0);
    assert.equal(total, p.minutes, `${p.id} blocks sum to ${total}`);
  }
});

test("patterns open with a warm-up and close with a cool down", () => {
  for (const p of patterns) {
    assert.equal(p.blocks[0].activity, "warmup-build", p.id);
    assert.equal(p.blocks.at(-1).activity, "cool-down", p.id);
  }
});

test("block effort sits within one point of its activity's range", () => {
  for (const p of patterns) {
    for (const b of p.blocks) {
      const [lo, hi] = byId.get(b.activity).rpe;
      assert.ok(b.rpe >= lo - 1 && b.rpe <= hi + 1, `${p.id} ${b.activity} rpe ${b.rpe}`);
    }
  }
});

test("classes with hard sets peak between 60% and 85% of the way through", () => {
  for (const p of patterns.filter((x) => patternStats(x).hardSets > 0)) {
    const at = peakStart(p) / p.minutes;
    assert.ok(at >= 0.6 && at <= 0.85, `${p.id} peaks at ${Math.round(at * 100)}%`);
  }
});

test("gear bands follow the flat road model", () => {
  const g = (id) => byId.get(id).gear;
  assert.deepEqual(g("seated-flat"), [0, 0]);
  assert.ok(g("easy-spin")[1] < 0, "recovery drops below flat road");
  assert.deepEqual(g("seated-sprint"), [2, 4]);
  assert.deepEqual(g("seated-climb"), [5, 8]);
  for (const a of activities.filter((x) => x.category === "climb")) assert.ok(a.gear[0] >= 5, `${a.id} climbs start at +5`);
});

test("principles are present", () => {
  assert.ok(principles.length >= 5);
});

const sample = {
  minutes: 20,
  blocks: [
    { activity: "warmup-build", min: 5, rpe: 4 },
    { activity: "tabata", min: 4, rpe: 10 },
    { activity: "standing-sprint", min: 2, rpe: 9 },
    { activity: "easy-spin", min: 3, rpe: 3 },
    { activity: "tabata", min: 4, rpe: 10 },
    { activity: "cool-down", min: 2, rpe: 2 },
  ],
};

test("patternStats counts hard minutes, separate hard sets and the peak", () => {
  assert.deepEqual(patternStats(sample), { hardMin: 10, easyMin: 5, hardSets: 2, avgRpe: 6.6, peakAt: 0.7 });
});

test("blockStarts gives each block's start minute", () => {
  assert.deepEqual(blockStarts(sample), [0, 5, 9, 11, 14, 18]);
});

test("usageCounts counts each pattern once per activity", () => {
  const counts = usageCounts([sample, { blocks: [{ activity: "tabata" }] }]);
  assert.equal(counts.get("tabata"), 2);
  assert.equal(counts.get("cool-down"), 1);
});

test("matchesSearch looks at names, ids and aliases", () => {
  const jumps = byId.get("jumps");
  assert.ok(matchesSearch(jumps, "get-ups"));
  assert.ok(matchesSearch(jumps, "  JUMP "));
  assert.ok(matchesSearch(jumps, ""));
  assert.ok(!matchesSearch(jumps, "tabata"));
});
