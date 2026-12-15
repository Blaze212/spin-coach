export const SETTLE_MS = 12_000;
export const SUSTAIN_MS = 8_000;
export const GAP_MS = 25_000;
const CADENCE_LOW_SLACK = 3;
const CADENCE_HIGH_SLACK = 8;
const GEAR_HIGH_SLACK = 1;
const MIN_PERIOD_LEFT_MS = 5_000;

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
  if (reading.gear < lo) return `You're in gear ${reading.gear}. Bump up to ${lo}.`;
  if (reading.gear > hi + GEAR_HIGH_SLACK) return `You're in gear ${reading.gear}. Drop to ${hi}.`;
  return null;
}

function cadenceProblem(reading, track) {
  const [lo, hi] = track.cadence;
  if (reading.cadence < lo - CADENCE_LOW_SLACK) return `Cadence ${reading.cadence}. Lift it to ${lo}.`;
  if (reading.cadence > hi + CADENCE_HIGH_SLACK) return `Cadence ${reading.cadence}. Settle it back to ${hi}.`;
  return null;
}

export function emptyNudgeState() {
  return { gearOffSince: null, cadenceOffSince: null, lastNudgeAt: -Infinity, period: null };
}

export function nextNudge(state, { reading, track, positionMs, now, period = null }) {
  const gearText = gearProblem(reading, track);
  const cadenceText = cadenceProblem(reading, track);
  const key = period?.key ?? null;
  const kept = key === (state.period ?? null) ? state : emptyNudgeState();
  const next = {
    gearOffSince: gearText ? (kept.gearOffSince ?? now) : null,
    cadenceOffSince: cadenceText ? (kept.cadenceOffSince ?? now) : null,
    lastNudgeAt: state.lastNudgeAt,
    period: key,
  };
  if (positionMs < SETTLE_MS || now - state.lastNudgeAt < GAP_MS) return { state: next, text: null };
  if (period && period.leftMs < MIN_PERIOD_LEFT_MS) return { state: next, text: null };
  const sustained = (since) => since !== null && now - since >= SUSTAIN_MS;
  const text = sustained(next.gearOffSince) ? gearText : sustained(next.cadenceOffSince) ? cadenceText : null;
  if (!text) return { state: next, text: null };
  return { state: { gearOffSince: null, cadenceOffSince: null, lastNudgeAt: now, period: key }, text };
}
