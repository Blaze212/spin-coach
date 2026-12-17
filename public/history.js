import { STALE_MS, isPedalling } from "./bike.js";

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

const hasId = (r) => typeof r?.id === "string";

export function missingRides(local, index) {
  const saved = new Set((Array.isArray(index) ? index : []).filter(hasId).map((r) => r.id));
  return local.filter((r) => hasId(r) && !saved.has(r.id));
}

const refused = (err) => err?.status >= 400 && err.status < 500;

export async function copyMissingRides(local, index, post) {
  let copied = 0;
  let failed = 0;
  const rejected = [];
  for (const rec of missingRides(local, index)) {
    try {
      await post(rec);
      copied++;
    } catch (err) {
      if (refused(err)) rejected.push(rec);
      else failed++;
    }
  }
  return { copied, failed, rejected };
}

export function rejectedNote(rides, dateText) {
  if (!rides.length) return "";
  const names = rides.map((r) => `${r.title}, ${dateText(r.startedAt)}`).join("; ");
  return `Couldn't save to file: ${names}. ${rides.length === 1 ? "It's" : "They're"} only in this browser.`;
}

export async function fetchRideIndex(fetchFn = fetch) {
  try {
    const res = await fetchFn("history/index.json", { cache: "no-store" });
    if (res.status === 404) return [];
    if (!res.ok) return null;
    const index = await res.json();
    return Array.isArray(index) ? index : null;
  } catch {
    return null;
  }
}

export async function postRideFile(rec, fetchFn = fetch) {
  const res = await fetchFn("/api/history", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(rec),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw Object.assign(new Error(await res.text()), { status: res.status });
}

export function rideRecord(ride, { ftp, maxHr, baseGear, startedAt, steps }) {
  return {
    id: `${startedAt}`,
    title: ride.title,
    startedAt,
    ftp,
    maxHr,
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
      standing: t.standing ?? null,
      steps: steps[i],
    })),
    distanceUnit: null,
    samples: [],
    drops: [],
  };
}

export function rideSample({ t, index, positionMs, reading, heartRate = null }) {
  return {
    t,
    i: index,
    s: Math.round(positionMs / 1000),
    g: reading.gear ?? null,
    c: reading.cadence ?? null,
    p: reading.power ?? null,
    h: heartRate ?? null,
    d: reading.distance ?? null,
  };
}

export function rideTimeAt(clock, at) {
  if (!clock) return 0;
  return Math.max(0, clock.t + at - clock.at);
}

export const MAX_DROPS = 300;

export function dropLog() {
  return { drops: [], over: 0, overSec: 0, last: null, why: null };
}

function closeGap(log, at) {
  const { last } = log;
  if (!last || !last.pedalling || at - last.at <= STALE_MS) return log;
  const sec = Math.round((at - last.at) / 100) / 10;
  if (log.drops.length >= MAX_DROPS) return { ...log, over: log.over + 1, overSec: log.overSec + sec };
  return { ...log, drops: [...log.drops, { t: last.t, sec, why: log.why ?? "gap" }] };
}

export function logPause(log) {
  return { ...log, last: null, why: null };
}

export function logReading(log, reading, { clock, running }) {
  if (!running) return logPause(log);
  const last = { at: reading.at, t: rideTimeAt(clock, reading.at), pedalling: isPedalling(reading) };
  return { ...closeGap(log, reading.at), last, why: null };
}

export function logRestart(log, why) {
  return log.last && !log.why ? { ...log, why } : log;
}

export function logFinish(log, at) {
  return logPause(closeGap(log, at));
}

export function dropFields(log) {
  return { drops: log.drops, dropsOver: log.over, dropsOverSec: Math.round(log.overSec) };
}

export function dropText({ drops, dropsOver = 0, dropsOverSec = 0 } = {}) {
  const real = Array.isArray(drops) ? drops.filter((d) => Number.isFinite(d?.sec)) : [];
  const count = real.length + (Number.isFinite(dropsOver) ? dropsOver : 0);
  if (!count) return "";
  const lost = Math.round(real.reduce((sum, d) => sum + d.sec, 0) + (Number.isFinite(dropsOverSec) ? dropsOverSec : 0));
  return `Signal dropped ${count} ${count === 1 ? "time" : "times"}, ${lost} s lost`;
}
