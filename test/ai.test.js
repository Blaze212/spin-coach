import { test } from "node:test";
import assert from "node:assert/strict";
import { generateRide, writeSongs } from "../public/ai.js";

const tracks = [{ uri: "a", name: "One", artist: "X", durationMs: 120_000 }];

async function failWith(status, apiKey) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    if (url === "coach-voice.md") return new Response("guide");
    calls.push({ url, init });
    return new Response('{"error":{"message":"Missing Authentication header","code":401}}', { status });
  };
  try {
    await generateRide(tracks, {}, { apiKey, model: "m" });
  } catch (err) {
    return { err, calls };
  } finally {
    globalThis.fetch = real;
  }
  throw new Error("expected a failure");
}

test("a rejected pasted key says to fix the pasted key", async () => {
  const { err, calls } = await failWith(401, "sk-or-bad");
  assert.match(err.message, /key pasted in this page/);
  assert.match(calls[0].url, /^https:\/\/openrouter\.ai/);
});

test("a rejected .env key says to fix .env, and goes through the local proxy", async () => {
  const { err, calls } = await failWith(401, "");
  assert.match(err.message, /OPENROUTER_API_KEY in \.env/);
  assert.equal(calls[0].url, "/api/openrouter");
  assert.equal(calls[0].init.headers.Authorization, undefined);
});

test("other failures keep OpenRouter's status and message", async () => {
  const { err } = await failWith(500, "sk-or-x");
  assert.match(err.message, /^OpenRouter 500:/);
});

const plan = [1, 2, 3].map((n) => ({ uri: `spotify:track:${n}`, name: `Song ${n}`, artist: "X", durationMs: 200_000 }));
const phases = ["warmup", "tempo", "climb"];
const seg = (index, phase) => ({ index, phase, cadenceMin: 96, cadenceMax: 104, gearOffsetMin: 1, gearOffsetMax: 3, intervals: null, standing: [], cues: [{ atSec: 2, text: `Line for ${index}. Flat road plus one.` }] });

async function writeWith(reply, opts = {}) {
  const real = globalThis.fetch;
  let sent = null;
  globalThis.fetch = async (url, init) => {
    if (url === "coach-voice.md") return new Response("guide");
    sent = JSON.parse(init.body);
    return Response.json({ model: "m", choices: [{ message: { content: JSON.stringify(reply) } }] });
  };
  try {
    return { written: await writeSongs(plan, { phases, write: [1, 2], baseGear: 10, ...opts }, { apiKey: "", model: "m" }), sent };
  } finally {
    globalThis.fetch = real;
  }
}

test("writeSongs shows the whole plan but asks only for the songs that changed", async () => {
  const { sent } = await writeWith({ title: "", summary: "", tracks: [] }, { notes: "sore knee" });
  const [system, user] = sent.messages.map((m) => m.content);
  assert.match(user, /0\. "Song 1" by X \(200s\), warmup\n1\. "Song 2" by X \(200s\), tempo\n2\. "Song 3"/);
  assert.match(user, /Write only these songs: 1, 2\./);
  assert.match(user, /sore knee/);
  assert.match(system, /already chose each song's type/);
  assert.doesNotMatch(system, /Assign each a phase|first song is a warm up/);
});

test("writeSongs returns checked songs by their place in the class", async () => {
  const { written } = await writeWith({ title: "", summary: "", tracks: [seg(1, "tempo"), seg(2, "climb")] });
  assert.deepEqual([...written.keys()], [1, 2]);
  assert.equal(written.get(1).uri, "spotify:track:2");
  assert.deepEqual(written.get(1).gear, [11, 13]);
  assert.equal(written.get(1).cues[0].text, "Line for 1. Flat road plus one.");
});

test("writeSongs drops songs the AI wasn't asked for, skipped, or gave another type", async () => {
  const { written } = await writeWith({ title: "", summary: "", tracks: [seg(0, "warmup"), seg(1, "recovery")] });
  assert.deepEqual([...written.keys()], []);
  const { written: none } = await writeWith({});
  assert.equal(none.size, 0);
});

test("writeSongs survives malformed AI output and leaves those songs to the templates", async () => {
  const bad = [null, "x", { ...seg(1, "tempo"), cues: null }, { ...seg(1, "tempo"), gearOffsetMin: "low" }, { ...seg(2, "climb"), cadenceMax: null }];
  for (const tracks of [...bad.map((t) => [t]), bad, "nope", { 0: 1 }]) {
    const { written } = await writeWith({ tracks });
    assert.equal(written.size, 0, JSON.stringify(tracks));
  }
  const { written } = await writeWith({ tracks: [{ ...seg(1, "tempo"), cues: [null, { atSec: "x", text: "No time." }, { atSec: 2, text: "Quick feet. Flat road plus two." }] }] });
  assert.equal(written.get(1).cues[0].text, "Quick feet. Flat road plus two.");
  assert.doesNotMatch(JSON.stringify(written.get(1)), /NaN|No time/);
});
