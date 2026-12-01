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
