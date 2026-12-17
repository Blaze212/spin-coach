import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fallbackRide, normalizeRide, rideFromFile, rideToFile } from "../public/ride.js";
import { rideRecord } from "../public/history.js";
import { renameClass, saveClass, saveRideRecord, slugify, updateClass } from "../rides-store.mjs";

const songs = [1, 2, 3, 4, 5].map((n) => ({ uri: `spotify:track:${n}`, name: `Song ${n}`, artist: "A", durationMs: 200_000 + n * 1000 }));

function tempRides() {
  const dir = mkdtempSync(join(tmpdir(), "rides-"));
  writeFileSync(join(dir, "index.json"), JSON.stringify([{ file: "old.json", title: "Old", minutes: 50 }]));
  return dir;
}

test("rideToFile round-trips a built ride through the saved-class loader", () => {
  const built = fallbackRide(songs, { style: "mixed", intensity: 2, baseGear: 10 });
  const loaded = rideFromFile(rideToFile(built, "Mine"), 10);
  assert.equal(loaded.title, "Mine");
  loaded.tracks.forEach((t, i) => {
    assert.deepEqual(t.cues, built.tracks[i].cues);
    assert.deepEqual(t.cadence, built.tracks[i].cadence);
    assert.deepEqual(t.gear, built.tracks[i].gear);
    assert.equal(t.phase, built.tracks[i].phase);
  });
});

test("saveClass writes the file and puts it at the top of the list", () => {
  const dir = tempRides();
  const file = rideToFile(fallbackRide(songs), "Mixed ride, 17 min");
  const entry = saveClass(file, { dir, today: "2026-12-14" });
  assert.deepEqual(entry, { file: "2026-12-14-mixed-ride-17-min.json", title: "Mixed ride, 17 min", minutes: 17 });
  const index = JSON.parse(readFileSync(join(dir, "index.json"), "utf8"));
  assert.deepEqual(index.map((r) => r.file), [entry.file, "old.json"]);
  assert.equal(JSON.parse(readFileSync(join(dir, entry.file), "utf8")).tracks.length, 5);
  assert.equal(saveClass(file, { dir, today: "2026-12-14" }).file, "2026-12-14-mixed-ride-17-min-2.json");
});

test("saveClass refuses rides with no name or without Spotify songs", () => {
  const dir = tempRides();
  assert.throws(() => saveClass(rideToFile(fallbackRide(songs), "  "), { dir }), /name/);
  const demo = songs.map((s) => ({ ...s, uri: "demo:1" }));
  assert.throws(() => saveClass(rideToFile(fallbackRide(demo), "Demo"), { dir }), /Spotify/);
});

test("renameClass changes the name in the file and the list, and keeps the file", () => {
  const dir = tempRides();
  const { file } = saveClass(rideToFile(fallbackRide(songs), "Mixed ride"), { dir, today: "2026-12-14" });
  assert.deepEqual(renameClass({ file, title: " Leg day " }, { dir }), { file, title: "Leg day", minutes: 17 });
  const index = JSON.parse(readFileSync(join(dir, "index.json"), "utf8"));
  assert.deepEqual(index.map((r) => r.title), ["Leg day", "Old"]);
  const saved = JSON.parse(readFileSync(join(dir, file), "utf8"));
  assert.equal(saved.title, "Leg day");
  assert.equal(saved.tracks.length, 5);
});

test("renameClass only touches classes on the list", () => {
  const dir = tempRides();
  for (const file of ["../index.json", "index.json", "nope.json", undefined]) assert.throws(() => renameClass({ file, title: "X" }, { dir }), /saved class/);
  const { file } = saveClass(rideToFile(fallbackRide(songs), "Mixed ride"), { dir });
  assert.throws(() => renameClass({ file, title: " " }, { dir }), /name/);
});

test("renameClass never damages a class file it can't read", () => {
  const dir = tempRides();
  writeFileSync(join(dir, "old.json"), '{ "title": "Old", "tracks": [ typo');
  assert.throws(() => renameClass({ file: "old.json", title: "New" }, { dir }), /can't be read/);
  assert.match(readFileSync(join(dir, "old.json"), "utf8"), /typo/);
  assert.match(readFileSync(join(dir, "index.json"), "utf8"), /"Old"/);
});

test("updateClass replaces a class in place and keeps its spot in the list", () => {
  const dir = tempRides();
  const { file } = saveClass(rideToFile(fallbackRide(songs), "Mixed ride"), { dir, today: "2026-12-14" });
  saveClass(rideToFile(fallbackRide(songs), "Newer"), { dir, today: "2026-12-15" });
  const ride = rideToFile(fallbackRide(songs.slice(0, 2)), " Short one ");
  assert.deepEqual(updateClass({ file, ride }, { dir }), { file, title: "Short one", minutes: 7 });
  const index = JSON.parse(readFileSync(join(dir, "index.json"), "utf8"));
  assert.deepEqual(index.map((r) => r.title), ["Newer", "Short one", "Old"]);
  const saved = JSON.parse(readFileSync(join(dir, file), "utf8"));
  assert.equal(saved.title, "Short one");
  assert.equal(saved.tracks.length, 2);
});

test("updateClass refuses bad input and leaves the old class alone", () => {
  const dir = tempRides();
  const ride = rideToFile(fallbackRide(songs), "Mixed ride");
  const { file } = saveClass(ride, { dir });
  const before = readFileSync(join(dir, file), "utf8");
  const listed = readFileSync(join(dir, "index.json"), "utf8");
  for (const other of ["../index.json", "index.json", "nope.json", undefined]) assert.throws(() => updateClass({ file: other, ride }, { dir }), /saved class/);
  const demo = rideToFile(fallbackRide(songs.map((s) => ({ ...s, uri: "demo:1" }))), "Demo");
  assert.throws(() => updateClass({ file, ride: demo }, { dir }), /Spotify/);
  assert.throws(() => updateClass({ file, ride: { ...ride, tracks: [] } }, { dir }), /no songs/);
  assert.throws(() => updateClass({ file, ride: { ...ride, title: " " } }, { dir }), /name/);
  assert.throws(() => updateClass({ file }, { dir }), /name/);
  assert.equal(readFileSync(join(dir, file), "utf8"), before);
  assert.equal(readFileSync(join(dir, "index.json"), "utf8"), listed);
});

test("slugify makes a safe file name", () => {
  assert.equal(slugify("Süp Szn / 40 min!"), "s-p-szn-40-min");
  assert.equal(slugify("../.."), "ride");
});

function finished(startedAt, { title = "Mixed ride", samples = 3 } = {}) {
  return {
    id: String(startedAt),
    title,
    startedAt,
    ftp: 200,
    baseGear: 10,
    tracks: [{ name: "A", artist: "B", phase: "climb", label: "Hill", durationMs: 200_000, cadence: [60, 70], gear: [15, 18], intervals: null, steps: [] }],
    distanceUnit: "mi",
    samples: Array.from({ length: samples }, (_, i) => ({ t: i * 1000, i: 0, s: i, g: 15, c: 65, p: 210, h: 140, d: i / 100 })),
  };
}

function historyDir() {
  return join(mkdtempSync(join(tmpdir(), "history-")), "history");
}

test("saveRideRecord writes one file per finished ride and lists them newest first", () => {
  const dir = historyDir();
  saveRideRecord(finished(1000), { dir });
  const entry = saveRideRecord(finished(2000, { title: "Hills" }), { dir });
  assert.deepEqual(entry, { id: "2000", file: "2000.json", title: "Hills", startedAt: 2000 });
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "2000.json"), "utf8")), finished(2000, { title: "Hills" }));
  const index = JSON.parse(readFileSync(join(dir, "index.json"), "utf8"));
  assert.deepEqual(index.map((r) => r.id), ["2000", "1000"]);
});

test("saveRideRecord overwrites a ride saved twice instead of adding a second file", () => {
  const dir = historyDir();
  saveRideRecord(finished(1000, { samples: 1 }), { dir });
  saveRideRecord(finished(1000, { samples: 5 }), { dir });
  assert.deepEqual(readdirSync(dir).sort(), ["1000.json", "index.json"]);
  assert.equal(JSON.parse(readFileSync(join(dir, "1000.json"), "utf8")).samples.length, 5);
  assert.equal(JSON.parse(readFileSync(join(dir, "index.json"), "utf8")).length, 1);
});

test("saveRideRecord refuses anything that isn't a finished ride record", () => {
  const dir = historyDir();
  const bad = [
    null,
    [],
    "ride",
    { ...finished(1000), id: "999" },
    { ...finished(1000), id: 1000 },
    { ...finished(1000), startedAt: "1000" },
    { ...finished(1000), title: 5 },
    { ...finished(1000), tracks: [] },
    { ...finished(1000), tracks: [{ name: "A" }] },
    { ...finished(1000), samples: "lots" },
    { ...finished(1000), samples: [{ p: 200 }] },
  ];
  for (const rec of bad) assert.throws(() => saveRideRecord(rec, { dir }), /ride record/, JSON.stringify(rec)?.slice(0, 60));
  assert.equal(existsSync(join(dir, "index.json")), false);
});

test("saveRideRecord never writes outside the history folder", () => {
  const dir = historyDir();
  for (const id of ["../1000", "1000/../../x", "..", "1e3", ""]) {
    assert.throws(() => saveRideRecord({ ...finished(1000), id }, { dir }), /ride record/, id);
  }
  assert.throws(() => saveRideRecord({ ...finished(-5), id: "-5" }, { dir }), /ride record/);
  assert.deepEqual(readdirSync(join(dir, "..")), []);
});

test("saveRideRecord copes with an hour of one-second samples", () => {
  const dir = historyDir();
  const rec = finished(1000, { samples: 3600 });
  saveRideRecord(rec, { dir });
  assert.equal(JSON.parse(readFileSync(join(dir, "1000.json"), "utf8")).samples.length, 3600);
});

test("saveRideRecord rebuilds a broken index from the ride files instead of failing", () => {
  const dir = historyDir();
  saveRideRecord(finished(1000), { dir });
  saveRideRecord(finished(2000), { dir });
  writeFileSync(join(dir, "index.json"), "[{ half written");
  writeFileSync(join(dir, "junk.json"), "not json");
  saveRideRecord(finished(3000), { dir });
  const index = JSON.parse(readFileSync(join(dir, "index.json"), "utf8"));
  assert.deepEqual(index.map((r) => r.id), ["3000", "2000", "1000"]);
  assert.deepEqual(index[1], { id: "2000", file: "2000.json", title: "Mixed ride", startedAt: 2000 });
});

test("saveRideRecord leaves no temp files behind", () => {
  const dir = historyDir();
  saveRideRecord(finished(1000), { dir });
  saveRideRecord(finished(1000, { samples: 9 }), { dir });
  assert.deepEqual(readdirSync(dir).sort(), ["1000.json", "index.json"]);
});

test("finished ride files stay out of git", () => {
  const ignored = readFileSync(new URL("../.gitignore", import.meta.url), "utf8").split("\n");
  assert.ok(ignored.includes("public/history/"));
});

test("every ride record the app produces can be saved to a file", () => {
  const dir = historyDir();
  const rides = [
    fallbackRide(songs),
    normalizeRide({}, songs),
    rideFromFile(rideToFile(fallbackRide(songs), "Mine")),
    fallbackRide(songs.map((s) => ({ ...s, uri: "demo:1" }))),
  ];
  rides.forEach((ride, n) => {
    const startedAt = 1765700000000 + n;
    const rec = rideRecord(ride, { ftp: 200, baseGear: 10, startedAt, steps: ride.tracks.map(() => []) });
    const stored = JSON.parse(JSON.stringify(rec));
    assert.doesNotThrow(() => saveRideRecord(stored, { dir }), ride.title);
    stored.samples.push({ t: 1234.5, i: 0, s: 1, g: null, c: null, p: null, h: null, d: null });
    assert.doesNotThrow(() => saveRideRecord(stored, { dir }), `${ride.title} with samples`);
  });
});

test("a saved ride keeps the flat road gear its lines were written for", () => {
  const built = fallbackRide(songs, { style: "intervals", baseGear: 11 });
  const loaded = rideFromFile(JSON.parse(JSON.stringify(rideToFile(built, "Mine"))), 9);
  assert.equal(loaded.baseGear, 11);
  assert.deepEqual(loaded.tracks.map((t) => t.gear), built.tracks.map((t) => t.gear));
  assert.equal(rideFromFile({ ...rideToFile(built), baseGear: undefined }, 9).baseGear, 9);
  assert.equal(rideFromFile({ ...rideToFile(built), baseGear: "11" }, 9).baseGear, 9);
});
