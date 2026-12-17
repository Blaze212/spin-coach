import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { OPENROUTER_URL, openRouterRequest, publicConfig } from "./config.mjs";
import { recordInTurn, voiceEnv } from "./voice-render.mjs";
import { saveLibrary } from "./library-store.mjs";
import { renameClass, saveClass, saveRideRecord, updateClass } from "./rides-store.mjs";
import { isLocalHost, readBody } from "./request.mjs";
import { appendSignal } from "./signal-store.mjs";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "public");
const PORT = Number(process.env.PORT ?? 8888);
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mp3": "audio/mpeg",
  ".svg": "image/svg+xml",
  ".md": "text/markdown; charset=utf-8",
};

const API = {
  "/api/rides": (body, res) => answerWith(saveClass, body, res),
  "/api/rides/rename": (body, res) => answerWith(renameClass, body, res),
  "/api/rides/update": (body, res) => answerWith(updateClass, body, res),
  "/api/library": (body, res) => answerWith(saveLibrary, body, res),
  "/api/history": (body, res) => answerWith(saveRideRecord, body, res),
  "/api/signal": (body, res) => answerWith(appendSignal, body, res),
  "/api/voice": recordVoice,
  "/api/openrouter": proxyOpenRouter,
};

createServer(async (req, res) => {
  if (!isLocalHost(req.headers.host, PORT)) {
    res.writeHead(403).end(`Use http://127.0.0.1:${PORT}`);
    return;
  }
  const path = new URL(req.url, "http://x").pathname;
  if (path === "/config.json") {
    res.writeHead(200, { "Content-Type": TYPES[".json"], "Cache-Control": "no-store" });
    res.end(JSON.stringify(publicConfig(process.env)));
    return;
  }
  if (API[path]) {
    await handleApi(req, res, API[path]);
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

async function handleApi(req, res, handler) {
  if (req.method !== "POST" || !req.headers["content-type"]?.startsWith("application/json")) {
    res.writeHead(400).end("POST JSON only");
    return;
  }
  let body;
  try {
    body = await readBody(req);
  } catch (err) {
    res.writeHead(err.status ?? 400, { Connection: "close" }).end(String(err.message ?? err));
    return;
  }
  await handler(body, res);
}

async function proxyOpenRouter(body, res) {
  const init = openRouterRequest(process.env, body);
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

async function recordVoice(body, res) {
  const env = voiceEnv(process.env);
  if (!env) {
    res.writeHead(503).end("Set ELEVENLABS_API_KEY and VOICE_ID in .env");
    return;
  }
  try {
    const texts = JSON.parse(body).texts;
    if (!Array.isArray(texts) || texts.length > MAX_CUES || texts.some((t) => typeof t !== "string" || t.length > MAX_CUE_CHARS)) {
      res.writeHead(400).end("texts must be a list of short strings");
      return;
    }
    const { manifest, recorded } = await recordInTurn(texts, env);
    if (recorded) console.log(`Recorded ${recorded} new cues with ElevenLabs`);
    res.writeHead(200, { "Content-Type": TYPES[".json"] });
    res.end(JSON.stringify({ manifest, recorded }));
  } catch (err) {
    res.writeHead(502).end(String(err.message ?? err));
  }
}

async function answerWith(save, body, res) {
  try {
    const entry = save(JSON.parse(body));
    res.writeHead(200, { "Content-Type": TYPES[".json"] });
    res.end(JSON.stringify(entry));
  } catch (err) {
    res.writeHead(400).end(String(err.message ?? err));
  }
}
