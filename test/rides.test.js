import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { rideFromFile } from "../public/ride.js";

const dir = new URL("../public/rides/", import.meta.url);
const index = JSON.parse(readFileSync(new URL("index.json", dir), "utf8"));

for (const entry of index) {
  test(`saved ride ${entry.file} loads with every cue intact`, () => {
    const file = JSON.parse(readFileSync(new URL(entry.file, dir), "utf8"));
    const ride = rideFromFile(file, 10);
    assert.equal(ride.tracks.length, file.tracks.length);
    ride.tracks.forEach((t, i) => {
      assert.equal(t.cues.length, file.tracks[i].cues.length, `${t.name} lost cues to spacing or length`);
      assert.ok(t.uri.startsWith("spotify:track:"), t.name);
    });
    const minutes = Math.round(ride.tracks.reduce((s, t) => s + t.durationMs, 0) / 60000);
    assert.equal(minutes, entry.minutes);
  });
}
