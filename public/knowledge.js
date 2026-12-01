export const HARD_RPE = 8;
export const EASY_RPE = 3;

export function patternStats(pattern) {
  let hardMin = 0;
  let easyMin = 0;
  let hardSets = 0;
  let weighted = 0;
  let inHard = false;
  for (const b of pattern.blocks) {
    weighted += b.rpe * b.min;
    if (b.rpe <= EASY_RPE) easyMin += b.min;
    const hard = b.rpe >= HARD_RPE;
    if (hard) hardMin += b.min;
    if (hard && !inHard) hardSets += 1;
    inHard = hard;
  }
  return {
    hardMin,
    easyMin,
    hardSets,
    avgRpe: Math.round((weighted / pattern.minutes) * 10) / 10,
    peakAt: peakStart(pattern) / pattern.minutes,
  };
}

export function peakStart(pattern) {
  const peak = Math.max(...pattern.blocks.map((b) => b.rpe));
  const starts = blockStarts(pattern);
  const last = pattern.blocks.findLastIndex((b) => b.rpe === peak);
  return starts[last];
}

export function blockStarts(pattern) {
  let t = 0;
  return pattern.blocks.map((b) => {
    const start = t;
    t += b.min;
    return start;
  });
}

export function usageCounts(patterns) {
  const counts = new Map();
  for (const p of patterns) {
    for (const id of new Set(p.blocks.map((b) => b.activity))) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

export function matchesSearch(activity, query) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [activity.name, activity.id, activity.category, ...activity.aka].some((s) => s.toLowerCase().includes(q));
}
