import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { generateRide } from "../public/ai.js";
import { NUDGES, SETTLE_MS, emptyNudgeState, nextNudge } from "../public/nudges.js";
import { PHASES, STYLES, buildPrompt, fallbackRide } from "../public/ride.js";
import { gearSteps } from "../public/targets.js";

const guide = readFileSync(new URL("../public/coach-voice.md", import.meta.url), "utf8");
const songs = Array.from({ length: 9 }, (_, i) => ({ uri: `s${i}`, name: `Song ${i}`, artist: "A", durationMs: i === 3 ? 60_000 : 240_000 }));
const rides = Object.keys(STYLES).flatMap((style) => [1, 2, 3].map((intensity) => fallbackRide(songs, { style, intensity, baseGear: 10 })));
const templateLines = [...new Set(rides.flatMap((r) => r.tracks.flatMap((t) => t.cues.map((c) => c.text))))];
const nudgeLines = Object.values(NUDGES).flatMap((lines) => lines.map((say) => say(15)));

test("the built-in lines follow the coach voice guide", () => {
  for (const line of [...templateLines, ...nudgeLines]) {
    assert.ok(line.split(/\s+/).length <= 20, `too long: ${line}`);
    assert.doesNotMatch(line, /\brpm\b|\bcadence\b/i, line);
    assert.doesNotMatch(line, /[–—#()]|\p{Extended_Pictographic}/u, line);
  }
});

test("every heads-up says next, so it never moves the gear target early", () => {
  for (const t of rides.flatMap((r) => r.tracks.slice(0, -1))) assert.match(t.cues.at(-1).text, /\bnext\b/i);
});

test("only an opener or a bump moves the gear target", () => {
  for (const t of rides.flatMap((r) => r.tracks)) {
    const steps = gearSteps(t, 10);
    assert.equal(steps[0].gear, t.gear[0], t.cues[0].text);
    assert.equal(steps[0].called, true, t.cues[0].text);
    if (t.phase !== "climb") assert.equal(steps.length, 1, t.phase);
  }
});

test("every phase has its own opener and heads-up", () => {
  const phases = Object.values(PHASES);
  assert.equal(new Set(phases.map((p) => p.open("G", "R"))).size, phases.length);
  assert.equal(new Set(phases.map((p) => `${p.next} ${p.ready}`)).size, phases.length);
});

test("nudges name the number to get back to, and rotate so they don't repeat", () => {
  const track = { cadence: [60, 75], gear: [15, 18] };
  let state = emptyNudgeState();
  const said = [];
  for (let s = 0; s < 120; s++) {
    const out = nextNudge(state, { reading: { cadence: 70, gear: 13 }, track, positionMs: SETTLE_MS + s * 1000, now: s * 1000 });
    state = out.state;
    if (out.text) said.push(out.text);
  }
  assert.ok(said.length >= 3);
  said.forEach((text) => assert.match(text, /\b15\b/));
  said.slice(1).forEach((text, i) => assert.notEqual(text, said[i]));
});

test("buildPrompt puts the voice guide in the system message", () => {
  const [system] = buildPrompt(songs, { voice: "GUIDE TEXT" });
  assert.match(system.content, /GUIDE TEXT/);
  assert.doesNotMatch(system.content, /states the phase, cadence and gear/);
  assert.match(system.content, /Never use the word 'next'/);
});

test("an AI ride is written with the guide file", async () => {
  const real = globalThis.fetch;
  let sent;
  globalThis.fetch = async (url, init) => {
    if (url === "coach-voice.md") return new Response(guide);
    sent = JSON.parse(init.body);
    return Response.json({ choices: [{ message: { content: JSON.stringify({ title: "T", summary: "", tracks: [] }) } }] });
  };
  try {
    await generateRide(songs, {}, { apiKey: "", model: "m" });
  } finally {
    globalThis.fetch = real;
  }
  assert.ok(sent.messages[0].content.includes(guide.trim()));
});
