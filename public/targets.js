import { clampGear, toGears } from "./gears.js";
import { SHORT_REST_SEC, intervalAt } from "./intervals.js";
import { PHASES } from "./phases.js";

const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14 };
const NUM = `(\\d+|${Object.keys(WORDS).join("|")})`;
const toNum = (w) => Number(w) || WORDS[w] || 1;

export const TYPES = {
  easy: "Easy",
  flat: "Flat / tempo",
  climb: "Climb",
  intervals: "Intervals",
  sprint: "Sprint",
};

export const POSITION_LABELS = { seated: "Seated", standing: "Standing" };

const CLIMB_RPM_PER_GEAR = 2;
const STANDING_RPM_DROP = 5;
const CLIMB_MIN_RPM = 50;

const PHASE_TYPE = { warmup: "easy", recovery: "easy", cooldown: "easy", endurance: "flat", tempo: "flat", climb: "climb", sprint: "sprint" };

export function rideType(track) {
  if (track.intervals) return "intervals";
  return PHASE_TYPE[track.phase] ?? "flat";
}

export function gearFromCue(text, current, base) {
  const t = text.toLowerCase();
  if (/\bnext\b/.test(t)) return null;
  const gear = t.match(/\bgear (\d+)\b/);
  if (gear) return Number(gear[1]);
  const offset = t.match(new RegExp(`\\b(plus|minus) ${NUM}\\b`));
  if (offset) return base + (offset[1] === "plus" ? 1 : -1) * toNum(offset[2]);
  if (/\bflat road\b/.test(t)) return base;
  const drop = t.match(new RegExp(`\\bdrop ${NUM}\\b`));
  if (drop) return current - toNum(drop[1]);
  const bump = t.match(new RegExp(`\\b(?:bump|add)(?: ${NUM})?\\b`));
  if (bump) return current + (bump[1] ? toNum(bump[1]) : 1);
  return null;
}

export function gearSteps(track, base) {
  const [lo, hi] = track.gear;
  const fit = (g) => Math.min(hi, Math.max(lo, clampGear(g)));
  const steps = [{ atSec: 0, gear: lo }];
  const until = track.intervals?.startSec ?? Infinity;
  for (const cue of (track.cues ?? []).filter((c) => c.atSec < until)) {
    const current = steps.at(-1).gear;
    const next = gearFromCue(cue.text, current, base);
    if (next == null) continue;
    const gear = fit(next);
    if (cue.atSec <= 5) Object.assign(steps[0], { gear, called: true });
    else if (gear !== current) steps.push({ atSec: cue.atSec, gear });
  }
  return steps;
}

function followsSteps(steps) {
  return steps.length > 1 || !!steps[0].called;
}

export function stepAt(steps, sec) {
  let index = 0;
  steps.forEach((s, i) => {
    if (s.atSec <= sec) index = i;
  });
  return index;
}

export function targetGearText(track, steps, sec) {
  if (followsSteps(steps)) return String(steps[stepAt(steps, sec)].gear);
  const [lo, hi] = track.gear;
  return lo === hi ? String(lo) : `${lo}–${hi}`;
}

export function gearDiff(gear, track, steps, sec) {
  if (gear == null) return null;
  if (followsSteps(steps)) return gear - steps[stepAt(steps, sec)].gear;
  const [lo, hi] = track.gear;
  return gear < lo ? gear - lo : gear > hi ? gear - hi : 0;
}

export function nextGearChange(steps, sec) {
  const i = steps.findIndex((s) => s.atSec > sec);
  if (i < 0) return null;
  return { index: i, inSec: steps[i].atSec - sec, from: steps[i - 1].gear, to: steps[i].gear };
}

function positionAt(standing, sec) {
  return standing.some((s) => sec >= s.startSec && sec < s.endSec) ? "standing" : "seated";
}

function climbCadence([lo, hi], gearsUp, standing) {
  const want = CLIMB_RPM_PER_GEAR * Math.max(0, gearsUp) + (standing ? STANDING_RPM_DROP : 0);
  const drop = Math.max(0, Math.min(want, lo - CLIMB_MIN_RPM));
  return [lo - drop, hi - drop];
}

function climbTargets(track, steps, sec) {
  const position = positionAt(track.standing, sec);
  const gearsUp = steps[stepAt(steps, sec)].gear - steps[0].gear;
  const cadence = climbCadence(track.cadence, gearsUp, position === "standing");
  return { cadence, gear: track.gear, steps, period: null, position };
}

const EASY_CADENCE = [60, 95];

function easyCadence([lo, hi]) {
  return [Math.min(lo, EASY_CADENCE[0]), Math.max(hi, EASY_CADENCE[1])];
}

export function targetsAt(track, steps, sec, base) {
  if (Array.isArray(track.standing)) return climbTargets(track, steps, sec);
  const now = track.intervals ? intervalAt(track.intervals, sec) : null;
  const leftMs = now?.phase === "done" ? track.durationMs - sec * 1000 : now?.remaining * 1000;
  const period = now ? { key: `${now.phase}:${now.round}`, leftMs } : null;
  if (!now && track.phase === "recovery") return { cadence: easyCadence(track.cadence), gear: track.gear, steps, period, easy: true };
  if (!now || now.phase === "work") return { cadence: track.cadence, gear: track.gear, steps, period };
  const cadence = easyCadence(PHASES.recovery.cadence);
  if (now.phase === "rest" && track.intervals.restSec < SHORT_REST_SEC) return { cadence, gear: track.gear, steps, period, easy: true };
  const gear = toGears(PHASES.recovery.gear, base);
  return { cadence, gear, steps: [{ atSec: 0, gear: gear[0] }], period, easy: true };
}
