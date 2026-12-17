import { OPENER_SEC, withHeadsUps } from "./callouts.js";
import { PHASES, planSummary, targetsFor, templateTrack } from "./ride.js";

const ENDING_SEC = 60;
const SAYS_WHATS_NEXT = /\b(next|coming)\b/i;
const SAYS_GOODBYE = /\b(great (ride|work|job)|well done|last minute|stretch|get off|that's (your|the) ride)\b/i;

let lastId = 0;
const newId = () => (lastId += 1);

export function planFromRide(ride) {
  const ids = ride.tracks.map(newId);
  return {
    title: ride.title,
    summary: ride.summary,
    baseGear: ride.baseGear,
    rows: ride.tracks.map((track, i) => ({ id: ids[i], track, phase: track.phase, nextId: ids[i + 1] ?? null })),
  };
}

export function emptyPlan(baseGear) {
  return { title: "", summary: "", baseGear, rows: [] };
}

export function addSong(plan, { uri, name, artist, durationMs }) {
  if (plan.rows.some((r) => r.track.uri === uri)) return plan;
  const row = { id: newId(), track: { uri, name, artist, durationMs }, phase: plan.rows.length ? "endurance" : "warmup", nextId: null };
  const at = plan.rows.length - (plan.rows.at(-1)?.phase === "cooldown" ? 1 : 0);
  return { ...plan, rows: plan.rows.toSpliced(at, 0, row) };
}

export function removeSong(plan, id) {
  const rows = plan.rows.filter((r) => r.id !== id);
  return { ...plan, rows, summary: planSummary(rows.map((r) => r.track), plan.baseGear) };
}

export function moveSong(plan, id, to) {
  const from = plan.rows.findIndex((r) => r.id === id);
  if (from < 0 || from === to || to < 0 || to >= plan.rows.length) return plan;
  const rows = plan.rows.filter((r) => r.id !== id);
  rows.splice(to, 0, plan.rows[from]);
  return { ...plan, rows };
}

export function setPhase(plan, id, phase) {
  if (!PHASES[phase]) return plan;
  return { ...plan, rows: plan.rows.map((r) => (r.id === id ? { ...r, phase } : r)) };
}

const needsLines = (row) => !row.track.cues || row.phase !== row.track.phase;

export function outOfDate({ rows }) {
  const endingChanged = (row, next) => row.nextId !== (next?.id ?? null) || (next && needsLines(next));
  return {
    lines: new Set(rows.filter(needsLines).map((r) => r.id)),
    endings: new Set(rows.filter((r, i) => !needsLines(r) && endingChanged(r, rows[i + 1])).map((r) => r.id)),
  };
}

export function previewTrack(row, baseGear, intensity) {
  if (!needsLines(row)) return row.track;
  return { ...row.track, phase: row.phase, label: PHASES[row.phase].label, ...targetsFor(row.phase, intensity, baseGear), intervals: null, standing: null, cues: [] };
}

function withoutEnding(track, wasLast) {
  const from = Math.max(OPENER_SEC + 1, Math.floor(track.durationMs / 1000) - ENDING_SEC);
  const isEnding = (text) => SAYS_WHATS_NEXT.test(text) || (wasLast && SAYS_GOODBYE.test(text));
  return { ...track, cues: track.cues.filter((c) => c.atSec < from || !isEnding(c.text)) };
}

export function writeLines(plan, { intensity = 2, all = false, written = new Map() } = {}) {
  const { lines, endings } = outOfDate(plan);
  if (!all && !lines.size && !endings.size) return plan;
  const isNew = (row) => all || lines.has(row.id);
  const songs = plan.rows.map((row, i) => {
    if (isNew(row)) return written.get(i)?.phase === row.phase ? written.get(i) : templateTrack(row.track, row.phase, intensity, plan.baseGear);
    return endings.has(row.id) ? withoutEnding(row.track, row.nextId === null) : row.track;
  });
  const ended = withHeadsUps(songs, plan.baseGear);
  const rows = plan.rows.map((row, i) => ({
    ...row,
    track: isNew(row) || endings.has(row.id) ? ended[i] : row.track,
    nextId: plan.rows[i + 1]?.id ?? null,
  }));
  return { ...plan, rows, summary: planSummary(songs, plan.baseGear) };
}

export function rideFromPlan({ title, summary, baseGear, rows }) {
  return { title, summary, source: "curated", baseGear, tracks: rows.map((r) => r.track) };
}
