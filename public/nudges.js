export const SETTLE_MS = 12_000;
export const SUSTAIN_MS = 8_000;
export const GAP_MS = 25_000;
const CADENCE_LOW_SLACK = 3;
const CADENCE_HIGH_SLACK = 8;
const GEAR_HIGH_SLACK = 1;
const MIN_PERIOD_LEFT_MS = 5_000;

export const NUDGES = {
  gearLow: [
    (n) => `Too light for this one. Find gear ${n}.`,
    (n) => `Give me a little more on the bike. Gear ${n}.`,
    (n) => `You've lost the gear. Bring it back up to ${n}.`,
  ],
  gearHigh: [
    (n) => `That's more than we need here. Come down to gear ${n}.`,
    (n) => `Ease it back. Gear ${n} is plenty.`,
    (n) => `Too heavy for this one. Take it down to ${n}.`,
  ],
  cadenceLow: [
    (n) => `Legs are slowing down. Get back up to ${n}.`,
    (n) => `Quicker feet. I want to see ${n}.`,
    (n) => `Come on, pick it up. Back to ${n}.`,
  ],
  cadenceHigh: [
    (n) => `Easy, you're running away from it. Bring the legs back to ${n}.`,
    (n) => `Slow the legs down a touch. ${n} is plenty.`,
    (n) => `Stay in control. Settle at ${n}.`,
  ],
};

export function targetStatus(reading, track) {
  const [cLo, cHi] = track.cadence;
  const [gLo, gHi] = track.gear;
  const cadence = reading.cadence < cLo ? "low" : reading.cadence > cHi ? "high" : "ok";
  const gear = reading.gear == null ? null : reading.gear < gLo ? "low" : reading.gear > gHi ? "high" : "ok";
  return { cadence, gear };
}

function gearProblem(reading, track) {
  if (reading.gear == null) return null;
  const [lo, hi] = track.gear;
  if (reading.gear < lo && !track.easy) return { kind: "gearLow", goal: lo };
  if (reading.gear > hi + GEAR_HIGH_SLACK) return { kind: "gearHigh", goal: hi };
  return null;
}

function cadenceProblem(reading, track) {
  if (track.easy) return null;
  const [lo, hi] = track.cadence;
  if (reading.cadence < lo - CADENCE_LOW_SLACK) return { kind: "cadenceLow", goal: lo };
  if (reading.cadence > hi + CADENCE_HIGH_SLACK) return { kind: "cadenceHigh", goal: hi };
  return null;
}

export function emptyNudgeState() {
  return { gearOffSince: null, cadenceOffSince: null, lastNudgeAt: -Infinity, period: null, count: 0 };
}

export function nextNudge(state, { reading, track, positionMs, now, period = null }) {
  const gear = gearProblem(reading, track);
  const cadence = cadenceProblem(reading, track);
  const key = period?.key ?? null;
  const kept = key === (state.period ?? null) ? state : emptyNudgeState();
  const next = {
    gearOffSince: gear ? (kept.gearOffSince ?? now) : null,
    cadenceOffSince: cadence ? (kept.cadenceOffSince ?? now) : null,
    lastNudgeAt: state.lastNudgeAt,
    period: key,
    count: state.count,
  };
  if (positionMs < SETTLE_MS || now - state.lastNudgeAt < GAP_MS) return { state: next, text: null };
  if (period && period.leftMs < MIN_PERIOD_LEFT_MS) return { state: next, text: null };
  const sustained = (since) => since !== null && now - since >= SUSTAIN_MS;
  const problem = sustained(next.gearOffSince) ? gear : sustained(next.cadenceOffSince) ? cadence : null;
  if (!problem) return { state: next, text: null };
  const lines = NUDGES[problem.kind];
  const text = lines[state.count % lines.length](problem.goal);
  return { state: { gearOffSince: null, cadenceOffSince: null, lastNudgeAt: now, period: key, count: state.count + 1 }, text };
}
