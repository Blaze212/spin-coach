import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { OPENROUTER_URL, openRouterRequest, publicConfig } from "./config.mjs";
import { recordCues, voiceEnv } from "./voice-render.mjs";
import { saveClass, saveRideRecord } from "./rides-store.mjs";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "public");
const PORT = Number(process.env.PORT ?? 8888);
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mp3": "audio/mpeg",
  ".svg": "image/svg+xml",
};

createServer(async (req, res) => {
  const path = new URL(req.url, "http://x").pathname;
  if (path === "/config.json") {
    res.writeHead(200, { "Content-Type": TYPES[".json"], "Cache-Control": "no-store" });
    res.end(JSON.stringify(publicConfig(process.env)));
    return;
  }
  if (path === "/api/rides") {
    await saveRideFile(req, res);
    return;
  }
  if (path === "/api/history") {
    await saveFinishedRide(req, res);
    return;
  }
  if (path === "/api/voice") {
    await recordVoice(req, res);
    return;
  }
  if (path === "/api/openrouter") {
    await proxyOpenRouter(req, res);
    return;
  }
  const page = path === "/" || path === "/callback" ? "index.html" : path;
  const file = normalize(join(ROOT, page));
  if (!file.startsWith(ROOT)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404).end("Not found");
  }
}).listen(PORT, "127.0.0.1", () => {
  console.log(`Spin Coach on http://127.0.0.1:${PORT}`);
});

async function proxyOpenRouter(req, res) {
  if (req.method !== "POST" || !req.headers["content-type"]?.startsWith("application/json")) {
    res.writeHead(400).end("POST JSON only");
    return;
  }
  const init = openRouterRequest(process.env, await readBody(req));
  if (!init) {
    res.writeHead(503).end("Set OPENROUTER_API_KEY in .env");
    return;
  }
  try {
    const upstream = await fetch(OPENROUTER_URL, init);
    res.writeHead(upstream.status, { "Content-Type": upstream.headers.get("content-type") ?? TYPES[".json"] });
    res.end(await upstream.text());
  } catch (err) {
    res.writeHead(502).end(`OpenRouter unreachable: ${err.message}`);
  }
}

const MAX_CUES = 400;
const MAX_CUE_CHARS = 400;

async function recordVoice(req, res) {
  if (req.method !== "POST" || !req.headers["content-type"]?.startsWith("application/json")) {
    res.writeHead(400).end("POST JSON only");
    return;
  }
  const env = voiceEnv(process.env);
  if (!env) {
    res.writeHead(503).end("Set ELEVENLABS_API_KEY and VOICE_ID in .env");
    return;
  }
  try {
    const texts = JSON.parse(await readBody(req)).texts;
    if (!Array.isArray(texts) || texts.length > MAX_CUES || texts.some((t) => typeof t !== "string" || t.length > MAX_CUE_CHARS)) {
      res.writeHead(400).end("texts must be a list of short strings");
      return;
    }
    const { manifest, recorded } = await recordCues(texts, env);
    if (recorded) console.log(`Recorded ${recorded} new cues with ElevenLabs`);
    res.writeHead(200, { "Content-Type": TYPES[".json"] });
    res.end(JSON.stringify({ manifest, recorded }));
  } catch (err) {
    res.writeHead(502).end(String(err.message ?? err));
  }
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString();
}

async function saveRideFile(req, res) {
  if (req.method !== "POST" || !req.headers["content-type"]?.startsWith("application/json")) {
    res.writeHead(400).end("POST JSON only");
    return;
  }
  try {
    const entry = saveClass(JSON.parse(await readBody(req)));
    res.writeHead(200, { "Content-Type": TYPES[".json"] });
    res.end(JSON.stringify(entry));
  } catch (err) {
    res.writeHead(400).end(String(err.message ?? err));
  }
}

async function saveFinishedRide(req, res) {
  if (req.method !== "POST" || !req.headers["content-type"]?.startsWith("application/json")) {
    res.writeHead(400).end("POST JSON only");
    return;
  }
  try {
    const entry = saveRideRecord(JSON.parse(await readBody(req)));
    res.writeHead(200, { "Content-Type": TYPES[".json"] });
    res.end(JSON.stringify(entry));
  } catch (err) {
    res.writeHead(400).end(String(err.message ?? err));
  }
}
