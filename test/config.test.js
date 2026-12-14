import { test } from "node:test";
import assert from "node:assert/strict";
import { openRouterRequest, publicConfig } from "../config.mjs";

test("publicConfig exposes the Spotify client ID and whether an OpenRouter key is set, never a secret", () => {
  const env = { SPOTIFY_CLIENT_ID: " abc123 ", ELEVENLABS_API_KEY: "secret", OPENROUTER_API_KEY: "sk-or-secret" };
  assert.deepEqual(publicConfig(env), { spotifyClientId: "abc123", openrouterFromEnv: true, voiceFromEnv: false });
  assert.equal(publicConfig({ ...env, VOICE_ID: "v1" }).voiceFromEnv, true);
  assert.doesNotMatch(JSON.stringify(publicConfig(env)), /secret/);
  assert.deepEqual(publicConfig({ OPENROUTER_API_KEY: "  " }), { spotifyClientId: "", openrouterFromEnv: false, voiceFromEnv: false });
});

test("openRouterRequest signs the body with the .env key, or returns null without one", () => {
  const init = openRouterRequest({ OPENROUTER_API_KEY: " sk-or-1 " }, "{}");
  assert.equal(init.headers.Authorization, "Bearer sk-or-1");
  assert.equal(init.body, "{}");
  assert.equal(openRouterRequest({}, "{}"), null);
});
