import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { LIBRARY_FILE, saveLibrary } from "../library-store.mjs";

const song = { uri: "spotify:track:1", name: "One", artist: "X", album: "Y", year: 2001, durationMs: 200_000 };
const tempFile = () => join(mkdtempSync(join(tmpdir(), "library-")), "spin-coach-library.json");

test("saveLibrary writes only the fields search and the editor need", () => {
  const file = tempFile();
  const out = saveLibrary({ exportedAt: "2026-12-16T00:00:00.000Z", playlists: ["Private list"], tracks: [{ ...song, sources: ["Private list"] }] }, { file });
  assert.deepEqual(out, { songs: 1 });
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { exportedAt: "2026-12-16T00:00:00.000Z", tracks: [song] });
});

test("saveLibrary skips songs it can't play and repeats of the same song", () => {
  const file = tempFile();
  const tracks = [song, song, null, { ...song, uri: "spotify:episode:2" }, { ...song, uri: "spotify:track:3", durationMs: 0 }, { ...song, uri: "spotify:track:4", name: "" }];
  assert.deepEqual(saveLibrary({ tracks }, { file }), { songs: 1 });
});

test("saveLibrary refuses a file with no songs and keeps the old one", () => {
  const file = tempFile();
  saveLibrary({ tracks: [song] }, { file });
  for (const bad of [null, [], {}, { tracks: "x" }, { tracks: [] }, { tracks: [{ uri: "demo:1" }] }]) {
    assert.throws(() => saveLibrary(bad, { file }), /no Spotify songs/);
  }
  assert.equal(JSON.parse(readFileSync(file, "utf8")).tracks.length, 1);
  assert.deepEqual(readdirSync(join(file, "..")), [basename(file)]);
});

test("the library stays out of git, because the repo is public", () => {
  const ignored = readFileSync(new URL("../.gitignore", import.meta.url), "utf8").split("\n");
  assert.ok(ignored.includes("spin-coach-library*.json"));
  assert.match(basename(LIBRARY_FILE), /^spin-coach-library.*\.json$/);
  assert.ok(existsSync(join(LIBRARY_FILE, "..", "index.html")));
});
