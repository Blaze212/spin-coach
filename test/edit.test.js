import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { addSong, emptyPlan, moveSong, outOfDate, planFromRide, previewTrack, removeSong, rideFromPlan, setPhase, writeLines } from "../public/edit.js";
import { gearAt } from "../public/callouts.js";
import { PHASES, fallbackRide, rideFromFile, rideToFile } from "../public/ride.js";

const song = (n, sec = 200) => ({ uri: `spotify:track:${n}`, name: `Song ${n}`, artist: "A", album: "B", durationMs: sec * 1000 });
const built = () => ({ ...fallbackRide([1, 2, 3, 4, 5].map((n) => song(n)), { style: "mixed", baseGear: 10 }), title: "Mine" });
const stale = (plan) => {
  const { lines, endings } = outOfDate(plan);
  return { lines: [...lines].map((id) => plan.rows.findIndex((r) => r.id === id)), endings: [...endings].map((id) => plan.rows.findIndex((r) => r.id === id)) };
};
const ids = (plan) => plan.rows.map((r) => r.id);
const names = (plan) => plan.rows.map((r) => r.track.name);
const lastLine = (track) => track.cues.at(-1).text;

const savedClasses = readdirSync(new URL("../public/rides/", import.meta.url))
  .filter((f) => f !== "index.json" && f.endsWith(".json"))
  .map((f) => [f, rideFromFile(JSON.parse(readFileSync(new URL(`../public/rides/${f}`, import.meta.url), "utf8")), 10)]);

function assertEndingsMatch(tracks, base, where = "") {
  tracks.forEach((t, i) => {
    const next = tracks[i + 1];
    if (!next) return assert.match(lastLine(t), /That's your ride/, `${where} last song`);
    assert.match(lastLine(t), new RegExp(`Next up, ${PHASES[next.phase].next}\\.`), `${where} song ${i}`);
    assert.doesNotMatch(t.cues.map((c) => c.text).join(" "), /That's your ride/, `${where} song ${i}`);
    const gear = lastLine(t).match(/gear (\d+)/);
    if (gear) assert.equal(Number(gear[1]), gearAt(next, 0, base), `${where} song ${i}`);
  });
}

test("a class that was just opened has nothing out of date and saves unchanged", () => {
  for (const [file, ride] of [...savedClasses, ["built", built()]]) {
    const plan = planFromRide(ride);
    assert.deepEqual(stale(plan), { lines: [], endings: [] }, file);
    assert.deepEqual(rideToFile(rideFromPlan(plan)), rideToFile(ride), file);
  }
});

test("adding a song puts it before the cool down, and marks it and the song before it", () => {
  const plan = addSong(planFromRide(built()), song(9));
  assert.deepEqual(names(plan), ["Song 1", "Song 2", "Song 3", "Song 4", "Song 9", "Song 5"]);
  assert.deepEqual(stale(plan), { lines: [4], endings: [3] });
  assert.deepEqual(plan.rows[4].track, { uri: "spotify:track:9", name: "Song 9", artist: "A", durationMs: 200_000 });
});

test("without a cool down, a new song goes last", () => {
  const plan = planFromRide(built());
  const open = addSong(removeSong(plan, ids(plan)[4]), song(9));
  assert.equal(names(open).at(-1), "Song 9");
});

test("a song already in the class can't be added again", () => {
  const plan = planFromRide(built());
  assert.equal(addSong(plan, song(3)), plan);
});

test("removing a song marks only the song before it", () => {
  const plan = planFromRide(built());
  assert.deepEqual(stale(removeSong(plan, ids(plan)[2])), { lines: [], endings: [1] });
  assert.deepEqual(stale(removeSong(plan, ids(plan)[4])), { lines: [], endings: [3] });
  assert.deepEqual(stale(removeSong(plan, ids(plan)[0])), { lines: [], endings: [] });
});

test("moving a song marks the endings it broke, and moving it back clears them", () => {
  const plan = planFromRide(built());
  const moved = moveSong(plan, ids(plan)[1], 3);
  assert.deepEqual(names(moved), ["Song 1", "Song 3", "Song 4", "Song 2", "Song 5"]);
  assert.deepEqual(stale(moved), { lines: [], endings: [0, 2, 3] });
  assert.deepEqual(stale(moveSong(moved, ids(plan)[1], 1)), { lines: [], endings: [] });
  assert.equal(moveSong(plan, ids(plan)[0], -1), plan);
  assert.equal(moveSong(plan, ids(plan)[4], 5), plan);
});

test("changing a type marks the song and the one before it, and changing it back clears both", () => {
  const plan = planFromRide(built());
  const id = ids(plan)[2];
  const changed = setPhase(plan, id, "tempo");
  assert.deepEqual(stale(changed), { lines: [2], endings: [1] });
  assert.deepEqual(setPhase(changed, id, plan.rows[2].phase), plan);
  assert.equal(setPhase(plan, id, "nonsense"), plan);
});

test("edits never change the plan they start from", () => {
  const plan = planFromRide(built());
  const before = JSON.stringify(plan);
  const id = ids(plan)[1];
  writeLines(moveSong(setPhase(removeSong(addSong(plan, song(9)), ids(plan)[0]), id, "sprint"), id, 2));
  assert.equal(JSON.stringify(plan), before);
});

test("previewTrack shows a changed song's new targets before its lines are written", () => {
  const plan = planFromRide(built());
  const climb = setPhase(plan, ids(plan)[0], "climb").rows[0];
  assert.deepEqual(previewTrack(climb, plan.baseGear, 2).gear, [15, 18]);
  assert.deepEqual(previewTrack(climb, plan.baseGear, 2).cues, []);
  assert.equal(previewTrack(plan.rows[0], plan.baseGear, 2), plan.rows[0].track);
});

test("writeLines writes only what is out of date", () => {
  const plan = planFromRide(built());
  const edited = setPhase(plan, ids(plan)[2], "tempo");
  const done = writeLines(edited, { intensity: 2 });
  assert.deepEqual(stale(done), { lines: [], endings: [] });
  [0, 3, 4].forEach((i) => assert.equal(done.rows[i].track, plan.rows[i].track, `song ${i}`));
  assert.equal(done.rows[2].track.phase, "tempo");
  assert.equal(done.rows[2].track.label, "Tempo");
  assert.deepEqual(done.rows[1].track.cues.slice(0, -1), plan.rows[1].track.cues.slice(0, -1));
  assertEndingsMatch(done.rows.map((r) => r.track), 10);
  assert.equal(writeLines(done), done);
});

test("rewriting every song replaces hand-written lines too", () => {
  const plan = planFromRide(savedClasses.find(([f]) => f.includes("saturday"))[1]);
  const done = writeLines(plan, { all: true });
  assertEndingsMatch(done.rows.map((r) => r.track), 10);
  assert.ok(done.rows.every((r) => r.track.label === PHASES[r.phase].label));
});

test("a class built from nothing gets a warm up first and a full set of lines", () => {
  let plan = emptyPlan(12);
  plan = [song(1), song(2), song(3)].reduce(addSong, plan);
  assert.deepEqual(plan.rows.map((r) => r.phase), ["warmup", "endurance", "endurance"]);
  plan = writeLines(setPhase(setPhase(plan, plan.rows[1].id, "sprint"), plan.rows[2].id, "cooldown"), { intensity: 3 });
  const ride = rideFromPlan({ ...plan, title: "From scratch" });
  assertEndingsMatch(ride.tracks, 12);
  assert.ok(ride.tracks[1].intervals);
  assert.equal(ride.summary, "3 songs, 10:00, flat road gear 12");
  assert.equal(rideFromFile(rideToFile(ride)).tracks.length, 3);
});

test("in any order, saved classes announce the right next song and keep their other lines", () => {
  let seed = 11;
  const rnd = (n) => {
    seed = Math.imul(seed, 1103515245) + 12345;
    return (seed >>> 16) % n;
  };
  const acts = [0, 0, 0, 0];
  for (const [file, ride] of savedClasses) {
    for (let r = 0; r < 60; r++) {
      let plan = planFromRide(ride);
      for (let k = 0; k < 1 + rnd(5); k++) {
        const id = ids(plan)[rnd(plan.rows.length)];
        const act = rnd(4);
        acts[act] += 1;
        if (act === 0 && plan.rows.length > 2) plan = removeSong(plan, id);
        if (act === 1) plan = moveSong(plan, id, rnd(plan.rows.length));
        if (act === 2) plan = setPhase(plan, id, Object.keys(PHASES)[rnd(7)]);
        if (act === 3) plan = addSong(plan, song(`new${r}x${k}`, 30 + rnd(300)));
      }
      const { lines, endings } = outOfDate(plan);
      const done = writeLines(plan, { intensity: 1 + rnd(3) });
      assert.deepEqual(stale(done), { lines: [], endings: [] });
      done.rows.forEach((row, i) => {
        const where = `${file} run ${r} song ${i}`;
        const old = plan.rows[i];
        if (!lines.has(row.id) && !endings.has(row.id)) return assert.equal(row.track, old.track, where);
        const next = done.rows[i + 1]?.track;
        const said = row.track.cues.map((c) => c.text).join(" ");
        const sec = Math.floor(row.track.durationMs / 1000);
        if (next) {
          assert.match(lastLine(row.track), new RegExp(`Next up, ${PHASES[next.phase].next}\\.`), where);
          assert.doesNotMatch(said, /That's your ride/, where);
          const gear = lastLine(row.track).match(/gear (\d+)/);
          if (gear) assert.equal(Number(gear[1]), gearAt(next, 0, ride.baseGear), where);
        } else assert.match(said, /That's your ride/, where);
        const late = row.track.cues.filter((c) => c.atSec > sec - 60).slice(0, -1);
        assert.doesNotMatch(late.map((c) => c.text).join(" "), /\b(next|coming|great ride)\b/i, where);
        if (!endings.has(row.id)) return;
        const iv = old.track.intervals;
        const ending = iv ? Math.min(sec - 27, iv.startSec + iv.rounds * (iv.workSec + iv.restSec) - iv.restSec - 12) : sec - 27;
        for (const c of old.track.cues.filter((c) => !row.track.cues.some((k) => k.text === c.text && k.atSec === c.atSec))) {
          assert.ok(c.atSec > ending || /\b(next|coming|stretch)\b/i.test(c.text), `${where} lost "${c.text}" at ${c.atSec}`);
        }
      });
    }
  }
  assert.ok(acts.every((n) => n > 50), `every kind of edit is exercised: ${acts}`);
});

test("a class that ended on a hard song keeps its calls when a song is added after it", () => {
  for (const phase of ["sprint", "climb"]) {
    let plan = [song(1), song(2)].reduce(addSong, emptyPlan(10));
    plan = writeLines(setPhase(plan, plan.rows[1].id, phase));
    const was = plan.rows[1].track.cues;
    const now = writeLines(addSong(plan, song(3))).rows[1].track.cues;
    assert.deepEqual(now.slice(0, -1), was.slice(0, -1), phase);
    assert.match(now.at(-1).text, /Next up/);
  }
});

test("a hand-written goodbye goes when the song isn't last any more, and a short song keeps its opening", () => {
  const plan = planFromRide(savedClasses.find(([f]) => f.includes("saturday"))[1]);
  const moved = writeLines(moveSong(plan, ids(plan).at(-1), 5));
  assert.doesNotMatch(moved.rows[5].track.cues.map((c) => c.text).join(" "), /Great ride|Stretch/);
  const short = writeLines(addSong(emptyPlan(10), song(1, 50)));
  assert.equal(writeLines(addSong(short, song(2))).rows[0].track.cues[0].text, short.rows[0].track.cues[0].text);
});

test("removing a song updates the summary even when no line changes", () => {
  const plan = planFromRide(savedClasses.find(([f]) => f.includes("saturday"))[1]);
  assert.match(removeSong(plan, ids(plan)[0]).summary, /^13 songs, 47:/);
});

test("AI songs are used when their type matches, and templates fill in the rest", () => {
  const plan = planFromRide(built());
  const edited = setPhase(setPhase(plan, ids(plan)[1], "tempo"), ids(plan)[3], "climb");
  const ai = { ...song(2), phase: "tempo", label: "Tempo", cadence: [96, 104], gearOffset: [1, 3], gear: [11, 13], intervals: null, standing: null, cues: [{ atSec: 2, text: "Quick feet. Flat road plus two." }] };
  const done = writeLines(edited, { written: new Map([[1, ai], [3, { ...ai, phase: "recovery" }]]) });
  assert.equal(done.rows[1].track.cues[0].text, "Quick feet. Flat road plus two.");
  assert.equal(done.rows[1].track.uri, "spotify:track:2");
  assert.equal(done.rows[3].track.phase, "climb");
  assert.match(done.rows[3].track.cues[0].text, /your hill/);
  assertEndingsMatch(done.rows.map((r) => r.track), 10);
});

test("very short songs still get an opening line", () => {
  const plan = writeLines([song(1, 30), song(2, 20), song(3, 12)].reduce(addSong, emptyPlan(10)));
  for (const { track } of plan.rows) assert.ok(track.cues.length >= 1, track.name);
});
