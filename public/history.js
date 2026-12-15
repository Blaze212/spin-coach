export const HISTORY_KEY = "ride_history";
export const KEEP_RIDES = 10;

export function listRides(storage) {
  try {
    const rides = JSON.parse(storage.getItem(HISTORY_KEY) ?? "[]");
    return Array.isArray(rides) ? rides : [];
  } catch {
    return [];
  }
}

export function saveRide(storage, record) {
  const rides = [record, ...listRides(storage).filter((r) => r.id !== record.id)].slice(0, KEEP_RIDES);
  storage.setItem(HISTORY_KEY, JSON.stringify(rides));
  return rides;
}

export function mergeRides(local, fromFiles) {
  const saved = Array.isArray(fromFiles) ? fromFiles.filter((r) => typeof r?.id === "string") : [];
  const ids = new Set(local.map((r) => r.id));
  return [...local, ...saved.filter((r) => !ids.has(r.id))].sort((a, b) => b.startedAt - a.startedAt);
}

export async function saveFinished(rec, { saveLocal, saveFile }) {
  const errors = [];
  try {
    saveLocal(rec);
  } catch (err) {
    errors.push(err);
  }
  try {
    await saveFile(rec);
  } catch (err) {
    errors.push(err);
  }
  if (errors.length < 2) return { review: true, error: null };
  return { review: false, error: errors.map((e) => e.message ?? String(e)).join(" / ") };
}

export async function openRide(rides, id, load) {
  const chosen = rides.find((r) => r.id === id);
  for (const entry of chosen ? [chosen, ...rides.filter((r) => r !== chosen)] : rides) {
    const rec = await load(entry);
    if (rec) return rec;
  }
  return null;
}

export function rideRecord(ride, { ftp, baseGear, startedAt, steps }) {
  return {
    id: `${startedAt}`,
    title: ride.title,
    startedAt,
    ftp,
    baseGear,
    tracks: ride.tracks.map((t, i) => ({
      name: t.name,
      artist: t.artist,
      phase: t.phase,
      label: t.label ?? t.phase,
      durationMs: t.durationMs,
      cadence: t.cadence,
      gear: t.gear,
      intervals: t.intervals ?? null,
      steps: steps[i],
    })),
    distanceUnit: null,
    samples: [],
  };
}
