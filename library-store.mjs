import { fileURLToPath } from "node:url";
import { writeAtomic } from "./rides-store.mjs";

export const LIBRARY_FILE = fileURLToPath(new URL("./public/spin-coach-library.json", import.meta.url));

const isSong = (t) => /^spotify:track:\w+$/.test(t?.uri) && typeof t.name === "string" && t.name !== "" && t.durationMs > 0;

export function saveLibrary(library, { file = LIBRARY_FILE } = {}) {
  const rows = Array.isArray(library?.tracks) ? library.tracks.filter(isSong) : [];
  const byUri = new Map(rows.map(({ uri, name, artist, album, year, durationMs }) => [uri, { uri, name, artist, album, year, durationMs }]));
  if (!byUri.size) throw new Error("That file has no Spotify songs. Use the one Export my library downloads.");
  writeAtomic(file, JSON.stringify({ exportedAt: library.exportedAt, tracks: [...byUri.values()] }) + "\n");
  return { songs: byUri.size };
}
