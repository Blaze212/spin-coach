import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { OPENROUTER_URL, openRouterRequest, publicConfig } from "./config.mjs";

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
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const init = openRouterRequest(process.env, Buffer.concat(chunks).toString());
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
