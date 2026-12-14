import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fallbackRide, rideFromFile, rideToFile } from "../public/ride.js";
import { saveClass, slugify } from "../rides-store.mjs";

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

test("slugify makes a safe file name", () => {
  assert.equal(slugify("Süp Szn / 40 min!"), "s-p-szn-40-min");
  assert.equal(slugify("../.."), "ride");
});
