export function cueKey(text, voiceId, model) {
  const input = `${voiceId}|${model}|${text.trim()}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export function recordedFile(manifest, text) {
  if (!manifest?.voiceId || !manifest.files) return null;
  return manifest.files[cueKey(text, manifest.voiceId, manifest.model)] ?? null;
}

export function cueTexts(rides) {
  return [...new Set(rides.flatMap((r) => r.tracks.flatMap((t) => t.cues.map((c) => c.text.trim())))).values()];
}
