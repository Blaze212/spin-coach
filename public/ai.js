import { RIDE_SCHEMA, buildPrompt, normalizeRide } from "./ride.js";

const ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";
const PROXY = "/api/openrouter";
export const DEFAULT_MODEL = "openai/gpt-6-luna";

async function loadVoiceGuide() {
  const res = await fetch("coach-voice.md", { cache: "no-store" });
  if (!res.ok) throw new Error(`Couldn't load coach-voice.md (${res.status})`);
  return res.text();
}

async function askCoach(tracks, opts, { apiKey, model }) {
  const voice = await loadVoiceGuide();
  const headers = apiKey
    ? { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "X-Title": "Spin Coach prototype" }
    : { "Content-Type": "application/json" };
  const res = await fetch(apiKey ? ENDPOINT : PROXY, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model,
      messages: buildPrompt(tracks, { ...opts, voice }),
      response_format: { type: "json_schema", json_schema: RIDE_SCHEMA },
    }),
  });
  if (res.status === 401) {
    throw new Error(
      apiKey
        ? "OpenRouter rejected the key pasted in this page. Paste a valid key, or clear the field and set OPENROUTER_API_KEY in .env."
        : "OpenRouter rejected OPENROUTER_API_KEY in .env. Put a valid key there and restart the server.",
    );
  }
  if (!res.ok) throw new Error(`OpenRouter ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error("OpenRouter returned no content");
  return { raw: JSON.parse(content), model: data.model ?? model };
}

export async function generateRide(tracks, opts, auth) {
  const { raw, model } = await askCoach(tracks, opts, auth);
  return { ...normalizeRide(raw, tracks, "ai", opts.baseGear, opts.intensity), model };
}

const isUsable = (t) =>
  Array.isArray(t?.cues) && [t.cadenceMin, t.cadenceMax, t.gearOffsetMin, t.gearOffsetMax].every(Number.isFinite);

export async function writeSongs(tracks, { phases, write, ...opts }, auth) {
  const { raw } = await askCoach(tracks, { ...opts, plan: { phases, write } }, auth);
  const songs = Array.isArray(raw?.tracks) ? raw.tracks : [];
  const usable = songs.filter((t) => isUsable(t) && write.includes(t.index) && t.phase === phases[t.index]);
  const ride = normalizeRide({ tracks: usable }, tracks, "ai", opts.baseGear, opts.intensity);
  return new Map(usable.map((t) => [t.index, ride.tracks[t.index]]));
}
