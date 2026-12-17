import { test } from "node:test";
import assert from "node:assert/strict";
import { gearAt, gearMove, saysWrongPosition, spell } from "../public/callouts.js";
import { emptyNudgeState, nextNudge } from "../public/nudges.js";
import { buildPrompt, fallbackRide, normalizeRide } from "../public/ride.js";
import { gearSteps, targetsAt } from "../public/targets.js";

const BASE = 11;
const song = (n, sec) => ({ uri: `spotify:track:${n}`, name: `Song ${n}`, artist: "A", durationMs: sec * 1000 });
const seg = (index, phase, cad, gear, cues, extra = {}) => ({
  index, phase, cadenceMin: cad[0], cadenceMax: cad[1], gearOffsetMin: gear[0], gearOffsetMax: gear[1], intervals: null, standing: [],
  cues: cues.map(([atSec, text]) => ({ atSec, text })), ...extra,
});

// Cues the AI really wrote for the Dec 16 ride, mistakes included.
const dec16 = {
  title: "Endurance Ride",
  tracks: [
    seg(0, "endurance", [85, 95], [0, 2], [[2, "This is your endurance block. Flat road plus one, legs at 85 to 95. Breathe easy."], [75, "Smooth circles. Flat road plus two, legs at 88 to 95."], [191, "Fifteen seconds. Next up, a climb. Get ready to stand."]]),
    seg(1, "climb", [68, 78], [5, 8], [[2, "Here's your hill. Flat road plus five, gear 16. Stay seated, heavy legs, 68 to 78."], [60, "Bump one and stand. Hips over the pedals."], [80, "Sit, keep the gear on."], [145, "Bump one and stand. Long spine, steady breath."], [165, "Sit, keep the gear on."], [216, "Fifteen seconds. Next up, sprints. Catch your breath."]], { standing: [{ startSec: 60, endSec: 80 }, { startSec: 145, endSec: 165 }] }),
    seg(2, "sprint", [100, 115], [2, 4], [[2, "Sprints today. Flat road plus two, legs past 105. Stay light."], [15, "Go! Thirty seconds, push past 110."], [45, "Recover. Drop three, easy legs."], [90, "Go! Thirty seconds, push past 110."], [120, "Recover. Drop three, easy legs."], [179, "Fifteen seconds. Next up, a tempo song. Stay smooth."]], { intervals: { startSec: 15, workSec: 30, restSec: 45, rounds: 2 } }),
    seg(3, "tempo", [95, 105], [1, 3], [[2, "Tempo time. Flat road plus two, legs at 95 to 105. Hold it steady."], [161, "Fifteen seconds. Next up, another climb. Settle your breath."]]),
    seg(4, "endurance", [82, 92], [1, 3], [[2, "Steady build. Flat road plus two, legs at 82 to 90. Find a rhythm."], [188, "Fifteen seconds. Next up, cool down. Let the legs unwind."]]),
    seg(5, "cooldown", [70, 85], [-3, -1], [[2, "Cool down. Flat road minus three, legs at 70 to 80. Let it all go."], [240, "Fifteen seconds. Next up, finish easy. Nice work today."]]),
  ],
};
const dec16Songs = [205, 231, 194, 176, 202, 255].map((sec, n) => song(n, sec));
const ride = normalizeRide(dec16, dec16Songs, "ai", BASE);
const last = (t) => t.cues.at(-1).text;
const textAt = (t, sec) => t.cues.find((c) => c.atSec === sec)?.text;

test("spell says numbers the way a coach does", () => {
  assert.deepEqual([1, 13, 20, 45, 60].map(spell), ["one", "thirteen", "twenty", "forty-five", "sixty"]);
});

test("gearMove says which way and how many", () => {
  assert.equal(gearMove(10, 13), "Up three, gear 13.");
  assert.equal(gearMove(13, 10), "Down three, gear 10.");
  assert.equal(gearMove(12, 12), "Same gear.");
});

test("each heads-up names the real next song and its gear change", () => {
  assert.equal(last(ride.tracks[0]), "Fifteen seconds. Next up, a climb. Up three, gear 16. Start seated.");
  assert.match(last(ride.tracks[1]), /Next up, sprints\. Down eight, gear 10\. Stay easy until I say go\./);
  assert.match(last(ride.tracks[2]), /Next up, a fast one\. Up three, gear 13\./);
  assert.match(last(ride.tracks[3]), /Next up, a steady one\. Same gear\./);
  assert.match(last(ride.tracks[4]), /Next up, the cool down\. Down five, gear 8\./);
  assert.doesNotMatch(ride.tracks.map(last).join(" "), /another climb|ready to stand/);
});

test("the last song closes the ride and never mentions a next one", () => {
  const texts = ride.tracks.at(-1).cues.map((c) => c.text);
  assert.ok(texts.every((t) => !/\bnext\b/i.test(t)));
  assert.match(texts.at(-1), /Great work/);
});

test("Go and Recover say the gear change that matches the targets on screen", () => {
  const sprint = ride.tracks[2];
  assert.equal(textAt(sprint, 15), "Go! Up three, gear 13. Thirty seconds, push past 110.");
  assert.equal(textAt(sprint, 45), "Recover. Down three, gear 10. Easy legs, big breath.");
  assert.equal(textAt(sprint, 90), textAt(sprint, 15));
  const steps = gearSteps(sprint, BASE);
  assert.equal(gearAt(sprint, 20, BASE), 13);
  const rest = targetsAt(sprint, steps, 50, BASE);
  assert.ok(rest.gear[0] <= 10 && rest.gear[1] >= 10);
});

test("a Tabata calls the gear once, then keeps it through the short rests", () => {
  const raw = { tracks: [seg(0, "sprint", [100, 115], [3, 3], [[2, "Tabata."]], { intervals: { startSec: 15, workSec: 20, restSec: 10, rounds: 8 } }), seg(1, "recovery", [75, 85], [-3, -1], [[2, "Rest."]])] };
  const t = normalizeRide(raw, [song(0, 258), song(1, 200)], "ai", BASE).tracks[0];
  assert.equal(textAt(t, 15), "Go! Up four, gear 14. Twenty seconds, push past 110.");
  assert.equal(textAt(t, 45), "Go! Twenty seconds, push past 110.");
  assert.equal(t.cues.filter((c) => /^Go!/.test(c.text)).length, 8);
  assert.ok(t.cues.every((c) => !/^Recover/.test(c.text)));
  assert.equal(t.cues.at(-1).atSec, 245);
  assert.match(last(t), /^Done\. Next up, you get to rest\./);
});

test("saysWrongPosition catches stand while seated and sit while standing", () => {
  assert.equal(saysWrongPosition("Bump one and stand.", "seated"), true);
  assert.equal(saysWrongPosition("Sit and hold.", "standing"), true);
  assert.equal(saysWrongPosition("Come out of the saddle.", "seated"), true);
  assert.equal(saysWrongPosition("Stay seated.", "seated"), false);
  assert.equal(saysWrongPosition("Hands light.", "standing"), false);
});

const climb = (cues, standing, sec = 240) => normalizeRide({ tracks: [seg(0, "climb", [60, 75], [5, 8], cues, { standing }), seg(1, "recovery", [75, 85], [-3, -1], [])] }, [song(0, sec), song(1, 200)], "ai", BASE).tracks[0];

test("a climb's stand and sit calls land on its sections, added when the AI forgot them", () => {
  const t = climb([[2, "Here's your hill. Flat road plus five, gear 16."], [100, "Breathe."]], [{ startSec: 60, endSec: 90 }]);
  assert.match(textAt(t, 60), /\bStand\b/);
  assert.match(textAt(t, 90), /\bSit\b/);
});

test("a swapped stand or sit call is corrected and keeps its gear change", () => {
  const t = climb([[2, "Here's your hill. Flat road plus five, gear 16."], [60, "Bump one and sit."], [90, "Stand up now."], [130, "Bump one and stand."]], [{ startSec: 61, endSec: 91 }]);
  assert.equal(textAt(t, 61), "Up one, gear 17. Stand up, hips over the pedals.");
  assert.equal(textAt(t, 91), "Sit back down. Keep the gear on.");
  assert.equal(textAt(t, 130), "Up one, gear 18.");
  assert.deepEqual(gearSteps(t, BASE).map((s) => s.gear), [16, 17, 18]);
});

test("every stand or sit word in a ride matches the position at that moment", () => {
  const messy = climb([[2, "Stand from the start."], [40, "Stand tall."], [70, "Sit for me."], [100, "Stand again."], [222, "Stand. Next up, rest."]], [{ startSec: 5, endSec: 30 }, { startSec: 60, endSec: 64 }, { startSec: 120, endSec: 150 }, { startSec: 155, endSec: 180 }, { startSec: 200, endSec: 222 }]);
  for (const t of [messy, ...ride.tracks, ...fallbackRide(dec16Songs, { style: "hills" }).tracks]) {
    const steps = gearSteps(t, BASE);
    for (const c of t.cues.filter((c) => !/\bnext\b/i.test(c.text))) {
      const position = targetsAt(t, steps, c.atSec, BASE).position ?? "seated";
      assert.equal(saysWrongPosition(c.text, position), false, `${c.atSec}s (${position}): ${c.text}`);
    }
    for (const s of t.standing ?? []) {
      assert.match(textAt(t, s.startSec) ?? "", /\bstand\b/i, `stand call at ${s.startSec}`);
      if (s.endSec < t.durationMs / 1000) assert.match(textAt(t, s.endSec) ?? "", /\bsit\b/i, `sit call at ${s.endSec}`);
    }
  }
});

test("AI and template rides keep 12 seconds between cues", () => {
  for (const t of [...ride.tracks, ...["mixed", "hills", "intervals"].flatMap((style) => fallbackRide(dec16Songs, { style }).tracks)]) {
    t.cues.slice(1).forEach((c, i) => assert.ok(c.atSec - t.cues[i].atSec >= 12, `${t.cues[i].text} / ${c.text}`));
  }
});

test("an AI song with no opener gets one", () => {
  const t = normalizeRide({ tracks: [seg(0, "endurance", [85, 95], [0, 1], [[100, "Hands light."]])] }, [song(0, 200)], "ai", BASE).tracks[0];
  assert.ok(t.cues[0].atSec <= 5);
  assert.match(t.cues[0].text, /gear 11/);
});

test("recovery gives a wide cadence range between sprints and in recovery songs", () => {
  const sprint = ride.tracks[2];
  const rest = targetsAt(sprint, gearSteps(sprint, BASE), 50, BASE);
  assert.deepEqual([rest.cadence, rest.easy], [[60, 95], true]);
  const work = targetsAt(sprint, gearSteps(sprint, BASE), 20, BASE);
  assert.deepEqual([work.cadence, Boolean(work.easy)], [[100, 115], false]);
  const song = { phase: "recovery", cadence: [75, 85], gear: [8, 10], cues: [] };
  assert.deepEqual(targetsAt(song, gearSteps(song, BASE), 60, BASE).cadence, [60, 95]);
});

function nudgesFor(reading, track) {
  let state = emptyNudgeState();
  const said = [];
  for (let s = 0; s < 40; s++) {
    const out = nextNudge(state, { reading, track, positionMs: 20_000 + s * 1000, now: s * 1000 });
    state = out.state;
    if (out.text) said.push(out.text);
  }
  return said;
}

test("in recovery the coach only speaks up about a gear that's too heavy", () => {
  const easy = { cadence: [60, 95], gear: [8, 10], easy: true };
  assert.deepEqual(nudgesFor({ cadence: 40, gear: 9 }, easy), []);
  assert.deepEqual(nudgesFor({ cadence: 115, gear: 9 }, easy), []);
  assert.deepEqual(nudgesFor({ cadence: 80, gear: 5 }, easy), []);
  assert.match(nudgesFor({ cadence: 80, gear: 13 }, easy)[0], /\b10\b/);
});

test("buildPrompt leaves the plan's calls to the app", () => {
  const [system] = buildPrompt(dec16Songs, {});
  assert.match(system.content, /Don't write a heads-up about the next song/);
  assert.match(system.content, /On a sprint song, write no cues/);
});

const plan = (segs, secs, base = BASE) => normalizeRide({ tracks: segs.map((s, index) => ({ ...s, index })) }, secs.map((sec, n) => song(n, sec)), "ai", base);
const steady = seg(0, "endurance", [85, 95], [0, 1], [[2, "Settle in. Flat road."]]);

test("a late set still says how far to drop, and leaves room before the next song", () => {
  const tabata = seg(0, "sprint", [100, 115], [3, 3], [], { intervals: { startSec: 15, workSec: 20, restSec: 10, rounds: 8 } });
  assert.match(last(plan([tabata, steady], [258, 200]).tracks[0]), /^Done\. Next up, a steady one\. Down three, gear 11\./);
  const toTheEnd = seg(0, "sprint", [100, 115], [2, 4], [], { intervals: { startSec: 20, workSec: 30, restSec: 30, rounds: 3 } });
  const t = plan([toTheEnd, steady], [170, 200]).tracks[0];
  assert.equal(t.intervals.rounds, 2);
  assert.match(last(t), /^Fifteen seconds\. Next up/);
});

test("the goodbye never cuts off a last sprint", () => {
  const t = plan([steady, seg(1, "sprint", [100, 115], [2, 4], [], { intervals: { startSec: 20, workSec: 30, restSec: 30, rounds: 3 } })], [200, 170]).tracks[1];
  const { startSec, workSec, restSec, rounds } = t.intervals;
  assert.equal(t.cues.filter((c) => /^Go!/.test(c.text)).length, rounds);
  assert.ok(t.cues.at(-1).atSec >= startSec + rounds * (workSec + restSec) - restSec);
});

test("sprints that start too early move back so the song gets an opener and real gear calls", () => {
  for (const startSec of [0, 3, 9]) {
    const t = plan([seg(0, "sprint", [100, 115], [2, 4], [], { intervals: { startSec, workSec: 30, restSec: 45, rounds: 2 } }), steady], [200, 200]).tracks[0];
    assert.match(t.cues[0].text, /^Sprints\./, `start ${startSec}`);
    assert.equal(textAt(t, t.intervals.startSec), "Go! Up three, gear 13. Thirty seconds, push past 110.");
  }
});

test("a very long rest is capped to one the coach can say", () => {
  const t = plan([seg(0, "sprint", [100, 115], [2, 4], [], { intervals: { startSec: 15, workSec: 30, restSec: 120, rounds: 2 } }), steady], [300, 200]).tracks[0];
  assert.match(t.cues[0].text, /Thirty seconds hard, ninety easy/);
});

test("gear changes are counted from the cues that are really spoken", () => {
  const first = seg(0, "climb", [60, 75], [5, 8], [[2, "Here's your hill. Flat road plus five."], [60, "Bump one."], [178, "Bump one."]]);
  const second = seg(1, "climb", [60, 75], [6, 8], [[2, "Another hill. Flat road plus six."]]);
  assert.match(last(plan([first, second], [200, 200]).tracks[0]), /Next up, a climb\. Same gear\./);
  const t = climb([[2, "Here's your hill. Flat road plus five."], [52, "Bump one."], [89, "Bump one and sit."]], [{ startSec: 60, endSec: 91 }]);
  assert.equal(textAt(t, 52), undefined);
  assert.equal(textAt(t, 91), "Bump one and sit.");
  assert.deepEqual(gearSteps(t, BASE).map((s) => s.gear), [16, 17]);
});

test("a gear the song's range doesn't allow is never spoken", () => {
  const t = plan([seg(0, "endurance", [85, 95], [0, 1], [[2, "Flat road plus three, gear 14."], [60, "Bump one."]]), steady], [200, 200]).tracks[0];
  assert.match(t.cues[0].text, /gear 12\b/);
  assert.equal(textAt(t, 60), undefined);
  assert.equal(gearSteps(t, BASE)[0].gear, 12);
});

test("an opener at 4 seconds survives an early standing section", () => {
  const t = climb([[4, "My hill. Flat road plus five."]], [{ startSec: 14, endSec: 40 }]);
  assert.deepEqual([t.cues[0].atSec, t.cues[0].text], [2, "My hill. Flat road plus five."]);
  assert.match(textAt(t, 14), /\bStand\b/);
});

test("saysWrongPosition knows more ways to stand, and which sits aren't sitting", () => {
  assert.equal(saysWrongPosition("Get up out of the seat.", "seated"), true);
  assert.equal(saysWrongPosition("Let that burn sit in the legs.", "standing"), false);
});

test("in hundreds of messy AI rides, every spoken gear change matches the screen", () => {
  let seed = 7;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  const pick = (list) => list[rnd(list.length)];
  const lines = ["Bump one.", "Drop two.", "Add two.", "Stand up.", "Sit.", "Bump one and stand.", "Gear 14.", "Flat road plus four.", "Breathe.", "Next up, a climb.", "Flat road."];
  const phases = ["warmup", "endurance", "climb", "tempo", "sprint", "recovery", "cooldown"];
  for (let r = 0; r < 400; r++) {
    const base = 4 + rnd(14);
    const secs = Array.from({ length: 4 }, () => 70 + rnd(260));
    const segs = secs.map((sec, i) => {
      const lo = rnd(14) - 5;
      const cues = Array.from({ length: rnd(8) }, () => [rnd(sec + 10), pick(lines)]);
      const intervals = { startSec: rnd(40), workSec: 15 + rnd(46), restSec: 10 + rnd(120), rounds: 1 + rnd(9) };
      const standing = Array.from({ length: rnd(4) }, () => ({ startSec: rnd(sec), endSec: rnd(sec) }));
      return seg(i, pick(phases), [70, 90], [lo, lo + rnd(4)], cues, { intervals, standing });
    });
    const { tracks } = plan(segs, secs, base);
    let screen = null;
    let lastAt = -Infinity;
    let start = 0;
    tracks.forEach((t, i) => {
      for (const c of t.cues) {
        const where = `ride ${r} song ${i} ${t.phase} ${c.atSec}s: ${c.text}`;
        assert.doesNotMatch(c.text, /undefined|NaN/, where);
        assert.ok(start + c.atSec - lastAt >= 12, `${where} too close to the last line`);
        lastAt = start + c.atSec;
        const move = c.text.match(/\b(Up|Down) ([a-z-]+), gear (\d+)|\b(Same gear)/);
        const heads = /\bnext\b/i.test(c.text);
        const now = heads ? gearAt(tracks[i + 1], 0, base) : gearAt(t, c.atSec, base);
        if (move?.[3]) {
          assert.equal(Number(move[3]), now, where);
          assert.equal(move[2], spell(Math.abs(now - screen)), where);
          assert.equal(move[1], now > screen ? "Up" : "Down", where);
        } else if (move) assert.equal(now, screen, where);
        screen = now;
      }
      assert.ok(i === tracks.length - 1 || /\bnext\b/i.test(last(t)), `ride ${r} song ${i} has no heads-up`);
      start += Math.floor(t.durationMs / 1000);
    });
  }
});
