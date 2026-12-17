import { test } from "node:test";
import assert from "node:assert/strict";
import { cueKey, cueTexts, recordInBatches, recordedFile } from "../public/voice.js";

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

test("recordInBatches sends lines a few at a time and reports real progress", async () => {
  const sent = [];
  const progress = [];
  const texts = Array.from({ length: 14 }, (_, i) => `Line ${i}`);
  await recordInBatches(texts, { post: async (batch) => sent.push(batch), onProgress: (done, total) => progress.push([done, total]) });
  assert.deepEqual(sent.map((b) => b.length), [6, 6, 2]);
  assert.deepEqual(sent.flat(), texts);
  assert.deepEqual(progress, [[0, 14], [6, 14], [12, 14], [14, 14]]);
});

test("recordInBatches stops at the first failure instead of spending more", async () => {
  let calls = 0;
  const post = async () => {
    calls += 1;
    if (calls === 2) throw new Error("quota");
  };
  await assert.rejects(recordInBatches(Array(20).fill("x"), { post, onProgress: () => {} }), /quota/);
  assert.equal(calls, 2);
});
