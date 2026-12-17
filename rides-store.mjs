import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { rideFromFile, totalMs } from "./public/ride.js";

export const RIDES_DIR = fileURLToPath(new URL("./public/rides/", import.meta.url));
export const HISTORY_DIR = fileURLToPath(new URL("./public/history/", import.meta.url));

export function slugify(title) {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 50) || "ride"
  );
}

function classTitle(raw) {
  const title = typeof raw === "string" ? raw.trim().slice(0, 80) : "";
  if (!title) throw new Error("Give the class a name.");
  return title;
}

function classMinutes(file) {
  const { tracks } = rideFromFile(file);
  if (!tracks.every((t) => t.uri.startsWith("spotify:track:"))) throw new Error("Only Spotify rides can be saved as classes.");
  return Math.round(totalMs(tracks) / 60000);
}

export function saveClass(file, { dir = RIDES_DIR, today = new Date().toISOString().slice(0, 10) } = {}) {
  const title = classTitle(file?.title);
  const minutes = classMinutes(file);
  const base = `${today}-${slugify(title)}`;
  let name = `${base}.json`;
  for (let n = 2; existsSync(join(dir, name)); n++) name = `${base}-${n}.json`;
  writeFileSync(join(dir, name), JSON.stringify({ ...file, title }, null, 1) + "\n");
  const indexFile = join(dir, "index.json");
  const index = existsSync(indexFile) ? JSON.parse(readFileSync(indexFile, "utf8")) : [];
  const entry = { file: name, title, minutes };
  writeFileSync(indexFile, JSON.stringify([entry, ...index], null, 2) + "\n");
  return entry;
}

function replaceClass(file, dir, change) {
  const index = readJson(join(dir, "index.json")) ?? [];
  const entry = index.find((r) => r.file === file);
  if (!entry) throw new Error("That isn't a saved class.");
  const old = readJson(join(dir, file));
  if (!old) throw new Error("That class file can't be read.");
  const { ride, ...listed } = change(old);
  writeAtomic(join(dir, file), JSON.stringify(ride, null, 1) + "\n");
  Object.assign(entry, listed);
  writeAtomic(join(dir, "index.json"), JSON.stringify(index, null, 2) + "\n");
  return entry;
}

export function renameClass({ file, title: raw }, { dir = RIDES_DIR } = {}) {
  const title = classTitle(raw);
  return replaceClass(file, dir, (old) => ({ ride: { ...old, title }, title }));
}

export function updateClass({ file, ride }, { dir = RIDES_DIR } = {}) {
  const title = classTitle(ride?.title);
  const minutes = classMinutes(ride);
  return replaceClass(file, dir, () => ({ ride: { ...ride, title }, title, minutes }));
}

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

function isRideRecord(rec) {
  if (!isObject(rec) || !Number.isSafeInteger(rec.startedAt) || rec.startedAt <= 0) return false;
  if (rec.id !== String(rec.startedAt) || typeof rec.title !== "string") return false;
  if (!Array.isArray(rec.tracks) || !rec.tracks.length || !rec.tracks.every((t) => isObject(t) && Number.isFinite(t.durationMs))) return false;
  return Array.isArray(rec.samples) && rec.samples.every((s) => isObject(s) && Number.isFinite(s.t));
}

const indexEntry = (rec) => ({ id: rec.id, file: `${rec.id}.json`, title: rec.title, startedAt: rec.startedAt });

export function writeAtomic(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, file);
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function rebuildIndex(dir) {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json") && f !== "index.json")
    .map((f) => readJson(join(dir, f)))
    .filter((rec) => isRideRecord(rec))
    .map(indexEntry);
}

function readIndex(dir) {
  const index = readJson(join(dir, "index.json"));
  return Array.isArray(index) ? index : rebuildIndex(dir);
}

export function saveRideRecord(record, { dir = HISTORY_DIR } = {}) {
  if (!isRideRecord(record)) throw new Error("Not a finished ride record.");
  const entry = indexEntry(record);
  if (dirname(resolve(dir, entry.file)) !== resolve(dir)) throw new Error("Not a finished ride record.");
  mkdirSync(dir, { recursive: true });
  writeAtomic(join(dir, entry.file), JSON.stringify(record) + "\n");
  const rides = [entry, ...readIndex(dir).filter((r) => r.id !== entry.id)].sort((a, b) => b.startedAt - a.startedAt);
  writeAtomic(join(dir, "index.json"), JSON.stringify(rides, null, 2) + "\n");
  return entry;
}
