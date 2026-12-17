import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { cueKey } from "./public/voice.js";

export const ELEVENLABS_API = "https://api.elevenlabs.io/v1";
export const VOICE_DIR = fileURLToPath(new URL("./public/voice/", import.meta.url));
const SETTINGS = { stability: 0.4, similarity_boost: 0.8, style: 0.35, use_speaker_boost: true };

export function voiceEnv(env) {
  const key = env.ELEVENLABS_API_KEY?.trim();
  const voiceId = env.VOICE_ID?.trim();
  if (!key || !voiceId) return null;
  return { key, voiceId, model: env.MODEL?.trim() || "eleven_multilingual_v2" };
}

export function loadManifest(dir, voiceId, model) {
  const file = join(dir, "manifest.json");
  const old = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  return old.voiceId === voiceId && old.model === model ? old : { voiceId, model, files: {} };
}

export function missingTexts(manifest, texts) {
  const unique = [...new Set(texts.map((t) => t.trim()).filter(Boolean))];
  return unique.filter((t) => !manifest.files[cueKey(t, manifest.voiceId, manifest.model)]);
}

export async function recordCues(texts, { key, voiceId, model, dir = VOICE_DIR, concurrency = 3, fetchImpl = fetch, onRecorded }) {
  mkdirSync(dir, { recursive: true });
  const manifest = loadManifest(dir, voiceId, model);
  const queue = missingTexts(manifest, texts);
  const total = queue.length;
  let done = 0;
  const record = async (text) => {
    const id = cueKey(text, voiceId, model);
    const res = await fetchImpl(`${ELEVENLABS_API}/text-to-speech/${voiceId}?output_format=mp3_44100_128`, {
      method: "POST",
      headers: { "xi-api-key": key, "Content-Type": "application/json", Accept: "audio/mpeg" },
      body: JSON.stringify({ text, model_id: model, voice_settings: SETTINGS }),
    });
    if (!res.ok) throw new Error(`ElevenLabs ${res.status}: ${(await res.text()).slice(0, 300)}`);
    writeFileSync(join(dir, `${id}.mp3`), Buffer.from(await res.arrayBuffer()));
    manifest.files[id] = `${id}.mp3`;
    writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
    done += 1;
    onRecorded?.(done, total, text);
  };
  const worker = async () => {
    try {
      for (let text = queue.shift(); text; text = queue.shift()) await record(text);
    } catch (err) {
      queue.length = 0;
      throw err;
    }
  };
  const results = await Promise.allSettled(Array.from({ length: Math.min(concurrency, total) }, worker));
  const failed = results.find((r) => r.status === "rejected");
  if (failed) throw failed.reason;
  return { manifest, recorded: total };
}

let lastBatch = Promise.resolve();

export function recordInTurn(texts, opts) {
  const batch = lastBatch.then(() => recordCues(texts, opts));
  lastBatch = batch.catch(() => {});
  return batch;
}
