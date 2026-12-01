import { blockStarts, matchesSearch, patternStats, usageCounts } from "./knowledge.js";
import { DEFAULT_BASE, clampGear, describeGear, describeRamp } from "./gears.js";

const $ = (id) => document.getElementById(id);
const SVG_NS = "http://www.w3.org/2000/svg";
const catColor = (cat) => `var(--cat-${cat})`;

const view = { base: DEFAULT_BASE, length: "all", category: "all" };

function readBase() {
  try {
    return clampGear(Number(localStorage.getItem("base_gear")) || DEFAULT_BASE);
  } catch {
    return DEFAULT_BASE;
  }
}

function saveBase(base) {
  try {
    localStorage.setItem("base_gear", String(base));
  } catch {
    /* storage unavailable */
  }
}

function el(tag, props = {}, children = []) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...[].concat(children).filter((c) => c !== null && c !== undefined));
  return node;
}

function svg(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
  return node;
}

function chip(text, cat) {
  const c = el("span", { className: "chip", textContent: text });
  c.style.background = catColor(cat);
  return c;
}

async function load() {
  const [acts, pats] = await Promise.all([
    fetch("knowledge/activities.json").then((r) => r.json()),
    fetch("knowledge/class-patterns.json").then((r) => r.json()),
  ]);
  return { ...acts, ...pats };
}

function profile(pattern, byId) {
  const W = 600;
  const H = 96;
  const plot = 80;
  const scale = W / pattern.minutes;
  const root = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "profile", role: "img", "aria-label": `Effort profile for ${pattern.name}` });
  [2, 4, 6, 8].forEach((r) => {
    const y = plot - (r / 10) * plot;
    root.append(svg("line", { x1: 0, x2: W, y1: y, y2: y, stroke: "var(--line)", "stroke-width": 1 }));
  });
  const starts = blockStarts(pattern);
  pattern.blocks.forEach((b, i) => {
    const a = byId.get(b.activity);
    const h = (b.rpe / 10) * plot;
    const rect = svg("rect", {
      x: starts[i] * scale + 1,
      y: plot - h,
      width: Math.max(1, b.min * scale - 2),
      height: h,
      rx: 2,
      fill: catColor(a.category),
    });
    const title = svg("title");
    title.textContent = `${starts[i]}–${starts[i] + b.min} min · ${a.name} · RPE ${b.rpe} · ${describeGear(a.gear, view.base)}`;
    rect.append(title);
    root.append(rect);
  });
  for (let m = 0; m <= pattern.minutes; m += 15) {
    const label = svg("text", {
      x: Math.min(W - 2, Math.max(2, m * scale)),
      y: H - 2,
      fill: "var(--muted)",
      "font-size": 11,
      "text-anchor": m === 0 ? "start" : m === pattern.minutes ? "end" : "middle",
    });
    label.textContent = `${m}′`;
    root.append(label);
  }
  return root;
}

function patternCard(p, byId) {
  const s = patternStats(p);
  const starts = blockStarts(p);
  const blocks = el(
    "ol",
    { className: "blocks" },
    p.blocks.map((b, i) => {
      const a = byId.get(b.activity);
      return el("li", {}, [
        el("span", { className: "t", textContent: `${starts[i]}′` }),
        el("span", {}, [chip(a.name, a.category), b.note ? el("span", { className: "muted small", textContent: ` ${b.note}` }) : null]),
        el("span", { className: "muted small", textContent: `${b.min} min · RPE ${b.rpe} · ${describeGear(a.gear, view.base)}` }),
      ]);
    }),
  );
  return el("div", { className: "panel", id: `p-${p.id}` }, [
    el("div", { className: "card-head" }, [
      el("h3", { textContent: p.name }),
      el("span", { className: "badge", textContent: `${p.minutes} min` }),
      el("span", { className: "badge", textContent: p.focus }),
    ]),
    el("div", { className: "muted small", textContent: p.goal, style: "margin-top:4px" }),
    profile(p, byId),
    el("div", { className: "stats" }, [
      el("span", {}, [el("b", { textContent: `${s.hardMin} min` }), " hard (RPE 8+)"]),
      el("span", {}, [el("b", { textContent: String(s.hardSets) }), " hard sets"]),
      s.hardSets ? el("span", {}, ["peaks ", el("b", { textContent: `${Math.round(s.peakAt * 100)}%` }), " of the way in"]) : null,
      el("span", {}, [el("b", { textContent: String(s.avgRpe) }), " average RPE"]),
    ]),
    el("details", {}, [el("summary", { textContent: `${p.blocks.length} blocks` }), blocks]),
  ]);
}

function renderPatterns(data, byId) {
  $("principles").replaceChildren(...data.principles.map((t) => el("li", { textContent: t })));

  const head = el("tr", {}, ["Class", "Length", "Focus", "Hard min", "Hard sets", "Peaks at", "Avg RPE"].map((h) => el("th", { textContent: h })));
  const rows = [...data.patterns]
    .sort((a, b) => a.minutes - b.minutes || a.name.localeCompare(b.name))
    .map((p) => {
      const s = patternStats(p);
      return el("tr", {}, [
        el("td", {}, el("a", { href: `#p-${p.id}`, textContent: p.name })),
        el("td", { textContent: `${p.minutes} min` }),
        el("td", { textContent: p.focus }),
        el("td", { textContent: `${s.hardMin} (${Math.round((s.hardMin / p.minutes) * 100)}%)` }),
        el("td", { textContent: String(s.hardSets) }),
        el("td", { textContent: s.hardSets ? `${Math.round(s.peakAt * 100)}%` : "—" }),
        el("td", { textContent: String(s.avgRpe) }),
      ]);
    });
  $("compare").replaceChildren(el("thead", {}, head), el("tbody", {}, rows));

  $("legend").replaceChildren(
    ...Object.keys(data.categories).map((cat) => {
      const swatch = el("i");
      swatch.style.background = catColor(cat);
      return el("span", {}, [swatch, cat]);
    }),
    el("span", { textContent: "· bar height = effort (RPE)" }),
  );

  const lengths = ["all", ...new Set(data.patterns.map((p) => p.minutes).sort((a, b) => a - b))];
  $("pattern-filters").replaceChildren(
    ...lengths.map((len) =>
      el("button", {
        textContent: len === "all" ? "All lengths" : `${len} min`,
        ariaPressed: String(len === view.length),
        onclick: () => {
          view.length = len;
          renderPatterns(data, byId);
        },
      }),
    ),
  );
  const shown = data.patterns.filter((p) => view.length === "all" || p.minutes === view.length);
  $("patterns").replaceChildren(...shown.map((p) => patternCard(p, byId)));
}

function activityCard(a, used) {
  return el("div", { className: "panel" }, [
    el("div", { className: "card-head" }, [el("h3", { textContent: a.name }), chip(a.category, a.category)]),
    a.aka.length ? el("div", { className: "muted small", textContent: `Also: ${a.aka.join(", ")}` }) : null,
    el("dl", {}, [
      el("dt", { textContent: "Position" }),
      el("dd", { textContent: a.position }),
      el("dt", { textContent: "Cadence" }),
      el("dd", { textContent: `${a.cadence[0]}–${a.cadence[1]} RPM` }),
      el("dt", { textContent: "Gear" }),
      el("dd", { textContent: describeGear(a.gear, view.base) }),
      a.ramp ? el("dt", { textContent: "Ramp" }) : null,
      a.ramp ? el("dd", { textContent: describeRamp(a.ramp, view.base) }) : null,
      el("dt", { textContent: "Effort" }),
      el("dd", { textContent: `RPE ${a.rpe[0]}${a.rpe[1] !== a.rpe[0] ? `–${a.rpe[1]}` : ""}` }),
      el("dt", { textContent: "Length" }),
      el("dd", { textContent: a.duration }),
      el("dt", { textContent: "Music" }),
      el("dd", { textContent: a.music }),
      el("dt", { textContent: "Used in" }),
      el("dd", { textContent: used ? `${used} class pattern${used === 1 ? "" : "s"}` : "none yet" }),
    ]),
    el("div", { className: "small", textContent: a.howTo }),
    el("ul", { className: "cues" }, a.cues.map((c) => el("li", { textContent: `“${c}”` }))),
    a.safety ? el("div", { className: "warn", textContent: `⚠ ${a.safety}` }) : null,
  ]);
}

function renderActivities(data) {
  const used = usageCounts(data.patterns);
  const cats = ["all", ...Object.keys(data.categories)];
  $("activity-filters").replaceChildren(
    ...cats.map((cat) =>
      el("button", {
        textContent: cat === "all" ? `All (${data.activities.length})` : `${cat} (${data.activities.filter((a) => a.category === cat).length})`,
        title: data.categories[cat] ?? "",
        ariaPressed: String(cat === view.category),
        onclick: () => {
          view.category = cat;
          renderActivities(data);
        },
      }),
    ),
  );
  const q = $("search").value;
  const shown = data.activities.filter((a) => (view.category === "all" || a.category === view.category) && matchesSearch(a, q));
  $("activities").replaceChildren(
    ...(shown.length ? shown.map((a) => activityCard(a, used.get(a.id) ?? 0)) : [el("div", { className: "muted", textContent: "No matches." })]),
  );
}

function bindTabs() {
  document.querySelectorAll("[data-tab]").forEach((btn) =>
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-tab]").forEach((b) => {
        const on = b === btn;
        b.setAttribute("aria-selected", String(on));
        $(`tab-${b.dataset.tab}`).classList.toggle("hidden", !on);
      });
    }),
  );
}

const data = await load();
const byId = new Map(data.activities.map((a) => [a.id, a]));
const renderAll = () => {
  renderPatterns(data, byId);
  renderActivities(data);
};
view.base = readBase();
$("base-gear").value = view.base;
$("base-gear").addEventListener("change", (e) => {
  view.base = clampGear(Number(e.target.value) || DEFAULT_BASE);
  e.target.value = view.base;
  saveBase(view.base);
  renderAll();
});
$("search").addEventListener("input", () => renderActivities(data));
bindTabs();
renderAll();
