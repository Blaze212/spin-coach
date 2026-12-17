const plain = (s) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

function rank(song, query) {
  const name = plain(song.name);
  if (name.startsWith(query)) return 0;
  if (name.includes(query)) return 1;
  return plain(song.artist).includes(query) ? 2 : 3;
}

export function searchSongs(songs, text) {
  const query = plain(text).trim();
  const words = query.split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return songs
    .filter((s) => {
      const all = plain(`${s.name} ${s.artist} ${s.album ?? ""}`);
      return words.every((w) => all.includes(w));
    })
    .sort((a, b) => rank(a, query) - rank(b, query));
}
