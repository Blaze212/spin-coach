import { test } from "node:test";
import assert from "node:assert/strict";
import { searchSongs } from "../public/songs.js";

const song = (n, name, artist, album) => ({ uri: `spotify:track:${n}`, name, artist, album, durationMs: 200_000 });
const songs = [
  song(1, "Halo", "Beyoncé", "I Am"),
  song(2, "Crazy in Love", "Beyoncé, JAY-Z", "Dangerously in Love"),
  song(3, "Love Story", "Taylor Swift", "Fearless"),
  song(4, "Glove Box", "Nobody", "Parts"),
  song(5, "Parts", "Somebody", "Halo Days"),
];
const names = (q) => searchSongs(songs, q).map((s) => s.name);

test("searchSongs matches title, artist or album, ignoring case and accents", () => {
  assert.deepEqual(names("BEYONCE"), ["Halo", "Crazy in Love"]);
  assert.deepEqual(names("fearless"), ["Love Story"]);
  assert.deepEqual(names("zzz"), []);
});

test("every word has to match, in any field and any order", () => {
  assert.deepEqual(names("love beyonce"), ["Crazy in Love"]);
  assert.deepEqual(names("swift love"), ["Love Story"]);
  assert.deepEqual(names("swift halo"), []);
});

test("titles that start with what was typed come first, then other titles, then artist and album", () => {
  assert.deepEqual(names("love"), ["Love Story", "Crazy in Love", "Glove Box"]);
  assert.deepEqual(names("halo"), ["Halo", "Parts"]);
  assert.deepEqual(names("parts"), ["Parts", "Glove Box"]);
});

test("an artist typed in full comes before words scattered across fields", () => {
  const mixed = [song(1, "One Fine Day", "Fiddler's Green", "Heyday"), song(2, "Minority", "Green Day", "Warning")];
  assert.deepEqual(searchSongs(mixed, "green day").map((s) => s.name), ["Minority", "One Fine Day"]);
});

test("an empty search lists nothing", () => {
  assert.deepEqual(names("  "), []);
});

test("searchSongs copes with songs that have no album", () => {
  assert.equal(searchSongs([{ uri: "u", name: "Solo", artist: "X", durationMs: 1 }], "solo").length, 1);
});
