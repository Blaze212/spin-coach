import { DEFAULT_BASE, spokenGear, toGears } from "./gears.js";
import { validIntervals } from "./intervals.js";

export const PHASES = {
  warmup: {
    label: "Warm up", cadence: [80, 90], gear: [-3, 0],
    open: (gear, legs) => `Let's ride. Nice and easy to start, ${gear}. Light legs, ${legs}.`,
    upNext: "Fifteen seconds. Next up, an easy one to loosen the legs.",
  },
  endurance: {
    label: "Endurance", cadence: [85, 95], gear: [0, 1],
    open: (gear, legs) => `Settle in. ${capitalize(gear)}. Find a rhythm you can hold, ${legs}.`,
    upNext: "Fifteen seconds. Next up, a steady one. Shake out the hands.",
  },
  climb: {
    label: "Climb", cadence: [60, 75], gear: [5, 8],
    open: (gear, legs) => `Here's your hill. ${capitalize(gear)}. Stay seated, heavy legs, ${legs}.`,
    upNext: "Fifteen seconds. Next up, we climb. Get ready for some weight.",
  },
  tempo: {
    label: "Tempo", cadence: [95, 105], gear: [1, 3],
    open: (gear, legs) => `This one's quick. ${capitalize(gear)}. Hold ${legs} right to the end.`,
    upNext: "Fifteen seconds. Next up, a fast one. Get the legs ready.",
  },
  sprint: {
    label: "Sprints", cadence: [100, 115], gear: [2, 4],
    open: (gear, legs) => `Sprint. Fast legs, ${gear}. Hold ${legs} and hang on.`,
    upNext: "Fifteen seconds. Next up, sprints. Catch your breath.",
  },
  recovery: {
    label: "Recovery", cadence: [75, 85], gear: [-3, -1],
    open: (gear, legs) => `This one's your rest. ${capitalize(gear)}. Easy legs, ${legs}. Grab some water.`,
    upNext: "Fifteen more seconds. Next up, you get to rest.",
  },
  cooldown: {
    label: "Cool down", cadence: [70, 80], gear: [-6, -2],
    open: (gear, legs) => `You made it. ${capitalize(gear)}. Let the legs roll, ${legs}.`,
    upNext: "Fifteen more seconds. Next up, the cool down. Almost home.",
  },
};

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
const SECONDS = { 15: "fifteen", 20: "twenty", 30: "thirty", 40: "forty", 45: "forty-five", 60: "sixty" };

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
const HEADS_UP_SEC = 15;
const OPENER_SEC = 2;

const MIN_CUE_GAP_SEC = 12;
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
  const rideTracks = tracks.map((track, i) => {
    const phase = phases[i];
    const targets = targetsFor(phase, intensity, baseGear);
    const next = phases[i + 1];
    const durationSec = Math.floor(track.durationMs / 1000);
    const intervals = phase === "sprint" ? sprintIntervals(durationSec, intensity) : null;
    return {
      ...track,
      phase,
      label: PHASES[phase].label,
      ...targets,
      cues: templateCues(track, phase, targets, next, baseGear, intervals),
      intervals,
      standing: phase === "climb" ? climbStanding(durationSec) : null,
    };
  });
  return {
    title: `${capitalize(style)} ride`,
    summary: `${tracks.length} songs, ${formatDuration(totalMs(tracks))}, flat road gear ${baseGear}, built from templates.`,
    source: "template",
    baseGear,
    tracks: rideTracks,
  };
}

export function sprintIntervals(durationSec, intensity = 2) {
  const [workSec, restSec] = SPRINTS[intensity] ?? SPRINTS[2];
  const room = durationSec - SPRINT_LEAD_SEC - SPRINT_TAIL_SEC;
  const rounds = Math.floor((room + restSec) / (workSec + restSec));
  if (rounds < 1) return null;
  const used = rounds * (workSec + restSec) - restSec;
  return { startSec: SPRINT_LEAD_SEC + Math.floor((room - used) / 2), workSec, restSec, rounds };
}

function sprintCues({ startSec, workSec, restSec, rounds }, cadence) {
  const go = `Go! ${capitalize(SECONDS[workSec])} seconds, push past ${cadence[0] + 10}.`;
  return Array.from({ length: rounds }, (_, k) => startSec + k * (workSec + restSec)).flatMap((at) => [
    { atSec: at, text: go },
    { atSec: at + workSec, text: "Recover. Gear off, easy legs. Big breath." },
  ]);
}

function openingCue(phase, intervals, gear, legs) {
  if (!intervals) return PHASES[phase].open(gear, legs);
  return `Sprints. ${capitalize(SECONDS[intervals.workSec])} seconds hard, ${SECONDS[intervals.restSec]} easy. When I say go, ${gear}.`;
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

function templateCues(track, phase, targets, next, baseGear, intervals) {
  const durationSec = Math.floor(track.durationMs / 1000);
  const { cadence, gearOffset } = targets;
  const gear = spokenGear([gearOffset[0], gearOffset[0]], baseGear);
  const legs = `${cadence[0]} to ${cadence[1]}`;
  const cues = [{ atSec: OPENER_SEC, text: openingCue(phase, intervals, gear, legs) }];
  if (intervals) cues.push(...sprintCues(intervals, cadence));
  if (phase === "tempo") {
    cues.push({ atSec: Math.floor(durationSec / 2), text: "Halfway. This is where the legs want to slow down. Don't let them." });
  }
  if (phase === "climb") {
    cues.push(...climbCues(durationSec));
  }
  if (CHECK_INS[phase]) {
    cues.push({ atSec: Math.floor(durationSec / 2), text: CHECK_INS[phase] });
  }
  if (next) {
    cues.push({ atSec: durationSec - HEADS_UP_SEC, text: PHASES[next].upNext });
  } else {
    cues.push({ atSec: durationSec - 20, text: "That's your ride. Great work today. Stretch before you go." });
  }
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

function songIntervals(seg, phase, durationSec, source, intensity) {
  if (phase !== "sprint") return null;
  const fitted = fitIntervals(seg?.intervals, durationSec);
  if (fitted || source !== "ai") return fitted;
  return sprintIntervals(durationSec, intensity);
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
  return validStanding(seg?.standing, durationSec);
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

export function buildPrompt(tracks, { style = "mixed", intensity = 2, notes = "", baseGear = DEFAULT_BASE, voice = "" } = {}) {
  const level = ["", "easy", "moderate", "hard"][intensity] ?? "moderate";
  const list = tracks
    .map((t, i) => `${i}. "${t.name}" by ${t.artist} (${Math.round(t.durationMs / 1000)}s)`)
    .join("\n");
  const system = [
    "You are a spin instructor writing what you'll say in a timed class on a Keiser M3i bike with gears 1 to 24. The coach voice guide at the end decides how every cue sounds; the rules before it decide when cues land and what the app can read.",
    `The rider's flat road gear is ${baseGear}. Every gear is given as an offset from flat road: recovery is -3 to -1, flat road is 0, sprints are +2 to +4, hills are +5 to +8, and steep climbs start around +6 and bump one gear every 5 to 10 seconds, sometimes dropping 3 and climbing back. Never go above gear 24.`,
    "Each song in the playlist becomes one segment. Assign each a phase, a cadence range in RPM, and a gear offset range.",
    "A sprint song is short efforts of 15 to 60 seconds at high cadence (100+ RPM) in a low to moderate gear (flat road +2 to +4), with 40 to 60 seconds of easy spinning between them. Give every sprint song an intervals block: startSec (when the first sprint starts), workSec, restSec and rounds, and make the last sprint end at least 30 seconds before the song does. Its cadence and gear ranges are the sprint targets; the app switches to recovery targets between sprints. A Tabata is a sprint song with 20 on, 10 off, 8 rounds.",
    "A tempo song holds a high cadence, 95 to 105 RPM, at flat road +1 to +3, steady for the whole song. Use tempo, not sprint, for a long high-cadence effort. Set intervals to null on every song that isn't a sprint.",
    "On a sprint song, cue each sprint as it starts and each recovery as it starts, at the interval times. Keep those cues short and reusable, for example 'Go! Twenty seconds, push past 110.' and 'Recover. Gear off, easy legs.' Don't put round numbers or song names in them. When the rest is under 20 seconds, cue only the sprints; the beeps cover the rests.",
    "A climb song mixes seated and standing sections. Its cadence range is the seated cadence at the starting gear; the app lowers the target about 2 RPM for every gear the rider bumps and 5 RPM while standing, never below 50 RPM, so the cadence comes down as the gear goes up. Give every climb its standing sections: a list of startSec and endSec, each at least 10 seconds, not overlapping; the rest of the song is seated. Cue each standing section as it starts, for example 'Bump one and stand. Hips over the pedals.', and cue the return to the saddle, for example 'Sit, keep the gear on.' Set standing to an empty list on every song that isn't a climb.",
    "The app moves the rider's target gear by reading your words, so every gear change must use one of these: 'flat road plus six', 'flat road minus three', 'gear 16', 'bump one', 'add two' or 'drop three'. Use 'bump' and 'add' only for gears.",
    "The first song is a warm up and the last is a cool down.",
    "Write 2 to 5 spoken cues per song, up to 7 on a climb, except a sprint song, which gets an opener, one cue per sprint, any recovery cues and the heads-up. atSec is seconds from the start of that song.",
    "The first cue lands within the first 5 seconds. In the coach's own words it says what kind of song this is, where the gear goes and how fast the legs should turn.",
    "Leave at least 12 seconds between cues and end each song with a 15 second heads-up about the next one. Every heads-up must include the word 'next', or the app changes the gear early.",
    "Cues are spoken aloud over music, so keep each under 20 words, no emoji, no stage directions.",
  ].join(" ") + (voice ? `\n\n${voice.trim()}` : "");
  const user = `Style: ${style}. Intensity: ${level}.${notes ? ` Rider notes: ${notes}.` : ""}\nPlaylist:\n${list}`;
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
      .filter((c) => typeof c.text === "string" && c.text.trim())
      .map((c) => ({ atSec: Math.round(c.atSec), text: c.text.trim() }));
    return {
      ...track,
      phase,
      label: typeof seg?.label === "string" && seg.label.trim() ? seg.label.trim() : PHASES[phase].label,
      cadence: [cadenceMin, cadenceMax],
      gearOffset: [offLo, offHi],
      gear: toGears([offLo, offHi], baseGear),
      cues: spaceCues(cues, durationSec, intervals, standing),
      intervals,
      standing,
    };
  });
  return {
    title: raw?.title || "AI ride",
    summary: raw?.summary || "",
    source,
    baseGear,
    tracks: rideTracks,
  };
}

export function rideFromFile(file, baseGear = DEFAULT_BASE) {
  const rows = (Array.isArray(file?.tracks) ? file.tracks : []).filter((t) => typeof t.uri === "string" && t.durationMs > 0);
  if (!rows.length) throw new Error("That ride file has no songs.");
  const tracks = rows.map((t) => ({ uri: t.uri, name: String(t.name ?? ""), artist: String(t.artist ?? ""), durationMs: t.durationMs }));
  const raw = { ...file, tracks: rows.map((t, index) => ({ ...t, index })) };
  return normalizeRide(raw, tracks, "curated", baseGear);
}

export function rideToFile(ride, title = ride.title) {
  return {
    title,
    summary: ride.summary ?? "",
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

function sprintStarts(intervals) {
  if (!intervals) return [];
  const { startSec, workSec, restSec, rounds } = intervals;
  return Array.from({ length: rounds }, (_, k) => startSec + k * (workSec + restSec));
}

function standingEdges(standing) {
  return (standing ?? []).flatMap((s) => [s.startSec, s.endSec]);
}

export function spaceCues(cues, durationSec, intervals = null, standing = null) {
  const last = Math.max(0, durationSec - 3);
  const starts = [...sprintStarts(intervals), ...standingEdges(standing)];
  const isGo = (cue) => starts.some((s) => Math.abs(cue.atSec - s) <= 1);
  const sorted = cues
    .map((c) => ({ ...c, atSec: clamp(c.atSec, 0, last) }))
    .sort((a, b) => a.atSec - b.atSec);
  const kept = [];
  for (const cue of sorted) {
    const prev = kept[kept.length - 1];
    if (prev && cue.atSec - prev.atSec < MIN_CUE_GAP_SEC) {
      if (isGo(cue) && !isGo(prev)) kept[kept.length - 1] = cue;
      continue;
    }
    kept.push(cue);
  }
  return kept;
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

function capitalize(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
