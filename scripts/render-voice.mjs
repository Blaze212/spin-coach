import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cueKey, cueTexts } from "../public/voice.js";

const API = "https://api.elevenlabs.io/v1";
const ROOT = new URL("../public/", import.meta.url).pathname;
const VOICE_DIR = join(ROOT, "voice");
const MANIFEST = join(VOICE_DIR, "manifest.json");
const key = process.env.ELEVENLABS_API_KEY;

if (!key) {
  console.error("Set ELEVENLABS_API_KEY.");
  process.exit(1);
}

async function call(path, init = {}) {
  const res = await fetch(`${API}${path}`, { ...init, headers: { "xi-api-key": key, ...init.headers } });
  if (!res.ok) throw new Error(`ElevenLabs ${res.status} on ${path}: ${(await res.text()).slice(0, 300)}`);
  return res;
}

async function listVoices() {
  const { voices } = await (await call("/voices")).json();
  for (const v of voices) {
    const labels = Object.values(v.labels ?? {}).join(", ");
    console.log(`${v.voice_id}  ${v.name}  [${v.category}]  ${labels}`);
  }
}

async function render(rideFiles) {
  const voiceId = process.env.VOICE_ID;
  const model = process.env.MODEL ?? "eleven_multilingual_v2";
  if (!voiceId) throw new Error("Set VOICE_ID (run with --list-voices to see options).");
  mkdirSync(VOICE_DIR, { recursive: true });
  const old = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, "utf8")) : {};
  const manifest = old.voiceId === voiceId && old.model === model ? old : { voiceId, model, files: {} };
  const rides = rideFiles.map((f) => JSON.parse(readFileSync(join(ROOT, "rides", f), "utf8")));
  const texts = cueTexts(rides).filter((t) => !manifest.files[cueKey(t, voiceId, model)]);
  const chars = texts.reduce((n, t) => n + t.length, 0);
  console.log(`${texts.length} new cues, ${chars} characters, voice ${voiceId}, model ${model}`);
  for (const [i, text] of texts.entries()) {
    const id = cueKey(text, voiceId, model);
    const res = await call(`/text-to-speech/${voiceId}?output_format=mp3_44100_128`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "audio/mpeg" },
      body: JSON.stringify({
        text,
        model_id: model,
        voice_settings: { stability: 0.4, similarity_boost: 0.8, style: 0.35, use_speaker_boost: true },
      }),
    });
    writeFileSync(join(VOICE_DIR, `${id}.mp3`), Buffer.from(await res.arrayBuffer()));
    manifest.files[id] = `${id}.mp3`;
    writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + "\n");
    console.log(`${i + 1}/${texts.length}  ${text.slice(0, 70)}`);
  }
  console.log(`Done. ${Object.keys(manifest.files).length} recorded cues in public/voice.`);
}

const args = process.argv.slice(2);
if (args[0] === "--list-voices") await listVoices();
else await render(args.length ? args : JSON.parse(readFileSync(join(ROOT, "rides", "index.json"), "utf8")).map((r) => r.file));
