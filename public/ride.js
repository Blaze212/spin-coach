import { HEADS_UP_SEC, MIN_CUE_GAP_SEC, OPENER_SEC, matchPlan, openingCue, spaceCues, sprintCalls, withHeadsUps } from "./callouts.js";
import { DEFAULT_BASE, clampGear, toGears } from "./gears.js";
import { validIntervals } from "./intervals.js";
import { PHASES, capitalize } from "./phases.js";

export { PHASES, spaceCues };

const GEAR_OFFSET_LIMITS = [-8, 14];

export const STYLES = {
  endurance: ["endurance", "endurance", "climb", "endurance", "recovery"],
  hills: ["climb", "recovery", "climb", "climb", "recovery"],
  intervals: ["sprint", "recovery", "tempo", "sprint", "recovery"],
  mixed: ["endurance", "climb", "recovery", "sprint", "recovery", "tempo", "climb"],
};

const SPRINTS = { 1: [20, 60], 2: [20, 40], 3: [30, 45] };
const SPRINT_LEAD_SEC = 20;
const SPRINT_TAIL_SEC = 30;
const SPRINT_WORK_SEC = [15, 60];
const MIN_REST_SEC = 10;
const MAX_REST_SEC = 90;
const LAST_CALL_SEC = MIN_CUE_GAP_SEC - OPENER_SEC;

const CLIMB_CUES = [
  "Bump one. Shoulders down, core tight.",
  "Bump one and stand. Hips over the pedals.",
  "Sit, keep the gear on.",
  "Last bump. Stand and stay up to the end.",
];
const CHECK_INS = {
  warmup: "Feel the legs waking up? Good. Stay right here.",
  endurance: "How are the shoulders? Let them go. Loose hands, same speed.",
};
const MIN_STANDING_SEC = 10;

const LATE_WINDOW_MS = 4000;

export function planPhases(count, style = "mixed") {
  if (count <= 0) return [];
  if (count === 1) return ["endurance"];
  if (count === 2) return ["warmup", "cooldown"];
  const pattern = STYLES[style] ?? STYLES.mixed;
  const middle = Array.from({ length: count - 2 }, (_, i) => pattern[i % pattern.length]);
  return ["warmup", ...middle, "cooldown"];
}

export function targetsFor(phase, intensity = 2, base = DEFAULT_BASE) {
  const p = PHASES[phase] ?? PHASES.endurance;
  const shift = intensity - 2;
  const gearOffset = p.gear[0] < 0 ? p.gear : [p.gear[0] + shift, p.gear[1] + shift];
  const cadence = [p.cadence[0] + shift * 5, p.cadence[1] + shift * 5];
  return { cadence, gearOffset, gear: toGears(gearOffset, base) };
}

export function fallbackRide(tracks, { style = "mixed", intensity = 2, baseGear = DEFAULT_BASE } = {}) {
  const phases = planPhases(tracks.length, style);
  const rideTracks = tracks.map((track, i) => templateTrack(track, phases[i], intensity, baseGear));
  return {
    title: `${capitalize(style)} ride`,
    summary: `${planSummary(tracks, baseGear)}, built from templates.`,
    source: "template",
    baseGear,
    tracks: withHeadsUps(rideTracks, baseGear),
  };
}

export function planSummary(tracks, baseGear) {
  return `${tracks.length} song${tracks.length === 1 ? "" : "s"}, ${formatDuration(totalMs(tracks))}, flat road gear ${baseGear}`;
}

export function templateTrack(track, phase, intensity, baseGear) {
  const durationSec = Math.floor(track.durationMs / 1000);
  const planned = {
    ...track,
    phase,
    label: PHASES[phase].label,
    ...targetsFor(phase, intensity, baseGear),
    intervals: phase === "sprint" ? sprintIntervals(durationSec, intensity) : null,
    standing: phase === "climb" ? climbStanding(durationSec) : null,
  };
  return { ...planned, cues: templateCues(planned, baseGear) };
}

export function sprintIntervals(durationSec, intensity = 2) {
  const [workSec, restSec] = SPRINTS[intensity] ?? SPRINTS[2];
  const room = durationSec - SPRINT_LEAD_SEC - SPRINT_TAIL_SEC;
  const rounds = Math.floor((room + restSec) / (workSec + restSec));
  if (rounds < 1) return null;
  const used = rounds * (workSec + restSec) - restSec;
  return { startSec: SPRINT_LEAD_SEC + Math.floor((room - used) / 2), workSec, restSec, rounds };
}

function climbTimes(durationSec) {
  const body = durationSec - HEADS_UP_SEC;
  return [1, 2, 3, 4].map((k) => Math.floor((body * k) / 5));
}

function climbFits(durationSec) {
  const times = [OPENER_SEC, ...climbTimes(durationSec), durationSec - HEADS_UP_SEC];
  return times.every((t, i) => i === 0 || t - times[i - 1] >= MIN_CUE_GAP_SEC);
}

function climbCues(durationSec) {
  if (!climbFits(durationSec)) return [{ atSec: Math.floor((durationSec - HEADS_UP_SEC) / 2), text: CLIMB_CUES[0] }];
  return climbTimes(durationSec).map((atSec, i) => ({ atSec, text: CLIMB_CUES[i] }));
}

function climbStanding(durationSec) {
  if (!climbFits(durationSec)) return [];
  const [, stand, sit, last] = climbTimes(durationSec);
  return [
    { startSec: stand, endSec: sit },
    { startSec: last, endSec: durationSec },
  ];
}

function templateCues(track, baseGear) {
  const { phase, intervals } = track;
  const durationSec = Math.floor(track.durationMs / 1000);
  const half = Math.floor(durationSec / 2);
  const cues = [{ atSec: OPENER_SEC, text: openingCue(track, baseGear) }];
  if (intervals) cues.push(...sprintCalls({ ...track, cues }, baseGear));
  if (phase === "tempo") cues.push({ atSec: half, text: "Halfway. This is where the legs want to slow down. Don't let them." });
  if (phase === "climb") cues.push(...climbCues(durationSec));
  if (CHECK_INS[phase]) cues.push({ atSec: half, text: CHECK_INS[phase] });
  return spaceCues(cues, durationSec, intervals);
}

function fitIntervals(raw, durationSec) {
  const iv = validIntervals(raw);
  if (!iv) return null;
  const [lo, hi] = SPRINT_WORK_SEC;
  if (iv.workSec < lo || iv.workSec > hi || iv.restSec < MIN_REST_SEC || iv.startSec + iv.workSec > durationSec) return null;
  const fits = Math.floor((durationSec - iv.startSec + iv.restSec) / (iv.workSec + iv.restSec));
  return { ...iv, rounds: Math.min(iv.rounds, fits) };
}

function roomForCalls(raw) {
  const iv = validIntervals(raw);
  return iv && { ...iv, startSec: Math.max(iv.startSec, OPENER_SEC + MIN_CUE_GAP_SEC), restSec: Math.min(iv.restSec, MAX_REST_SEC) };
}

function songIntervals(seg, phase, durationSec, source, intensity) {
  if (phase !== "sprint") return null;
  if (source !== "ai") return fitIntervals(seg?.intervals, durationSec);
  return fitIntervals(roomForCalls(seg?.intervals), durationSec - LAST_CALL_SEC) ?? sprintIntervals(durationSec, intensity);
}

function validStanding(raw, durationSec) {
  if (!Array.isArray(raw)) return [];
  const sections = raw
    .filter((s) => s && Number.isInteger(s.startSec) && Number.isInteger(s.endSec) && s.startSec >= 0)
    .map((s) => ({ startSec: s.startSec, endSec: Math.min(s.endSec, durationSec) }))
    .filter((s) => s.endSec - s.startSec >= MIN_STANDING_SEC)
    .sort((a, b) => a.startSec - b.startSec);
  return sections.reduce((kept, s) => (kept.length && s.startSec < kept.at(-1).endSec ? kept : [...kept, s]), []);
}

function songStanding(seg, phase, durationSec, source) {
  if (phase !== "climb") return null;
  if (source !== "ai" && seg?.standing == null) return null;
  const sections = validStanding(seg?.standing, durationSec);
  return source === "ai" ? roomToCall(sections, durationSec) : sections;
}

function roomToCall(sections, durationSec) {
  const first = OPENER_SEC + MIN_CUE_GAP_SEC;
  const lastEdge = durationSec - HEADS_UP_SEC - MIN_CUE_GAP_SEC;
  return sections
    .map((s) => ({ startSec: Math.max(s.startSec, first), endSec: s.endSec > lastEdge ? durationSec : s.endSec }))
    .filter((s) => s.startSec <= lastEdge && s.endSec - s.startSec >= MIN_CUE_GAP_SEC)
    .reduce((kept, s) => (kept.length && s.startSec < kept.at(-1).endSec + MIN_CUE_GAP_SEC ? kept : [...kept, s]), []);
}

export const RIDE_SCHEMA = {
  name: "spin_ride",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["title", "summary", "tracks"],
    properties: {
      title: { type: "string" },
      summary: { type: "string" },
      tracks: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["index", "phase", "cadenceMin", "cadenceMax", "gearOffsetMin", "gearOffsetMax", "intervals", "standing", "cues"],
          properties: {
            index: { type: "integer" },
            phase: { type: "string", enum: Object.keys(PHASES) },
            cadenceMin: { type: "integer" },
            cadenceMax: { type: "integer" },
            gearOffsetMin: { type: "integer" },
            gearOffsetMax: { type: "integer" },
            intervals: {
              type: ["object", "null"],
              additionalProperties: false,
              required: ["startSec", "workSec", "restSec", "rounds"],
              properties: {
                startSec: { type: "integer" },
                workSec: { type: "integer" },
                restSec: { type: "integer" },
                rounds: { type: "integer" },
              },
            },
            standing: {
              type: "array",
              items: {
                type: "object",
                additionalProperties: false,
                required: ["startSec", "endSec"],
                properties: { startSec: { type: "integer" }, endSec: { type: "integer" } },
              },
            },
            cues: {
              type: "array",
              items: {
                type: "object",
                additionalProperties: false,
                required: ["atSec", "text"],
                properties: { atSec: { type: "integer" }, text: { type: "string" } },
              },
            },
          },
        },
      },
    },
  },
};

export function buildPrompt(tracks, { style = "mixed", intensity = 2, notes = "", baseGear = DEFAULT_BASE, voice = "", plan = null } = {}) {
  const level = ["", "easy", "moderate", "hard"][intensity] ?? "moderate";
  const list = tracks
    .map((t, i) => `${i}. "${t.name}" by ${t.artist} (${Math.round(t.durationMs / 1000)}s)${plan ? `, ${plan.phases[i]}` : ""}`)
    .join("\n");
  const system = [
    "You are a spin instructor writing what you'll say in a timed class on a Keiser M3i bike with gears 1 to 24. The coach voice guide at the end decides how every cue sounds; the rules before it decide when cues land and what the app can read.",
    `The rider's flat road gear is ${baseGear}. Every gear is given as an offset from flat road: recovery is -3 to -1, flat road is 0, sprints are +2 to +4, hills are +5 to +8, and steep climbs start around +6 and bump one gear every 5 to 10 seconds, sometimes dropping 3 and climbing back. Never go above gear 24.`,
    plan
      ? "Each song in the playlist is one segment. The rider already chose each song's type, shown after its length. Use exactly that phase, and give the song a cadence range in RPM and a gear offset range. Use the whole list to judge where a song sits in the class, but return only the songs you're asked to write."
      : "Each song in the playlist becomes one segment. Assign each a phase, a cadence range in RPM, and a gear offset range.",
    "A sprint song is short efforts of 15 to 60 seconds at high cadence (100+ RPM) in a low to moderate gear (flat road +2 to +4), with 40 to 60 seconds of easy spinning between them. Give every sprint song an intervals block: startSec (when the first sprint starts), workSec, restSec and rounds, and make the last sprint end at least 30 seconds before the song does. Its cadence and gear ranges are the sprint targets; the app switches to recovery targets between sprints. A Tabata is a sprint song with 20 on, 10 off, 8 rounds.",
    "A tempo song holds a high cadence, 95 to 105 RPM, at flat road +1 to +3, steady for the whole song. Use tempo, not sprint, for a long high-cadence effort. Set intervals to null on every song that isn't a sprint.",
    "On a sprint song, write no cues at all: the app opens the song and calls every sprint and recovery with its gear change.",
    "A climb song mixes seated and standing sections. Its cadence range is the seated cadence at the starting gear; the app lowers the target about 2 RPM for every gear the rider bumps and 5 RPM while standing, never below 50 RPM, so the cadence comes down as the gear goes up. Give every climb its standing sections: a list of startSec and endSec, each at least 12 seconds, at least 12 seconds apart, none starting in the first 14 seconds, and none ending in the last 30 seconds unless it runs to the end of the song; the rest of the song is seated. Cue each standing section as it starts, for example 'Bump one and stand. Hips over the pedals.', and cue the return to the saddle, for example 'Sit, keep the gear on.' Set standing to an empty list on every song that isn't a climb.",
    "The app moves the rider's target gear by reading your words, so every gear change must use one of these: 'flat road plus six', 'flat road minus three', 'gear 16', 'bump one', 'add two' or 'drop three'. Every gear you say must be inside that song's gear range. Use 'bump' and 'add' only for gears.",
    ...(plan ? [] : ["The first song is a warm up and the last is a cool down."]),
    "Write 2 to 5 spoken cues per song, up to 7 on a climb, and none on a sprint song. atSec is seconds from the start of that song.",
    "The first cue lands within the first 5 seconds. In the coach's own words it says what kind of song this is, where the gear goes and how fast the legs should turn.",
    "Leave at least 12 seconds between cues, and write none in the last 30 seconds of a song. Don't write a heads-up about the next song or a goodbye: the app adds both from the plan. Never use the word 'next', and only say stand or sit at a standing section's start or end.",
    "Cues are spoken aloud over music, so keep each under 20 words, no emoji, no stage directions.",
  ].join(" ") + (voice ? `\n\n${voice.trim()}` : "");
  const ask = `${plan ? "" : `Style: ${style}. `}Intensity: ${level}.${notes ? ` Rider notes: ${notes}.` : ""}${plan ? ` Write only these songs: ${plan.write.join(", ")}.` : ""}`;
  const user = `${ask}\nPlaylist:\n${list}`;
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

export function normalizeRide(raw, tracks, source = "ai", baseGear = DEFAULT_BASE, intensity = 2) {
  const byIndex = new Map((raw?.tracks ?? []).map((t) => [t.index, t]));
  const rideTracks = tracks.map((track, i) => {
    const seg = byIndex.get(i);
    const phase = PHASES[seg?.phase] ? seg.phase : "endurance";
    const fallback = targetsFor(phase, 2, baseGear);
    const cadenceMin = clamp(seg?.cadenceMin ?? fallback.cadence[0], 40, 130);
    const cadenceMax = clamp(seg?.cadenceMax ?? fallback.cadence[1], cadenceMin, 140);
    const [limitLo, limitHi] = GEAR_OFFSET_LIMITS;
    const offLo = clamp(seg?.gearOffsetMin ?? fallback.gearOffset[0], limitLo, limitHi);
    const offHi = clamp(seg?.gearOffsetMax ?? fallback.gearOffset[1], offLo, limitHi);
    const durationSec = Math.floor(track.durationMs / 1000);
    const intervals = songIntervals(seg, phase, durationSec, source, intensity);
    const standing = songStanding(seg, phase, durationSec, source);
    const cues = (seg?.cues ?? [])
      .filter((c) => typeof c?.text === "string" && c.text.trim() && Number.isFinite(c.atSec))
      .map((c) => ({ atSec: Math.round(c.atSec), text: c.text.trim() }));
    const planned = {
      ...track,
      phase,
      label: typeof seg?.label === "string" && seg.label.trim() ? seg.label.trim() : PHASES[phase].label,
      cadence: [cadenceMin, cadenceMax],
      gearOffset: [offLo, offHi],
      gear: toGears([offLo, offHi], baseGear),
      cues,
      intervals,
      standing,
    };
    const matched = source === "ai" ? matchPlan(planned, baseGear) : planned;
    return { ...matched, cues: spaceCues(matched.cues, durationSec, intervals, standing) };
  });
  return {
    title: raw?.title || "AI ride",
    summary: raw?.summary || "",
    source,
    baseGear,
    tracks: source === "ai" ? withHeadsUps(rideTracks, baseGear) : rideTracks,
  };
}

export function rideFromFile(file, baseGear = DEFAULT_BASE) {
  const rows = (Array.isArray(file?.tracks) ? file.tracks : []).filter((t) => typeof t.uri === "string" && t.durationMs > 0);
  if (!rows.length) throw new Error("That ride file has no songs.");
  const tracks = rows.map((t) => ({ uri: t.uri, name: String(t.name ?? ""), artist: String(t.artist ?? ""), durationMs: t.durationMs }));
  const raw = { ...file, tracks: rows.map((t, index) => ({ ...t, index })) };
  return normalizeRide(raw, tracks, "curated", Number.isInteger(file.baseGear) ? clampGear(file.baseGear) : baseGear);
}

export function rideToFile(ride, title = ride.title) {
  return {
    title,
    summary: ride.summary ?? "",
    baseGear: ride.baseGear,
    tracks: ride.tracks.map((t) => ({
      uri: t.uri,
      name: t.name,
      artist: t.artist,
      durationMs: t.durationMs,
      phase: t.phase,
      label: t.label ?? PHASES[t.phase]?.label ?? t.phase,
      cadenceMin: t.cadence[0],
      cadenceMax: t.cadence[1],
      gearOffsetMin: t.gearOffset[0],
      gearOffsetMax: t.gearOffset[1],
      cues: t.cues.map(({ atSec, text }) => ({ atSec, text })),
      ...(t.intervals ? { intervals: t.intervals } : {}),
      ...(t.standing ? { standing: t.standing } : {}),
    })),
  };
}

const LAST_RIDE_KEY = "last_ride";

export function keepLastRide(storage, ride) {
  try {
    storage.setItem(LAST_RIDE_KEY, JSON.stringify(ride));
  } catch {
    /* storage unavailable or full */
  }
}

export function lastRide(storage) {
  try {
    const ride = JSON.parse(storage.getItem(LAST_RIDE_KEY));
    const usable = ride?.tracks?.length && ride.tracks.every((t) => t.uri && t.durationMs > 0 && t.cadence && t.gear && Array.isArray(t.cues));
    return usable ? ride : null;
  } catch {
    return null;
  }
}

export function cueId(trackIndex, cueIndex) {
  return `${trackIndex}:${cueIndex}`;
}

export function dueCues(ride, trackIndex, positionMs, fired) {
  const track = ride.tracks[trackIndex];
  if (!track) return [];
  return track.cues
    .map((cue, i) => ({ ...cue, id: cueId(trackIndex, i) }))
    .filter((cue) => {
      if (fired.has(cue.id)) return false;
      const lateBy = positionMs - cue.atSec * 1000;
      return lateBy >= 0 && lateBy < LATE_WINDOW_MS;
    });
}

export function findTrackIndex(ride, uris, hint = 0) {
  const wanted = new Set(uris.filter(Boolean));
  const order = [...ride.tracks.keys()].sort((a, b) => Math.abs(a - hint) - Math.abs(b - hint));
  return order.find((i) => wanted.has(ride.tracks[i].uri)) ?? -1;
}

export function nextCue(ride, trackIndex, positionMs) {
  for (let i = trackIndex; i < ride.tracks.length; i++) {
    const cue = ride.tracks[i].cues.find((c) => i > trackIndex || c.atSec * 1000 > positionMs);
    if (cue) return { trackIndex: i, ...cue };
  }
  return null;
}

export function shuffle(tracks, random = Math.random) {
  const out = [...tracks];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function trimToLength(tracks, minutes) {
  if (!(minutes > 0) || !tracks.length) return tracks;
  const target = minutes * 60_000;
  const picked = [];
  let total = 0;
  for (const track of tracks) {
    const next = total + track.durationMs;
    if (Math.abs(next - target) >= Math.abs(total - target)) continue;
    picked.push(track);
    total = next;
  }
  return picked.length ? picked : [closestTo(tracks, target)];
}

function closestTo(tracks, target) {
  return tracks.reduce((best, t) => (Math.abs(t.durationMs - target) < Math.abs(best.durationMs - target) ? t : best));
}

export function totalMs(tracks) {
  return tracks.reduce((sum, t) => sum + t.durationMs, 0);
}

export function formatDuration(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = String(sec % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function clamp(n, lo, hi) {
  return Math.min(hi, Math.max(lo, n));
}
