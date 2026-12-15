import { copyMissingRides, fetchRideIndex, listRides, mergeRides, openRide, postRideFile, rejectedNote } from "./history.js";
import { HR_ZONES, ZONES, coachNote, previousRide, summarize } from "./metrics.js";
import { HR_ZONE_COLORS, ZONE_COLORS, reviewChart } from "./dials.js";
import { TYPES, rideType } from "./targets.js";
import { formatDuration } from "./ride.js";
import { dropText } from "./bike.js";

const $ = (id) => document.getElementById(id);
const KEYS = {
  gear: "blocks = target gear · line = your gear",
  power: "line = your power · dashed = FTP",
  cadence: "bands = target cadence · line = your cadence",
  hr: "line = your heart rate · top = your max heart rate",
};

function storage() {
  try {
    return localStorage;
  } catch {
    return { getItem: () => null };
  }
}

async function loadRide(entry) {
  if (!entry || Array.isArray(entry.samples)) return entry ?? null;
  try {
    const res = await fetch(`history/${encodeURIComponent(entry.file)}`, { cache: "no-store" });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

const local = listRides(storage());
const index = await fetchRideIndex();
const rides = mergeRides(local, index ?? []);
const shortDate = (ms) => new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
if (index) copyMissingRides(local, index, postRideFile).then(({ rejected }) => showUnsaved(rejectedNote(rejected, shortDate)));
const params = new URLSearchParams(location.search);
let record = null;
let prev = null;
let metric = "gear";

async function show(rec) {
  record = rec;
  prev = await loadRide(previousRide(rides, record));
}

function showUnsaved(note) {
  $("unsaved").textContent = note;
  $("unsaved").classList.toggle("hidden", !note);
}

function el(tag, props = {}, ...kids) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids);
  return node;
}

function dateText(ms) {
  return new Date(ms).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

function stat(label, value, unit) {
  return el("div", { className: "card" }, el("small", { textContent: label }), el("b", {}, value == null ? "--" : String(value), " ", el("span", { textContent: unit })));
}

function zoneSummary(barId, keyId, mins, zones, colors) {
  $(barId).replaceChildren(
    ...mins.map((min, i) => Object.assign(el("div"), { style: `flex: ${min} 1 0; background: ${colors[i]}`, title: `Zone ${i + 1} · ${zones[i].name}: ${min} min` })),
  );
  $(keyId).replaceChildren(...mins.map((min, i) => el("span", {}, Object.assign(el("i"), { style: `background: ${colors[i]}` }), `Z${i + 1} ${min}m`)));
}

function renderChart() {
  $("chart").innerHTML = reviewChart(record, metric);
  $("key").textContent = KEYS[metric];
  document.querySelectorAll("[data-metric]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.metric === metric)));
}

function render() {
  const sum = summarize(record);
  const total = record.tracks.reduce((a, t) => a + t.durationMs, 0);
  $("when").textContent = `Ride review · ${dateText(record.startedAt)}`;
  $("title").replaceChildren(record.title, " ", el("span", { textContent: `· ${formatDuration(sum.durationMs)} of ${formatDuration(total)} · ${record.tracks.length} songs` }));

  const drops = dropText(record.drops);
  $("drops").textContent = drops;
  $("drops").classList.toggle("hidden", !drops);

  const vs = $("vs");
  vs.classList.toggle("hidden", !prev);
  if (prev) {
    const diff = sum.kj - summarize(prev).kj;
    vs.className = `vs ${diff >= 0 ? "up" : "down"}`;
    vs.textContent = `${diff >= 0 ? "+" : "−"}${Math.abs(diff)} kJ vs your last ride`;
  }

  const hasHr = sum.hrZoneMin != null;
  $("hr-tab").classList.toggle("hidden", !hasHr);
  if (!hasHr && metric === "hr") metric = "gear";
  renderChart();
  const used = new Set(record.tracks.map(rideType));
  $("legend").replaceChildren(
    ...Object.entries(TYPES)
      .filter(([k]) => used.has(k))
      .map(([k, name]) => el("span", {}, Object.assign(el("i"), { style: `background: var(--${k})` }), name)),
  );
  $("axis").replaceChildren(...[0, 1, 2, 3, 4, 5].map((i) => el("span", { textContent: formatDuration((total * i) / 5) })));

  $("stats").replaceChildren(
    stat("Avg power", sum.avgPower, "W"),
    stat("Total work", sum.kj, "kJ"),
    stat("Avg cadence", sum.avgCadence, "rpm"),
    stat("Max heart rate", sum.maxHr, "bpm"),
    stat("Calories", sum.kcal, "kcal"),
    stat("Distance", sum.distance, record.distanceUnit ?? "mi"),
  );

  zoneSummary("zonebar", "zonekey", sum.zoneMin, ZONES, ZONE_COLORS);
  $("hr-zones").classList.toggle("hidden", !hasHr);
  if (hasHr) zoneSummary("hr-zonebar", "hr-zonekey", sum.hrZoneMin, HR_ZONES, HR_ZONE_COLORS);
  $("gear-on").textContent = sum.gearOnPct == null ? "--" : `${sum.gearOnPct}%`;
  $("cad-on").textContent = sum.cadenceOnPct == null ? "--" : `${sum.cadenceOnPct}%`;
  $("note").textContent = coachNote(sum);

  $("songs").replaceChildren(
    ...sum.songs.map((s) => {
      const you = s.avgGear == null ? "--" : `${s.avgGear}${s.gearOff ? ` (${s.gearOff > 0 ? "+" : "−"}${Math.abs(s.gearOff)})` : ""}`;
      return el(
        "tr",
        { title: s.label },
        el("td", {}, Object.assign(el("i"), { style: `background: var(--${s.type})` })),
        el("td", { textContent: s.name }),
        el("td", { textContent: s.target }),
        el("td", { textContent: you, className: s.gearOff == null ? "" : s.gearOff === 0 ? "ok" : "off" }),
        el("td", { textContent: s.avgCadence ?? "--" }),
        el("td", { textContent: s.avgPower ?? "--" }),
      );
    }),
  );
}

async function init() {
  const first = await openRide(rides, params.get("id"), loadRide);
  if (!first) {
    $("empty").classList.remove("hidden");
    return;
  }
  await show(first);
  $("review").classList.remove("hidden");
  rides.forEach((r) => $("pick").add(new Option(`${r.title} · ${dateText(r.startedAt)}`, r.id, false, r.id === record.id)));
  $("pick").addEventListener("change", async (e) => {
    const rec = await loadRide(rides.find((r) => r.id === e.target.value));
    if (!rec) {
      e.target.value = record.id;
      return;
    }
    await show(rec);
    history.replaceState(null, "", `?id=${encodeURIComponent(record.id)}`);
    render();
  });
  document.querySelectorAll("[data-metric]").forEach((b) =>
    b.addEventListener("click", () => {
      metric = b.dataset.metric;
      renderChart();
    }),
  );
  render();
}

init();
