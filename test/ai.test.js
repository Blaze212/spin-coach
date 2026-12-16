import { test } from "node:test";
import assert from "node:assert/strict";
import { generateRide } from "../public/ai.js";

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
