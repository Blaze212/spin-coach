import { test } from "node:test";
import assert from "node:assert/strict";
import { cueKey, cueTexts, recordedFile } from "../public/voice.js";

test("cueKey is stable and changes with voice, model or wording", () => {
  const k = cueKey("Bump.", "v1", "m1");
  assert.match(k, /^[0-9a-f]{8}$/);
  assert.equal(cueKey(" Bump. ", "v1", "m1"), k);
  assert.notEqual(cueKey("Bump.", "v2", "m1"), k);
  assert.notEqual(cueKey("Bump.", "v1", "m2"), k);
  assert.notEqual(cueKey("Bump!", "v1", "m1"), k);
});

test("recordedFile finds a cue recorded with the manifest's voice", () => {
  const manifest = { voiceId: "v1", model: "m1", files: { [cueKey("Bump.", "v1", "m1")]: "abc.mp3" } };
  assert.equal(recordedFile(manifest, "Bump."), "abc.mp3");
  assert.equal(recordedFile(manifest, "Drop three."), null);
  assert.equal(recordedFile(null, "Bump."), null);
  assert.equal(recordedFile({ files: {} }, "Bump."), null);
});

test("cueTexts lists each spoken line once across rides", () => {
  const ride = { tracks: [{ cues: [{ text: "Bump." }, { text: "Bump. " }] }, { cues: [{ text: "Go!" }] }] };
  assert.deepEqual(cueTexts([ride, ride]), ["Bump.", "Go!"]);
});
