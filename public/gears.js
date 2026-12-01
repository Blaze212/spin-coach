export const MIN_GEAR = 1;
export const MAX_GEAR = 24;
export const DEFAULT_BASE = 10;

export function clampGear(g) {
  return Math.min(MAX_GEAR, Math.max(MIN_GEAR, Math.round(g)));
}

export function toGears([lo, hi], base = DEFAULT_BASE) {
  return [clampGear(base + lo), clampGear(base + hi)];
}

function signed(n) {
  return n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0";
}

export function describeGear([lo, hi], base = DEFAULT_BASE) {
  const [a, b] = toGears([lo, hi], base);
  const offsets = lo === 0 && hi === 0 ? "flat road" : `flat ${signed(lo)}${hi !== lo ? ` to ${signed(hi)}` : ""}`;
  const gears = a === b ? `gear ${a}` : `gears ${a}–${b}`;
  return `${offsets} · ${gears}`;
}

export function spokenGear([lo, hi], base = DEFAULT_BASE) {
  const [a, b] = toGears([lo, hi], base);
  const gears = a === b ? `gear ${a}` : `gear ${a} to ${b}`;
  if (lo === 0 && hi === 0) return `flat road, ${gears}`;
  const dir = lo >= 0 ? "plus" : "minus";
  return `flat road ${dir} ${Math.abs(lo)}, ${gears}`;
}

export function rampSequence(ramp, base = DEFAULT_BASE) {
  const start = clampGear(base + ramp.startOffset);
  const peak = clampGear(base + ramp.peakOffset);
  const step = Math.max(1, ramp.step ?? 1);
  const climb = (from) => {
    const out = [];
    for (let g = from; g < peak; g += step) out.push(g);
    out.push(peak);
    return out;
  };
  const seq = climb(start);
  if (!ramp.dropBy) return seq;
  const dropped = clampGear(peak - ramp.dropBy);
  return [...seq, ...climb(dropped)];
}

export function describeRamp(ramp, base = DEFAULT_BASE) {
  const seq = rampSequence(ramp, base);
  const [lo, hi] = ramp.everySec;
  const every = lo === hi ? `${lo} s` : `${lo}–${hi} s`;
  if (!ramp.dropBy) return `${seq[0]} → ${seq.at(-1)}, +${ramp.step ?? 1} every ${every}`;
  const peakIndex = seq.indexOf(seq.at(-1));
  return `${seq[0]} → ${seq[peakIndex]}, drop to ${seq[peakIndex + 1]}, back to ${seq.at(-1)}, +${ramp.step ?? 1} every ${every}`;
}
