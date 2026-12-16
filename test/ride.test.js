import { test } from "node:test";
import assert from "node:assert/strict";
import { keepLastRide, lastRide,
  RIDE_SCHEMA,
  buildPrompt,
  dueCues,
  fallbackRide,
  findTrackIndex,
  formatDuration,
  nextCue,
  normalizeRide,
  planPhases,
  rideFromFile,
  rideToFile,
  shuffle,
  spaceCues,
  sprintIntervals,
  targetsFor,
  totalMs,
  trimToLength,
} from "../public/ride.js";
import { gearSteps } from "../public/targets.js";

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
  assert.match(ride.tracks[1].cues[0].text, /flat road plus 5, gear 16\./i);
  assert.match(ride.tracks[1].cues[1].text, /^Bump one\./);
  assert.match(ride.tracks[0].cues[0].text, /flat road minus 3, gear 8\./i);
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

const fourMin = { uri: "s", name: "Sprint song", artist: "S", durationMs: 240_000 };
const sprintRide = (intensity, songs = [tracks[0], fourMin, tracks[3]]) => fallbackRide(songs, { style: "intervals", intensity, baseGear: 10 });

test("a template sprint song is short efforts with more recovery than a Tabata", () => {
  const sprint = sprintRide(2).tracks[1];
  assert.equal(sprint.phase, "sprint");
  assert.equal(sprint.label, "Sprints");
  const { startSec, workSec, restSec, rounds } = sprint.intervals;
  assert.ok(workSec >= 15 && workSec <= 60, `work ${workSec}`);
  assert.ok(restSec > 10, `rest ${restSec}`);
  assert.ok(rounds >= 2, `rounds ${rounds}`);
  assert.ok(startSec >= 15);
  assert.ok(startSec + rounds * (workSec + restSec) - restSec <= 240 - 30, "last sprint ends well before the song does");
});

test("sprint length and recovery follow intensity", () => {
  const pick = (n) => {
    const { workSec, restSec } = sprintRide(n).tracks[1].intervals;
    return [workSec, restSec];
  };
  assert.deepEqual(pick(1), [20, 60]);
  assert.deepEqual(pick(2), [20, 40]);
  assert.deepEqual(pick(3), [30, 45]);
});

test("sprint cues call each sprint and each recovery on the interval clock", () => {
  const sprint = sprintRide(2).tracks[1];
  const { startSec, workSec, restSec, rounds } = sprint.intervals;
  const starts = Array.from({ length: rounds }, (_, k) => startSec + k * (workSec + restSec));
  const go = sprint.cues.filter((c) => /^Go!/.test(c.text));
  const recover = sprint.cues.filter((c) => /^Recover/.test(c.text));
  assert.deepEqual(go.map((c) => c.atSec), starts);
  assert.deepEqual(recover.map((c) => c.atSec), starts.map((s) => s + workSec));
  assert.equal(go[0].text, "Go! Twenty seconds, push past 110.");
  assert.match(sprint.cues[0].text, /^Sprints\. Twenty seconds hard, forty easy/);
});

test("sprint cues reuse a few sentences and never move the gear target", () => {
  const songs = Array.from({ length: 8 }, (_, i) => ({ ...fourMin, uri: `s${i}`, durationMs: 200_000 + i * 9_000 }));
  const ride = fallbackRide(songs, { style: "intervals", intensity: 2, baseGear: 10 });
  const sprints = ride.tracks.filter((t) => t.phase === "sprint");
  const effort = new Set(sprints.flatMap((t) => t.cues.filter((c) => /^(Go|Recover)/.test(c.text)).map((c) => c.text)));
  assert.equal(effort.size, 2);
  sprints.forEach((t) => assert.equal(gearSteps(t, 10).length, 1, t.name));
});

test("a song too short for a sprint set gets no intervals", () => {
  const short = { ...fourMin, durationMs: 60_000 };
  assert.equal(sprintRide(2, [tracks[0], short, tracks[3]]).tracks[1].intervals, null);
});

test("a template sprint song saves and loads with its intervals", () => {
  const built = sprintRide(2);
  const loaded = rideFromFile(rideToFile(built, "Mine"), 10);
  assert.deepEqual(loaded.tracks[1].intervals, built.tracks[1].intervals);
});

test("tempo holds a high cadence a notch above flat road for the whole song", () => {
  assert.deepEqual(targetsFor("tempo", 2, 10), { cadence: [95, 105], gearOffset: [1, 3], gear: [11, 13] });
  const plan = planPhases(7, "intervals");
  assert.ok(plan.includes("tempo") && plan.includes("sprint"), plan.join());
  assert.ok(planPhases(9, "mixed").includes("tempo"));
  const songs = Array.from({ length: 7 }, (_, i) => ({ ...fourMin, uri: `t${i}` }));
  const tempo = fallbackRide(songs, { style: "intervals" }).tracks.find((t) => t.phase === "tempo");
  assert.ok(tempo, "intervals style has a tempo song");
  assert.equal(tempo.label, "Tempo");
  assert.ok(!tempo.intervals);
  assert.match(tempo.cues[0].text, /95 to 105/);
  assert.ok(tempo.cues.some((c) => /^Halfway/.test(c.text)));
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

test("buildPrompt describes sprints as short efforts with recovery, and tempo as a held cadence", () => {
  const [system] = buildPrompt(tracks, {});
  assert.match(system.content, /sprint song is short efforts of 15 to 60 seconds/i);
  assert.match(system.content, /intervals/);
  assert.match(system.content, /tempo/i);
  assert.match(system.content, /95 to 105 RPM/);
});

test("RIDE_SCHEMA lets the AI pick tempo and give a sprint its intervals", () => {
  const item = RIDE_SCHEMA.schema.properties.tracks.items;
  assert.ok(item.properties.phase.enum.includes("tempo"));
  assert.ok(item.required.includes("intervals"));
  assert.deepEqual(item.properties.intervals.type, ["object", "null"]);
  assert.deepEqual(item.properties.intervals.required, ["startSec", "workSec", "restSec", "rounds"]);
  assert.equal(item.properties.intervals.additionalProperties, false);
});

test("normalizeRide keeps tempo and a sprint's intervals, and gives an AI sprint without them the template set", () => {
  const seg = (index, phase, intervals) => ({ index, phase, cadenceMin: 100, cadenceMax: 110, gearOffsetMin: 2, gearOffsetMax: 3, cues: [], intervals });
  const raw = { tracks: [seg(0, "tempo", null), seg(1, "sprint", { startSec: 20, workSec: 30, restSec: 45, rounds: 2 }), seg(2, "sprint")] };
  const ride = normalizeRide(raw, tracks, "ai", 10);
  assert.equal(ride.tracks[0].phase, "tempo");
  assert.equal(ride.tracks[0].intervals, null);
  assert.deepEqual(ride.tracks[1].intervals, { startSec: 20, workSec: 30, restSec: 45, rounds: 2 });
  assert.equal(ride.tracks[2].phase, "sprint");
  assert.deepEqual(ride.tracks[2].intervals, sprintIntervals(200, 2));
});

const aiSprint = (intervals, phase = "sprint", cues = []) => ({ tracks: [{ index: 0, phase, cadenceMin: 100, cadenceMax: 115, gearOffsetMin: 2, gearOffsetMax: 4, cues, intervals }] });
const aiIntervals = (intervals, phase, intensity = 2) => normalizeRide(aiSprint(intervals, phase), [fourMin], "ai", 10, intensity).tracks[0].intervals;

test("normalizeRide keeps AI intervals only on sprint songs", () => {
  assert.equal(aiIntervals({ startSec: 20, workSec: 30, restSec: 45, rounds: 2 }, "tempo"), null);
  assert.deepEqual(aiIntervals({ startSec: 20, workSec: 30, restSec: 45, rounds: 2 }), { startSec: 20, workSec: 30, restSec: 45, rounds: 2 });
});

test("normalizeRide caps AI rounds so the last sprint ends inside the song", () => {
  const iv = aiIntervals({ startSec: 20, workSec: 20, restSec: 40, rounds: 1e9 });
  assert.equal(iv.rounds, 4);
  assert.ok(iv.startSec + iv.rounds * 60 - 40 <= 240);
});

test("normalizeRide replaces unusable AI intervals with the template set for the intensity", () => {
  const template = { 2: sprintIntervals(240, 2), 3: sprintIntervals(240, 3) };
  assert.deepEqual(aiIntervals({ startSec: 20, workSec: 5, restSec: 40, rounds: 3 }), template[2]);
  assert.deepEqual(aiIntervals({ startSec: 20, workSec: 90, restSec: 40, rounds: 3 }), template[2]);
  assert.deepEqual(aiIntervals({ startSec: 20, workSec: 20, restSec: 5, rounds: 3 }), template[2]);
  assert.deepEqual(aiIntervals({ startSec: 900, workSec: 20, restSec: 40, rounds: 3 }), template[2]);
  assert.deepEqual(aiIntervals({ startSec: -5, workSec: 20, restSec: 40, rounds: 3 }), template[2]);
  assert.deepEqual(aiIntervals("lots"), template[2]);
  assert.deepEqual(aiIntervals(null), template[2]);
  assert.deepEqual(aiIntervals(null, "sprint", 3), template[3]);
});

test("a saved sprint without intervals still loads without them", () => {
  const ride = rideFromFile({ tracks: [{ ...aiSprint(undefined).tracks[0], uri: "spotify:track:x", durationMs: 240_000 }] }, 10);
  assert.equal(ride.tracks[0].intervals, null);
});

test("an AI Tabata keeps every Go cue even when a recover cue sits 10 seconds before it", () => {
  const cues = [{ atSec: 2, text: "Tabata." }];
  for (let k = 0; k < 8; k++) {
    cues.push({ atSec: 15 + k * 30, text: "Go!" });
    if (k < 7) cues.push({ atSec: 35 + k * 30, text: "Rest." });
  }
  const tabata = { startSec: 15, workSec: 20, restSec: 10, rounds: 8 };
  const track = normalizeRide(aiSprint(tabata, "sprint", cues), [{ ...fourMin, durationMs: 258_000 }], "ai", 10).tracks[0];
  assert.deepEqual(track.intervals, tabata);
  assert.deepEqual(track.cues.filter((c) => c.text === "Go!").map((c) => c.atSec), [15, 45, 75, 105, 135, 165, 195, 225]);
  assert.ok(track.cues.every((c, i) => !i || c.atSec - track.cues[i - 1].atSec >= 12));
});

test("buildPrompt cues only the sprints on short rests and lets sprint songs have one cue per sprint", () => {
  const [system] = buildPrompt(tracks, {});
  assert.match(system.content, /rest is under 20 seconds, cue only the sprints/);
  assert.match(system.content, /one cue per sprint/);
});

test("a template sprint song too short for a set gets plain sprint wording", () => {
  const short = sprintRide(2, [tracks[0], { ...fourMin, durationMs: 60_000 }, tracks[3]]).tracks[1];
  assert.match(short.cues[0].text, /^Sprint\b/);
  assert.doesNotMatch(short.cues[0].text, /burst|easy spinning|between/);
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

const minutes = (m) => m * 60_000;
const song = (uri, m) => ({ uri, name: "", artist: "", durationMs: minutes(m) });

test("trimToLength skips a song that would overshoot and keeps going through the list", () => {
  const songs = [song("a", 10), song("b", 10), song("c", 10), song("d", 3), song("long", 15), song("e", 7)];
  const picked = trimToLength(songs, 40);
  assert.deepEqual(picked.map((t) => t.uri), ["a", "b", "c", "d", "e"]);
  assert.equal(totalMs(picked), minutes(40));
});

function seeded(seed) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

function stopAtFirstMiss(tracks, target) {
  let total = 0;
  for (const [i, track] of tracks.entries()) {
    if (i && Math.abs(total + track.durationMs - target) >= Math.abs(total - target)) break;
    total += track.durationMs;
  }
  return total;
}

const longPlaylist = Array.from({ length: 40 }, (_, i) => song(`s${i}`, 2.5 + ((i * 7) % 11) * 0.5));

test("shuffle returns every song in a new order and leaves the playlist alone", () => {
  const before = longPlaylist.map((t) => t.uri);
  const mixed = shuffle(longPlaylist, seeded(7));
  assert.deepEqual(longPlaylist.map((t) => t.uri), before);
  assert.deepEqual(mixed.map((t) => t.uri).sort(), [...before].sort());
  assert.notDeepEqual(mixed.map((t) => t.uri), before);
});

test("two builds from the same long playlist pick different songs", () => {
  const first = trimToLength(shuffle(longPlaylist, seeded(1)), 40).map((t) => t.uri);
  const second = trimToLength(shuffle(longPlaylist, seeded(2)), 40).map((t) => t.uri);
  assert.notDeepEqual([...first].sort(), [...second].sort());
});

test("a shuffled build lands at least as close to the length as stopping at the first miss", () => {
  for (let seed = 1; seed <= 50; seed++) {
    for (const length of [30, 40, 45, 60]) {
      const mixed = shuffle(longPlaylist, seeded(seed));
      const target = minutes(length);
      const off = Math.abs(totalMs(trimToLength(mixed, length)) - target);
      assert.ok(off <= Math.abs(stopAtFirstMiss(mixed, target) - target), `seed ${seed}, ${length} min`);
    }
  }
});

test("whole playlist keeps every song, shuffled", () => {
  const picked = trimToLength(shuffle(longPlaylist, seeded(3)), 0);
  assert.equal(picked.length, longPlaylist.length);
  assert.deepEqual(picked.map((t) => t.uri).sort(), longPlaylist.map((t) => t.uri).sort());
  assert.notDeepEqual(picked.map((t) => t.uri), longPlaylist.map((t) => t.uri));
});

test("one long song drawn first doesn't set the ride length", () => {
  const mixed = shuffle([...longPlaylist, song("mix", 65)], seeded(7));
  assert.equal(mixed[0].uri, "mix");
  const picked = trimToLength(mixed, 30);
  assert.ok(!picked.some((t) => t.uri === "mix"));
  assert.ok(Math.abs(totalMs(picked) - minutes(30)) <= minutes(2.5));
});

test("trimToLength falls back to the one song closest to the length when every song is too long", () => {
  const picked = trimToLength([song("a", 90), song("b", 70), song("c", 120)], 30);
  assert.deepEqual(picked.map((t) => t.uri), ["b"]);  assert.deepEqual(trimToLength([], 30), []);
});

test("trimToLength returns everything for no length, and at least one song", () => {
  assert.equal(trimToLength(tracks, 0), tracks);
  assert.equal(trimToLength(tracks, 60).length, tracks.length);
  assert.deepEqual(trimToLength([{ uri: "x", durationMs: 600_000 }], 1).length, 1);
});

const climbSongs = [tracks[0], { uri: "h", name: "Hill", artist: "H", durationMs: 240_000 }, tracks[1], { uri: "k", name: "Hill two", artist: "K", durationMs: 200_000 }, tracks[3]];

test("template climbs reuse the same few seated and standing sentences on every song", () => {
  const ride = fallbackRide(climbSongs, { style: "hills", intensity: 2, baseGear: 10 });
  const climbs = ride.tracks.filter((t) => t.phase === "climb");
  assert.equal(climbs.length, 2);
  const body = (t) => t.cues.slice(1, -1).map((c) => c.text);
  assert.deepEqual(body(climbs[0]), body(climbs[1]));
  assert.ok(body(climbs[0]).every((text) => !/Hill|\d/.test(text)));
});

test("a template climb saves and loads with its standing sections", () => {
  const ride = fallbackRide(climbSongs, { style: "hills", intensity: 2, baseGear: 10 });
  const file = rideToFile(ride, "Hills");
  assert.deepEqual(file.tracks[1].standing, ride.tracks[1].standing);
  assert.equal(file.tracks[0].standing, undefined);
  const loaded = rideFromFile(JSON.parse(JSON.stringify({ ...file, tracks: file.tracks.map((t) => ({ ...t, uri: `spotify:track:${t.uri}` })) })), 10);
  assert.deepEqual(loaded.tracks[1].standing, ride.tracks[1].standing);
  assert.equal(loaded.tracks[0].standing, null);
});

test("a saved climb without standing sections loads without them", () => {
  const file = { tracks: [{ uri: "spotify:track:1", durationMs: 200_000, phase: "climb", cadenceMin: 60, cadenceMax: 75, gearOffsetMin: 5, gearOffsetMax: 8, cues: [] }] };
  assert.equal(rideFromFile(file, 10).tracks[0].standing, null);
});

const aiClimb = (standing, phase = "climb") => normalizeRide({ tracks: [{ index: 0, phase, cadenceMin: 60, cadenceMax: 75, gearOffsetMin: 5, gearOffsetMax: 8, cues: [], intervals: null, standing }] }, [fourMin], "ai", 10).tracks[0].standing;

test("normalizeRide keeps good AI standing sections, sorted and inside the song", () => {
  assert.deepEqual(aiClimb([{ startSec: 150, endSec: 300 }, { startSec: 60, endSec: 90 }]), [
    { startSec: 60, endSec: 90 },
    { startSec: 150, endSec: 240 },
  ]);
});

test("bad AI standing values degrade to a plain seated climb", () => {
  assert.deepEqual(aiClimb("stand a lot"), []);
  assert.deepEqual(aiClimb(null), []);
  assert.deepEqual(aiClimb(undefined), []);
  assert.deepEqual(aiClimb([null, 3, "x", { startSec: "60", endSec: 90 }, { startSec: 90, endSec: 60 }, { startSec: -10, endSec: 20 }, { startSec: 250, endSec: 260 }, { startSec: 30.5, endSec: 60 }]), []);
  assert.deepEqual(aiClimb([{ startSec: 60, endSec: 120 }, { startSec: 100, endSec: 150 }, { startSec: 200, endSec: 205 }]), [{ startSec: 60, endSec: 120 }]);
});

test("normalizeRide keeps standing sections only on climbs", () => {
  assert.equal(aiClimb([{ startSec: 60, endSec: 90 }], "endurance"), null);
  assert.equal(aiClimb([{ startSec: 60, endSec: 90 }], "sprint"), null);
});

test("RIDE_SCHEMA lets the AI mark standing sections", () => {
  const item = RIDE_SCHEMA.schema.properties.tracks.items;
  assert.ok(item.required.includes("standing"));
  assert.equal(item.properties.standing.type, "array");
  assert.deepEqual(item.properties.standing.items.required, ["startSec", "endSec"]);
  assert.equal(item.properties.standing.items.additionalProperties, false);
});

test("buildPrompt describes climbs as seated and standing sections with cadence falling as the gear rises", () => {
  const [system] = buildPrompt(tracks, {});
  assert.match(system.content, /seated and standing/i);
  assert.match(system.content, /standing sections/i);
  assert.match(system.content, /cadence comes down as the gear goes up/i);
  assert.match(system.content, /never below 50/i);
});

test("an AI climb keeps the cues that start and end a standing section", () => {
  const cues = [
    { atSec: 2, text: "Climb. Flat road plus five, seated." },
    { atSec: 52, text: "Hips back, heavy legs." },
    { atSec: 60, text: "Bump one and stand. Hips over the pedals." },
    { atSec: 112, text: "Light hands." },
    { atSec: 120, text: "Sit, keep the gear on." },
  ];
  const raw = { tracks: [{ index: 0, phase: "climb", cadenceMin: 60, cadenceMax: 75, gearOffsetMin: 5, gearOffsetMax: 8, cues, intervals: null, standing: [{ startSec: 60, endSec: 120 }] }] };
  const track = normalizeRide(raw, [fourMin], "ai", 10).tracks[0];
  assert.deepEqual(track.cues.map((c) => c.atSec), [2, 60, 120]);
  assert.deepEqual(gearSteps(track, 10).map((s) => [s.atSec, s.gear]), [[0, 15], [60, 16]]);
});

test("spaceCues protects cues within a second of a standing start or end", () => {
  const cues = [{ atSec: 50, text: "a" }, { atSec: 59, text: "stand" }, { atSec: 100, text: "b" }, { atSec: 111, text: "sit" }];
  assert.deepEqual(spaceCues(cues, 200, null, [{ startSec: 60, endSec: 110 }]).map((c) => c.text), ["stand", "sit"]);
  assert.deepEqual(spaceCues(cues, 200).map((c) => c.text), ["a", "b"]);
});

test("a template climb too short for its sections is a plain seated climb", () => {
  const ride = fallbackRide([tracks[0], { uri: "s", name: "Short", artist: "S", durationMs: 60_000 }, tracks[1]], { style: "hills", intensity: 2, baseGear: 10 });
  const short = ride.tracks[1];
  assert.equal(short.phase, "climb");
  assert.deepEqual(short.standing, []);
  assert.ok(short.cues.every((c) => !/\b(stand|sit)\b/i.test(c.text)));
  assert.ok(short.cues.some((c) => /^Bump one\./.test(c.text)));
  assert.match(short.cues.at(-1).text, /Next up/);
  short.cues.slice(1).forEach((c, i) => assert.ok(c.atSec - short.cues[i].atSec >= 12));
});

function fakeStorage(setItem) {
  const data = new Map();
  return { getItem: (k) => data.get(k) ?? null, setItem: setItem ?? ((k, v) => data.set(k, v)) };
}

test("the last open ride comes back exactly as it was built", () => {
  const storage = fakeStorage();
  const ride = fallbackRide(climbSongs, { style: "mixed", intensity: 3, baseGear: 12 });
  keepLastRide(storage, ride);
  assert.deepEqual(lastRide(storage), ride);
  const newer = fallbackRide(climbSongs, { style: "hills" });
  keepLastRide(storage, newer);
  assert.equal(lastRide(storage).title, newer.title);
});

test("lastRide gives nothing when there is no usable ride", () => {
  assert.equal(lastRide(fakeStorage()), null);
  for (const bad of ["{", "null", "{}", '{"tracks":[]}', '{"tracks":[{"uri":"a"}]}']) {
    assert.equal(lastRide({ getItem: () => bad }), null, bad);
  }
});

test("a full browser storage doesn't stop a ride from opening", () => {
  const full = fakeStorage(() => {
    throw new Error("QuotaExceededError");
  });
  assert.doesNotThrow(() => keepLastRide(full, fallbackRide(climbSongs)));
});
