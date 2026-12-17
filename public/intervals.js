export const SHORT_REST_SEC = 20;

export function intervalLabels(iv) {
  const recovers = iv.restSec >= SHORT_REST_SEC;
  return { before: "Get ready", work: recovers ? "Sprint" : "Work", rest: recovers ? "Recover" : "Rest", done: "Done" };
}

export function validIntervals(iv) {
  if (!iv || typeof iv !== "object") return null;
  const { startSec, workSec, restSec, rounds } = iv;
  const ok = [startSec, workSec, restSec, rounds].every((n) => Number.isInteger(n) && n >= 0) && workSec > 0 && rounds > 0;
  return ok ? { startSec, workSec, restSec, rounds } : null;
}

export function intervalAt(iv, sec) {
  if (sec < iv.startSec) return { phase: "before", round: 1, rounds: iv.rounds, remaining: iv.startSec - sec };
  const period = iv.workSec + iv.restSec;
  const t = sec - iv.startSec;
  const round = Math.floor(t / period) + 1;
  const within = t - (round - 1) * period;
  if (round > iv.rounds || (round === iv.rounds && within >= iv.workSec)) {
    return { phase: "done", round: iv.rounds, rounds: iv.rounds, remaining: 0 };
  }
  if (within < iv.workSec) return { phase: "work", round, rounds: iv.rounds, remaining: iv.workSec - within };
  return { phase: "rest", round, rounds: iv.rounds, remaining: period - within };
}

export function beepFor(prev, next) {
  if (!next || next.phase === "done") return prev && prev.phase === "work" && next?.phase === "done" ? "end" : null;
  if (prev && prev.phase !== next.phase) return next.phase === "work" ? "go" : next.phase === "rest" ? "rest" : null;
  if (next.phase !== "work") {
    const whole = Math.ceil(next.remaining);
    const prevWhole = prev ? Math.ceil(prev.remaining) : null;
    if (whole <= 3 && whole >= 1 && whole !== prevWhole) return "tick";
  }
  return null;
}
