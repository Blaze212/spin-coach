import { DEFAULT_BASE } from "./gears.js";
import { gearDiff, rideType, targetsAt } from "./targets.js";

export const DEFAULT_FTP = 200;
export const ZONES = [
  { from: 0, name: "Recovery" },
  { from: 55, name: "Endurance" },
  { from: 75, name: "Tempo" },
  { from: 90, name: "Threshold" },
  { from: 105, name: "VO2 max" },
  { from: 120, name: "Anaerobic" },
  { from: 150, name: "Neuromuscular" },
];
export const ZONE_MAX_PCT = 200;
export const DEFAULT_MAX_HR = 185;
export const HR_ZONES = [
  { from: 50, name: "Very light" },
  { from: 60, name: "Light" },
  { from: 70, name: "Moderate" },
  { from: 80, name: "Hard" },
  { from: 90, name: "Maximum" },
];
export const WINDOW_MS = 5 * 60_000;
const MAX_GAP_SEC = 5;
const MIN_SONG_SAMPLES = 30;

export function ftpPct(power, ftp) {
  return Math.round((power / ftp) * 100);
}

export function zoneIndex(power, ftp) {
  const pct = (power / ftp) * 100;
  return ZONES.reduce((found, z, i) => (pct >= z.from ? i : found), 0);
}

export function hrPct(bpm, maxHr) {
  return Math.round((bpm / maxHr) * 100);
}

export function hrZoneIndex(bpm, maxHr) {
  const pct = (bpm / maxHr) * 100;
  return HR_ZONES.reduce((found, z, i) => (pct >= z.from ? i : found), 0);
}

export function parseMaxHr(raw) {
  if (raw == null || raw === "") return null;
  const v = Math.round(Number(raw));
  return v >= 100 && v <= 230 ? v : null;
}

export function hasRecent(samples, nowT, key) {
  return samples.some((s) => s.t >= nowT - WINDOW_MS && s[key] != null);
}

export function dialAngle(value, lo, hi) {
  const v = Math.min(hi, Math.max(lo, value));
  return -135 + (270 * (v - lo)) / (hi - lo);
}

export function polar(deg, r, c = 130) {
  const a = (deg * Math.PI) / 180;
  return [+(c + r * Math.sin(a)).toFixed(1), +(c - r * Math.cos(a)).toFixed(1)];
}

export function arcPath(from, to, r = 110) {
  const [x0, y0] = polar(from, r);
  const [x1, y1] = polar(to, r);
  return `M ${x0} ${y0} A ${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${x1} ${y1}`;
}

export function windowPoints(samples, nowT, key, toY, width = 880) {
  const start = nowT - WINDOW_MS;
  const runs = [];
  let prev = null;
  for (const s of samples) {
    if (s.t < start || s[key] == null) {
      prev = null;
      continue;
    }
    if (!prev || s.t - prev.t > MAX_GAP_SEC * 1000) runs.push([]);
    runs.at(-1).push(`${(((s.t - start) / WINDOW_MS) * width).toFixed(1)},${toY(s[key]).toFixed(1)}`);
    prev = s;
  }
  return runs.filter((r) => r.length > 1).map((r) => r.join(" "));
}

export function workKj(samples) {
  let joules = 0;
  for (let i = 1; i < samples.length; i++) {
    const dt = Math.min(MAX_GAP_SEC, (samples[i].t - samples[i - 1].t) / 1000);
    if (dt > 0 && samples[i].p != null) joules += samples[i].p * dt;
  }
  return Math.round(joules / 1000);
}

const avg = (xs) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
const pct = (hits, total) => (total ? Math.round((hits / total) * 100) : null);

function sampleDiff(sample, track, base) {
  const now = targetsAt(track, track.steps, sample.s, base);
  return gearDiff(sample.g, now, now.steps, sample.s);
}

function songSummary(track, samples, base) {
  const gears = samples.map((s) => s.g).filter((g) => g != null);
  const diffs = samples.map((s) => sampleDiff(s, track, base)).filter((d) => d != null);
  const lo = Math.min(...track.steps.map((s) => s.gear));
  const hi = Math.max(...track.steps.map((s) => s.gear));
  return {
    name: track.name,
    label: track.label,
    type: rideType(track),
    target: lo === hi ? String(lo) : `${lo}–${hi}`,
    avgGear: avg(gears),
    gearOff: diffs.length ? Math.round(diffs.reduce((a, b) => a + b, 0) / diffs.length) : null,
    avgCadence: avg(samples.map((s) => s.c).filter((c) => c != null)),
    avgPower: avg(samples.map((s) => s.p).filter((p) => p != null)),
    samples: samples.length,
  };
}

export function summarize(record) {
  const { samples, tracks, ftp } = record;
  const base = record.baseGear ?? DEFAULT_BASE;
  const maxHr = record.maxHr ?? DEFAULT_MAX_HR;
  const zoneSec = ZONES.map(() => 0);
  const hrSec = HR_ZONES.map(() => 0);
  let gearHits = 0;
  let gearTotal = 0;
  let cadHits = 0;
  let cadTotal = 0;
  samples.forEach((s, i) => {
    const track = tracks[s.i];
    if (!track) return;
    const dt = i ? Math.min(MAX_GAP_SEC, (s.t - samples[i - 1].t) / 1000) : 0;
    if (s.p != null && dt > 0) zoneSec[zoneIndex(s.p, ftp)] += dt;
    if (s.h != null && dt > 0) hrSec[hrZoneIndex(s.h, maxHr)] += dt;
    const diff = sampleDiff(s, track, base);
    if (diff != null) {
      gearTotal += 1;
      if (diff === 0) gearHits += 1;
    }
    if (s.c != null) {
      const [lo, hi] = targetsAt(track, track.steps, s.s, base).cadence;
      cadTotal += 1;
      if (s.c >= lo && s.c <= hi) cadHits += 1;
    }
  });
  const hrs = samples.map((s) => s.h).filter((h) => h != null);
  const distances = samples.map((s) => s.d).filter((d) => d != null);
  const kj = workKj(samples);
  return {
    durationMs: samples.length ? samples.at(-1).t : 0,
    avgPower: avg(samples.map((s) => s.p).filter((p) => p != null)),
    kj,
    kcal: kj,
    avgCadence: avg(samples.map((s) => s.c).filter((c) => c != null)),
    maxHr: hrs.length ? Math.max(...hrs) : null,
    distance: distances.length > 1 ? +(distances.at(-1) - distances[0]).toFixed(1) : null,
    zoneMin: zoneSec.map((sec) => Math.round(sec / 60)),
    hrZoneMin: hrs.length ? hrSec.map((sec) => Math.round(sec / 60)) : null,
    gearOnPct: pct(gearHits, gearTotal),
    cadenceOnPct: pct(cadHits, cadTotal),
    songs: tracks.map((t, i) => songSummary(t, samples.filter((s) => s.i === i), base)),
  };
}

export function coachNote(summary) {
  if (!summary.songs.some((s) => s.avgGear != null)) return "No bike data was recorded on this ride. Connect the bike before you start to see how you did.";
  const judged = summary.songs.filter((s) => s.gearOff != null && s.samples >= MIN_SONG_SAMPLES);
  const worst = judged.filter((s) => s.gearOff < 0).sort((a, b) => a.gearOff - b.gearOff)[0];
  if (worst && worst.gearOff <= -2) {
    return `You rode ${worst.name} about ${-worst.gearOff} gears under target. If that felt too heavy, drop your flat road gear by one next time.`;
  }
  if ((summary.cadenceOnPct ?? 100) < 70) return "Your gears were close, but cadence drifted off target. Ride with the beat on the next one.";
  return "You held your targets on every song. Next time, add one gear to your flat road.";
}

export function previousRide(history, record) {
  return history.find((r) => r.id !== record.id && r.title === record.title && r.startedAt < record.startedAt) ?? null;
}
