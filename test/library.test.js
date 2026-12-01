import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeLibrary, toTrack } from "../public/spotify.js";
import { rideFromFile } from "../public/ride.js";

const apiTrack = {
  type: "track",
  uri: "spotify:track:1",
  name: "Lose Yourself",
  artists: [{ name: "Eminem" }],
  album: { name: "8 Mile", release_date: "2002-10-28" },
  duration_ms: 326000,
  is_local: false,
};

test("toTrack keeps what curation needs and drops local files and episodes", () => {
  assert.deepEqual(toTrack(apiTrack), {
    uri: "spotify:track:1",
    name: "Lose Yourself",
    artist: "Eminem",
    album: "8 Mile",
    year: 2002,
    durationMs: 326000,
  });
  assert.equal(toTrack({ ...apiTrack, is_local: true }), null);
  assert.equal(toTrack({ ...apiTrack, type: "episode" }), null);
  assert.equal(toTrack(null), null);
});

test("mergeLibrary dedupes songs and remembers every list they came from", () => {
  const a = { uri: "u1", name: "A" };
  const b = { uri: "u2", name: "B" };
  const merged = mergeLibrary([
    { source: "Liked Songs", tracks: [a, b] },
    { source: "Gym", tracks: [a] },
    { source: "Gym", tracks: [a] },
  ]);
  assert.equal(merged.length, 2);
  assert.deepEqual(merged[0].sources, ["Liked Songs", "Gym"]);
  assert.deepEqual(merged[1].sources, ["Liked Songs"]);
});

const file = {
  title: "Saturday Mixed",
  summary: "Test",
  tracks: [
    {
      uri: "spotify:track:1",
      name: "One",
      artist: "X",
      durationMs: 200000,
      phase: "climb",
      label: "Staircase climb",
      cadenceMin: 60,
      cadenceMax: 70,
      gearOffsetMin: 6,
      gearOffsetMax: 14,
      cues: [{ atSec: 2, text: "Go" }],
    },
    { uri: "spotify:track:2", name: "Two", artist: "Y", durationMs: 180000, phase: "recovery", cadenceMin: 80, cadenceMax: 90, gearOffsetMin: -3, gearOffsetMax: -1, cues: [] },
    { uri: "bad", durationMs: 0 },
  ],
};

test("rideFromFile applies the rider's flat road gear and keeps activity labels", () => {
  const ride = rideFromFile(file, 11);
  assert.equal(ride.source, "curated");
  assert.equal(ride.tracks.length, 2);
  assert.equal(ride.tracks[0].label, "Staircase climb");
  assert.deepEqual(ride.tracks[0].gear, [17, 24]);
  assert.equal(ride.tracks[1].label, "Recovery");
  assert.deepEqual(ride.tracks[1].gear, [8, 10]);
});

test("rideFromFile rejects a file with no playable songs", () => {
  assert.throws(() => rideFromFile({ tracks: [] }), /no songs/);
});
