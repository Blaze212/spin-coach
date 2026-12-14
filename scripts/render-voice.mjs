import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cueTexts } from "../public/voice.js";
import { ELEVENLABS_API, recordCues, voiceEnv } from "../voice-render.mjs";

const ROOT = new URL("../public/", import.meta.url).pathname;
const key = process.env.ELEVENLABS_API_KEY;

if (!key) {
  console.error("Set ELEVENLABS_API_KEY.");
  process.exit(1);
}

async function listVoices() {
  const res = await fetch(`${ELEVENLABS_API}/voices`, { headers: { "xi-api-key": key } });
  if (!res.ok) throw new Error(`ElevenLabs ${res.status} on /voices: ${(await res.text()).slice(0, 300)}`);
  const { voices } = await res.json();
  for (const v of voices) {
    const labels = Object.values(v.labels ?? {}).join(", ");
    console.log(`${v.voice_id}  ${v.name}  [${v.category}]  ${labels}`);
  }
}

async function render(rideFiles) {
  const env = voiceEnv(process.env);
  if (!env) throw new Error("Set VOICE_ID (run with --list-voices to see options).");
  const rides = rideFiles.map((f) => JSON.parse(readFileSync(join(ROOT, "rides", f), "utf8")));
  console.log(`Voice ${env.voiceId}, model ${env.model}`);
  const { manifest, recorded } = await recordCues(cueTexts(rides), {
    ...env,
    concurrency: 1,
    onRecorded: (n, total, text) => console.log(`${n}/${total}  ${text.slice(0, 70)}`),
  });
  console.log(`Done. ${recorded} new, ${Object.keys(manifest.files).length} recorded cues in public/voice.`);
}

const args = process.argv.slice(2);
if (args[0] === "--list-voices") await listVoices();
else await render(args.length ? args : JSON.parse(readFileSync(join(ROOT, "rides", "index.json"), "utf8")).map((r) => r.file));
