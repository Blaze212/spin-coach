import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { rideFromFile, totalMs } from "./public/ride.js";

export const RIDES_DIR = fileURLToPath(new URL("./public/rides/", import.meta.url));

export function slugify(title) {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 50) || "ride"
  );
}

export function saveClass(file, { dir = RIDES_DIR, today = new Date().toISOString().slice(0, 10) } = {}) {
  const title = typeof file?.title === "string" ? file.title.trim().slice(0, 80) : "";
  if (!title) throw new Error("Give the class a name.");
  const ride = rideFromFile({ ...file, title });
  if (!ride.tracks.every((t) => t.uri.startsWith("spotify:track:"))) throw new Error("Only Spotify rides can be saved as classes.");
  const base = `${today}-${slugify(title)}`;
  let name = `${base}.json`;
  for (let n = 2; existsSync(join(dir, name)); n++) name = `${base}-${n}.json`;
  writeFileSync(join(dir, name), JSON.stringify({ ...file, title }, null, 1) + "\n");
  const indexFile = join(dir, "index.json");
  const index = existsSync(indexFile) ? JSON.parse(readFileSync(indexFile, "utf8")) : [];
  const entry = { file: name, title, minutes: Math.round(totalMs(ride.tracks) / 60000) };
  writeFileSync(indexFile, JSON.stringify([entry, ...index], null, 2) + "\n");
  return entry;
}
