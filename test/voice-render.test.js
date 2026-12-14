import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cueKey } from "../public/voice.js";
import { missingTexts, recordCues, voiceEnv } from "../voice-render.mjs";

test("voiceEnv needs both the key and a voice", () => {
  assert.equal(voiceEnv({ ELEVENLABS_API_KEY: "k" }), null);
  assert.deepEqual(voiceEnv({ ELEVENLABS_API_KEY: " k ", VOICE_ID: "v" }), { key: "k", voiceId: "v", model: "eleven_multilingual_v2" });
});

test("missingTexts skips recorded, blank and repeated lines", () => {
  const manifest = { voiceId: "v", model: "m", files: { [cueKey("Old", "v", "m")]: "x.mp3" } };
  assert.deepEqual(missingTexts(manifest, ["Old", " New ", "New", ""]), ["New"]);
});

test("recordCues records only new lines, keeps old ones and saves the manifest", async () => {
  const dir = mkdtempSync(join(tmpdir(), "voice-"));
  const old = cueKey("Old", "v", "m");
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({ voiceId: "v", model: "m", files: { [old]: `${old}.mp3` } }));
  const asked = [];
  const fetchImpl = async (url, init) => {
    asked.push(JSON.parse(init.body).text);
    assert.equal(init.headers["xi-api-key"], "k");
    return new Response(new Uint8Array([1, 2, 3]));
  };
  const { manifest, recorded } = await recordCues(["Old", "One", "Two", "One"], { key: "k", voiceId: "v", model: "m", dir, fetchImpl });
  assert.equal(recorded, 2);
  assert.deepEqual(asked.sort(), ["One", "Two"]);
  assert.equal(Object.keys(manifest.files).length, 3);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")), manifest);
  assert.deepEqual([...readFileSync(join(dir, `${cueKey("One", "v", "m")}.mp3`))], [1, 2, 3]);
});

test("recordCues stops on an ElevenLabs error", async () => {
  const dir = mkdtempSync(join(tmpdir(), "voice-"));
  const fetchImpl = async () => new Response("quota", { status: 401 });
  await assert.rejects(recordCues(["A"], { key: "k", voiceId: "v", model: "m", dir, fetchImpl }), /ElevenLabs 401: quota/);
});
