export const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

export function publicConfig(env) {
  return {
    spotifyClientId: env.SPOTIFY_CLIENT_ID?.trim() ?? "",
    openrouterFromEnv: Boolean(env.OPENROUTER_API_KEY?.trim()),
    voiceFromEnv: Boolean(env.ELEVENLABS_API_KEY?.trim() && env.VOICE_ID?.trim()),
  };
}

export function openRouterRequest(env, body) {
  const key = env.OPENROUTER_API_KEY?.trim();
  if (!key) return null;
  return {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "X-Title": "Spin Coach prototype" },
    body,
  };
}
