import { RIDE_SCHEMA, buildPrompt, normalizeRide } from "./ride.js";

const ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";

export async function generateRide(tracks, opts, { apiKey, model }) {
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "X-Title": "Spin Coach prototype",
    },
    body: JSON.stringify({
      model,
      messages: buildPrompt(tracks, opts),
      response_format: { type: "json_schema", json_schema: RIDE_SCHEMA },
    }),
  });
  if (!res.ok) throw new Error(`OpenRouter ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error("OpenRouter returned no content");
  const ride = normalizeRide(JSON.parse(content), tracks, "ai", opts.baseGear);
  ride.model = data.model ?? model;
  return ride;
}
