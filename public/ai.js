import { RIDE_SCHEMA, buildPrompt, normalizeRide } from "./ride.js";

const ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";
const PROXY = "/api/openrouter";
export const DEFAULT_MODEL = "openai/gpt-6-luna";

async function loadVoiceGuide() {
  const res = await fetch("coach-voice.md", { cache: "no-store" });
  if (!res.ok) throw new Error(`Couldn't load coach-voice.md (${res.status})`);
  return res.text();
}

export async function generateRide(tracks, opts, { apiKey, model }) {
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
  const ride = normalizeRide(JSON.parse(content), tracks, "ai", opts.baseGear, opts.intensity);
  ride.model = data.model ?? model;
  return ride;
}
