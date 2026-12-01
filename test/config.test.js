import { test } from "node:test";
import assert from "node:assert/strict";
import { publicConfig } from "../config.mjs";

test("publicConfig exposes only the Spotify client ID", () => {
  assert.deepEqual(publicConfig({ SPOTIFY_CLIENT_ID: " abc123 ", ELEVENLABS_API_KEY: "secret" }), { spotifyClientId: "abc123" });
  assert.deepEqual(publicConfig({}), { spotifyClientId: "" });
});
