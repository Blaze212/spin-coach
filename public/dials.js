import { DEFAULT_MAX_HR, HR_ZONES, ZONES, ZONE_MAX_PCT, arcPath, dialAngle, hrZoneIndex, parseMaxHr, polar, windowPoints, zoneIndex } from "./metrics.js";
import { DEFAULT_BASE } from "./gears.js";
import { rideType, targetsAt } from "./targets.js";

export const CADENCE_RANGE = [40, 130];
export const ZONE_COLORS = ["#5b6b7f", "#3f6fd8", "#1fa8a0", "#5fa845", "#e0a33a", "#d9662f", "#d93a5b"];
export const HR_ZONE_COLORS = [ZONE_COLORS[0], ZONE_COLORS[1], ZONE_COLORS[3], ZONE_COLORS[5], ZONE_COLORS[6]];
export const HR_COLOR = "#f2768f";

function needle(deg) {
  const [x, y] = polar(deg, 84);
  return `<line x1="130" y1="130" x2="${x}" y2="${y}" stroke="#f2f4f7" stroke-width="5" stroke-linecap="round"/><circle cx="130" cy="130" r="9" fill="#f2f4f7"/>`;
}

export function cadenceDial(cadence, [lo, hi] = [0, 0]) {
  const [min, max] = CADENCE_RANGE;
  const parts = [`<path d="${arcPath(-135, 135)}" fill="none" stroke="#2b2f3a" stroke-width="20" stroke-linecap="round"/>`];
  if (hi > lo) parts.push(`<path d="${arcPath(dialAngle(lo, min, max), dialAngle(hi, min, max))}" fill="none" stroke="#2e9e6b" stroke-opacity="0.6" stroke-width="20"/>`);
  if (cadence != null) {
    const a = dialAngle(cadence, min, max);
    if (a > -135) parts.push(`<path d="${arcPath(-135, a)}" fill="none" stroke="#6e93f0" stroke-width="8" stroke-linecap="round"/>`);
    parts.push(needle(a));
  }
  return parts.join("");
}

export function powerDial(power, ftp) {
  const current = power == null ? -1 : zoneIndex(power, ftp);
  const bounds = [...ZONES.map((z) => z.from), ZONE_MAX_PCT];
  const arcs = ZONES.map((_, i) => {
    const d = arcPath(dialAngle(bounds[i], 0, ZONE_MAX_PCT), dialAngle(bounds[i + 1], 0, ZONE_MAX_PCT));
    return `<path d="${d}" fill="none" stroke="${ZONE_COLORS[i]}" stroke-opacity="${i === current ? 1 : 0.3}" stroke-width="20"/>`;
  });
  if (power != null) arcs.push(needle(dialAngle((power / ftp) * 100, 0, ZONE_MAX_PCT)));
  return arcs.join("");
}

const HR_FLOOR = 60;
const hrFrac = (h, maxHr) => Math.min(1, Math.max(0, (h - HR_FLOOR) / (maxHr - HR_FLOOR)));

export function recentGraph(samples, nowT, ftp, maxHr = DEFAULT_MAX_HR) {
  const powerY = (p) => 150 - Math.min(1, p / (ftp * 2)) * 140;
  const cadY = (c) => 150 - Math.min(1, Math.max(0, (c - 40) / 90)) * 140;
  const power = windowPoints(samples, nowT, "p", powerY);
  const cadence = windowPoints(samples, nowT, "c", cadY);
  const heart = windowPoints(samples, nowT, "h", (h) => 150 - hrFrac(h, maxHr) * 140);
  const line = (pts, color, w) => `<polyline points="${pts}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`;
  const area = (pts) => `<polygon points="${pts.split(" ")[0].split(",")[0]},150 ${pts} ${pts.split(" ").at(-1).split(",")[0]},150" fill="#e0a33a" fill-opacity="0.16"/>`;
  const ftpLine = `<line x1="0" x2="880" y1="${powerY(ftp).toFixed(1)}" y2="${powerY(ftp).toFixed(1)}" stroke="#2b2f3a" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/>`;
  const svg = ftpLine + power.map(area).join("") + power.map((p) => line(p, "#ebc274", 2.5)).join("") + cadence.map((c) => line(c, "#8fa9f2", 2)).join("") + heart.map((h) => line(h, HR_COLOR, 2)).join("");
  return { svg, hrRuns: heart.length };
}

export function hrBar(bpm, maxHr) {
  const current = bpm == null ? -1 : hrZoneIndex(bpm, maxHr);
  const y = (pct) => 150 - ((Math.min(100, Math.max(50, pct)) - 50) / 50) * 150;
  const bounds = [...HR_ZONES.map((z) => z.from), 100];
  const parts = HR_ZONES.map((_, i) => {
    const top = y(bounds[i + 1]);
    return `<rect x="0" y="${top.toFixed(1)}" width="24" height="${(y(bounds[i]) - top - 1).toFixed(1)}" fill="${HR_ZONE_COLORS[i]}" fill-opacity="${i === current ? 1 : 0.3}"/>`;
  });
  if (bpm != null) {
    const my = y((bpm / maxHr) * 100).toFixed(1);
    parts.push(`<line x1="0" x2="24" y1="${my}" y2="${my}" stroke="#f2f4f7" stroke-width="3" vector-effect="non-scaling-stroke"/>`);
  }
  return parts.join("");
}

const CHART_W = 1216;
const CHART_H = 250;
const GAP_MS = 5000;
const TYPE_VAR = (track) => `var(--${rideType(track)})`;

export function tracePath(samples, key, x, y) {
  let d = "";
  let prev = null;
  for (const s of samples) {
    if (s[key] == null) {
      prev = null;
      continue;
    }
    d += `${prev && s.t - prev.t <= GAP_MS ? "L" : "M"}${x(s.t).toFixed(1)} ${y(s[key]).toFixed(1)} `;
    prev = s;
  }
  return d.trim();
}

function cadenceBands(track, base) {
  const durationSec = track.durationMs / 1000;
  const bands = [];
  for (let sec = 0; sec < durationSec; sec++) {
    const [lo, hi] = targetsAt(track, track.steps, sec, base).cadence;
    const end = Math.min(sec + 1, durationSec);
    const last = bands.at(-1);
    if (last && last.lo === lo && last.hi === hi) last.end = end;
    else bands.push({ start: sec, end, lo, hi });
  }
  return bands;
}

export function reviewChart(record, metric) {
  const total = record.tracks.reduce((sum, t) => sum + t.durationMs, 0) || 1;
  const x = (t) => (t / total) * CHART_W;
  const starts = record.tracks.map((_, i) => record.tracks.slice(0, i).reduce((sum, t) => sum + t.durationMs, 0));
  const scales = {
    gear: (g) => CHART_H - (g / 24) * (CHART_H - 20),
    power: (p) => CHART_H - Math.min(1, p / (record.ftp * 2)) * (CHART_H - 20),
    cadence: (c) => CHART_H - Math.min(1, Math.max(0, (c - 40) / 90)) * (CHART_H - 20),
    hr: (h) => CHART_H - hrFrac(h, parseMaxHr(record.maxHr) ?? DEFAULT_MAX_HR) * (CHART_H - 20),
  };
  const y = scales[metric];
  const key = { gear: "g", power: "p", cadence: "c", hr: "h" }[metric];
  const shapes = [];
  record.tracks.forEach((t, i) => {
    const x0 = x(starts[i]);
    const w = x(t.durationMs);
    const color = TYPE_VAR(t);
    if (metric === "gear") {
      t.steps.forEach((s, j) => {
        const end = t.steps[j + 1]?.atSec ?? t.durationMs / 1000;
        const sx = x0 + x(s.atSec * 1000);
        const sw = Math.max(1, x((end - s.atSec) * 1000) - 1.5);
        shapes.push(`<rect x="${sx.toFixed(1)}" y="${y(s.gear).toFixed(1)}" width="${sw.toFixed(1)}" height="${(CHART_H - y(s.gear)).toFixed(1)}" rx="2" style="fill:${color}" fill-opacity="0.8"/>`);
      });
    } else if (metric === "cadence") {
      cadenceBands(t, record.baseGear ?? DEFAULT_BASE).forEach(({ start, end, lo, hi }) => {
        const bx = x0 + x(start * 1000);
        const bw = Math.max(1, x((end - start) * 1000) - 1.5);
        shapes.push(`<rect x="${bx.toFixed(1)}" y="${y(hi).toFixed(1)}" width="${bw.toFixed(1)}" height="${(y(lo) - y(hi)).toFixed(1)}" rx="2" style="fill:${color}" fill-opacity="0.55"/>`);
      });
    } else {
      shapes.push(`<rect x="${x0.toFixed(1)}" y="0" width="${Math.max(1, w - 1.5).toFixed(1)}" height="${CHART_H}" style="fill:${color}" fill-opacity="0.18"/>`);
    }
  });
  const guide = metric === "gear" ? y(record.baseGear) : metric === "power" ? y(record.ftp) : null;
  if (guide != null) shapes.push(`<line x1="0" x2="${CHART_W}" y1="${guide.toFixed(1)}" y2="${guide.toFixed(1)}" stroke="#3a4250" stroke-dasharray="5 5"/>`);
  const d = tracePath(record.samples, key, x, y);
  if (d) shapes.push(`<path d="${d}" fill="none" stroke="#f2f4f7" stroke-width="2.5" stroke-linejoin="round"/>`);
  return shapes.join("");
}
