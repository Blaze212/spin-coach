import { DEFAULT_MODEL, writeSongs } from "./ai.js";
import { postJson } from "./api.js";
import { addSong, emptyPlan, moveSong, outOfDate, planFromRide, previewTrack, removeSong, rideFromPlan, setPhase, writeLines } from "./edit.js";
import { DEFAULT_BASE, clampGear } from "./gears.js";
import { PHASES } from "./phases.js";
import { prefs } from "./prefs.js";
import { formatDuration, keepLastRide, lastRide, rideFromFile, rideToFile, totalMs } from "./ride.js";
import { searchSongs } from "./songs.js";
import * as spotify from "./spotify.js";
import { rideType } from "./targets.js";
import { cueTexts, recordInBatches, recordedFile } from "./voice.js";

const $ = (id) => document.getElementById(id);
const PAGE = 20;
const LIBRARY_HELP = "No songs yet. Import the file Export my library downloads, or refresh from Spotify.";

const myBase = () => clampGear(Number(prefs.get("base_gear")) || DEFAULT_BASE);

const state = {
  plan: emptyPlan(myBase()),
  file: null,
  savedTitle: "",
  savedMark: "",
  savedNote: "",
  borrowedBase: false,
  songs: [],
  shown: PAGE,
  open: new Set(),
  dragging: null,
  manifest: null,
  config: {},
  busy: false,
};

function el(tag, props = {}, ...kids) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids);
  return node;
}

const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const showError = (id, err) => ($(id).textContent = err ? String(err.message ?? err) : "");
const intensity = () => Number($("intensity").value);
const mark = () => JSON.stringify([$("title").value.trim(), state.plan.rows.map((r) => [r.phase, r.track])]);
const isDirty = () => mark() !== state.savedMark;
const okToLeave = () => !isDirty() || confirm("Discard the changes you haven't saved?");

function setStatus(id, text, stale = false) {
  $(id).textContent = text;
  $(id).classList.toggle("stale", stale);
}

function edit(plan) {
  state.plan = plan;
  render();
}

function usePlan(plan, { file = null, title = "", borrowedBase = false } = {}) {
  Object.assign(state, { plan, file, savedTitle: title, borrowedBase, open: new Set() });
  $("title").value = title;
  state.savedMark = mark();
  state.savedNote = "";
  ["open-error", "step-error"].forEach((id) => showError(id, null));
  render();
}

async function busily(errorId, work) {
  const from = document.activeElement;
  showError(errorId, null);
  state.busy = true;
  render();
  try {
    await work();
  } catch (err) {
    showError(errorId, err);
  } finally {
    state.busy = false;
    render();
    (from?.disabled ? document.querySelector(".steps button:not(:disabled)") : from)?.focus();
  }
}

function button(key, text, label, disabled, onclick) {
  const b = el("button", { className: "icon", textContent: text, disabled, onclick, title: label });
  b.setAttribute("aria-label", label);
  b.dataset.key = key;
  return b;
}

function typeSelect(row) {
  const select = el("select", { onchange: (e) => edit(setPhase(state.plan, row.id, e.target.value)) });
  Object.entries(PHASES).forEach(([key, p]) => select.add(new Option(p.label, key, false, key === row.phase)));
  select.setAttribute("aria-label", `Type of ${row.track.name}`);
  select.dataset.key = `type-${row.id}`;
  return select;
}

const range = ([lo, hi]) => (lo === hi ? String(lo) : `${lo}–${hi}`);

function cueList(row, track) {
  const details = el(
    "details",
    { open: state.open.has(row.id), ontoggle: (e) => state.open[e.target.open ? "add" : "delete"](row.id) },
    el("summary", { textContent: count(track.cues.length, "line") }),
    el("ul", {}, ...track.cues.map((c) => el("li", { textContent: `${formatDuration(c.atSec * 1000)}  ${c.text}` }))),
  );
  return details;
}

function makeDraggable(li, grip, row, index) {
  grip.draggable = true;
  grip.ondragstart = (e) => {
    state.dragging = row.id;
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", row.track.name);
    e.dataTransfer.setDragImage(li, 10, 10);
  };
  grip.ondragend = () => (state.dragging = null);
  li.ondragover = (e) => {
    if (state.dragging == null) return;
    e.preventDefault();
    const from = state.plan.rows.findIndex((r) => r.id === state.dragging);
    li.classList.add(from < index ? "below" : "above");
  };
  li.ondragleave = () => li.classList.remove("above", "below");
  li.ondrop = (e) => {
    e.preventDefault();
    li.classList.remove("above", "below");
    if (state.dragging != null) edit(moveSong(state.plan, state.dragging, index));
  };
}

function planRow(row, index, stale) {
  const { plan } = state;
  const track = previewTrack(row, plan.baseGear, intensity());
  const { name } = track;
  const badge = stale.lines.has(row.id) ? "Needs lines" : stale.endings.has(row.id) ? "Next-song line is out of date" : null;
  const label = track.label === PHASES[track.phase].label ? "" : `${track.label} · `;
  const grip = el("span", { className: "grip", textContent: "⠿", title: "Drag to move" });
  const li = el(
    "li",
    {},
    el(
      "div",
      { className: "line" },
      grip,
      el(
        "div",
        { className: "song" },
        el("b", { textContent: `${index + 1}. ${name}`, title: name }),
        el("span", { textContent: `${track.artist} · ${label}${range(track.cadence)} rpm · gear ${range(track.gear)} · ${formatDuration(track.durationMs)}` }),
      ),
      ...(badge ? [el("span", { className: "badge", textContent: badge })] : []),
      typeSelect(row),
      button(`up-${row.id}`, "↑", `Move ${name} up`, index === 0, () => edit(moveSong(plan, row.id, index - 1))),
      button(`down-${row.id}`, "↓", `Move ${name} down`, index === plan.rows.length - 1, () => edit(moveSong(plan, row.id, index + 1))),
      button(`remove-${row.id}`, "×", `Remove ${name}`, false, () => edit(removeSong(plan, row.id))),
    ),
    ...(track.cues.length ? [cueList(row, track)] : []),
  );
  li.style.setProperty("--type", `var(--${rideType(track)})`);
  makeDraggable(li, grip, row, index);
  return li;
}

function focusPlan(key, index) {
  const same = document.querySelector(`[data-key="${key}"]`);
  if (same && !same.disabled) return same.focus();
  const li = same?.closest("li") ?? $("plan").children[Math.min(index, state.plan.rows.length - 1)];
  (li?.querySelector("button:not(:disabled)") ?? $("search")).focus();
}

function renderPlan(stale) {
  const { rows, baseGear } = state.plan;
  const focused = document.activeElement?.dataset?.key;
  const focusedIndex = focused ? [...$("plan").children].indexOf(document.activeElement.closest("li")) : -1;
  const tracks = rows.map((r) => previewTrack(r, baseGear, intensity()));
  $("summary").textContent = rows.length ? `${count(rows.length, "song")} · ${formatDuration(totalMs(tracks))}` : "";
  $("strip").replaceChildren(
    ...tracks.map((t) => el("div", { title: t.name, style: `flex: ${t.durationMs} 1 0; height: ${8 + t.gear[1] * 1.2}px; background: var(--${rideType(t)})` })),
  );
  $("plan").replaceChildren(
    ...(rows.length ? rows.map((r, i) => planRow(r, i, stale)) : [el("li", { className: "empty", textContent: "Open a class, or search for a song and add it." })]),
  );
  if (focused) focusPlan(focused, focusedIndex);
}

function renderResults() {
  const text = $("search").value;
  const found = searchSongs(state.songs, text);
  const used = new Set(state.plan.rows.map((r) => r.track.uri));
  const page = found.slice(0, state.shown);
  $("results").replaceChildren(
    ...page.map((s) =>
      el(
        "li",
        {},
        el("div", { className: "song" }, el("b", { textContent: s.name, title: s.name }), el("span", { textContent: [formatDuration(s.durationMs), s.artist, s.album].filter(Boolean).join(" · ") })),
        used.has(s.uri)
          ? el("span", { className: "hint", textContent: "In class" })
          : Object.assign(el("button", { textContent: "Add", onclick: () => addFromSearch(s) }), { ariaLabel: `Add ${s.name} by ${s.artist}` }),
      ),
    ),
  );
  $("more").classList.toggle("hidden", found.length <= page.length);
  if (!state.songs.length) setStatus("library-status", LIBRARY_HELP);
  else if (!text.trim()) setStatus("library-status", `${count(state.songs.length, "song")} to search.`);
  else setStatus("library-status", found.length > page.length ? `Showing ${page.length} of ${found.length} songs.` : `${count(found.length, "song")} found.`);
}

function addFromSearch(song) {
  edit(addSong(state.plan, song));
  $("search").focus();
  $("search").select();
}

const missingLines = () => cueTexts([rideFromPlan(state.plan)]).filter((t) => !recordedFile(state.manifest, t));

function writeStatus(stale) {
  const n = stale.lines.size;
  const m = stale.endings.size;
  if (!state.plan.rows.length) return ["Add a song first.", false];
  if (!n && !m) return ["Up to date with the plan.", false];
  const parts = [n && `${count(n, "song")} ${n === 1 ? "needs" : "need"} lines`, m && `${count(m, "song")} ${m === 1 ? "announces" : "announce"} the wrong next song`];
  return [`Out of date: ${parts.filter(Boolean).join(", ")}.`, true];
}

function voiceStatus(isStale, missing) {
  if (!state.config.voiceFromEnv) return ["Set ELEVENLABS_API_KEY and VOICE_ID in .env to record.", false];
  if (!state.plan.rows.length) return ["", false];
  if (isStale) return ["Out of date. Generate instructions first.", true];
  return missing ? [`Out of date: ${count(missing, "line")} not recorded.`, true] : ["Every line is recorded.", false];
}

function renderSteps(stale) {
  const { busy, file, config } = state;
  const empty = !state.plan.rows.length;
  const isStale = stale.lines.size + stale.endings.size > 0;
  const missing = empty || isStale ? 0 : missingLines().length;
  $("write").disabled = busy || empty || !(isStale || $("all").checked);
  $("record").disabled = busy || !config.voiceFromEnv || !missing;
  $("save-copy").disabled = busy || empty || isStale || (!!file && !isDirty());
  $("save-copy").textContent = file ? "Save as a copy" : "Save class";
  $("save-over").disabled = busy || empty || isStale || !isDirty();
  $("save-over").classList.toggle("hidden", !file);
  $("ride").disabled = busy || !file || isDirty();
  $("notes-row").classList.toggle("hidden", !$("use-ai").checked);
  if (busy) return;
  setStatus("write-status", ...writeStatus(stale));
  setStatus("record-status", ...voiceStatus(isStale, missing));
  const unsaved = empty ? "" : isStale ? "Generate instructions before you save." : "Not saved yet.";
  setStatus("save-status", isDirty() ? unsaved : state.savedNote, isDirty());
}

function render() {
  const stale = outOfDate(state.plan);
  const { baseGear } = state.plan;
  $("base").textContent = state.borrowedBase
    ? `This class doesn't say which flat road gear it was built with, so it uses yours, ${baseGear}. Saving keeps ${baseGear}.`
    : `Flat road gear ${baseGear}. A class keeps the one it was built with.`;
  document.querySelectorAll("main section").forEach((s) => (s.inert = state.busy));
  renderPlan(stale);
  renderResults();
  renderSteps(stale);
}

async function getJson(path) {
  try {
    const res = await fetch(path, { cache: "no-store" });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

async function listClasses() {
  const rides = (await getJson("rides/index.json")) ?? [];
  $("saved").replaceChildren(...(rides.length ? rides.map((r) => new Option(`${r.title} · ${r.minutes} min`, r.file)) : [new Option("No saved classes yet", "")]));
  $("open").disabled = !rides.length;
  if (state.file) $("saved").value = state.file;
}

async function openClass(file) {
  await busily("open-error", async () => {
    const saved = await getJson(`rides/${encodeURIComponent(file)}`);
    if (!saved) throw new Error(`Couldn't open ${file}.`);
    const ride = rideFromFile(saved, myBase());
    $("saved").value = file;
    usePlan(planFromRide(ride), { file, title: ride.title, borrowedBase: !Number.isInteger(saved.baseGear) });
  });
}

async function loadLibrary() {
  state.songs = (await getJson("spin-coach-library.json"))?.tracks ?? [];
  state.shown = PAGE;
}

async function importLibrary(e) {
  const [file] = e.target.files;
  e.target.value = "";
  if (!file) return;
  await busily("library-error", async () => {
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch {
      throw new Error(`${file.name} isn't a library file. Use the one Export my library downloads.`);
    }
    await postJson("/api/library", data);
    await loadLibrary();
  });
}

async function refreshLibrary() {
  await busily("library-error", async () => {
    if (!spotify.isLoggedIn() || spotify.missingScopes().length) throw new Error("Connect Spotify on the Ride page first, then come back.");
    const { id } = await spotify.me();
    await postJson("/api/library", await spotify.exportLibrary(id, (msg) => setStatus("library-status", msg)));
    await loadLibrary();
  });
}

async function aiSongs(all) {
  const { rows, baseGear } = state.plan;
  const { lines } = outOfDate(state.plan);
  const write = [...rows.keys()].filter((i) => all || lines.has(rows[i].id));
  if (!write.length) return new Map();
  const apiKey = prefs.get("or_key").trim();
  if (!apiKey && !state.config.openrouterFromEnv) throw new Error("Add an OpenRouter key on the Ride page, or untick Write with AI to use templates.");
  setStatus("write-status", `AI is writing lines for ${count(write.length, "song")}. This can take a minute.`);
  const model = prefs.get("or_model_picked") === "1" ? prefs.get("or_model") : DEFAULT_MODEL;
  const opts = { phases: rows.map((r) => r.phase), write, intensity: intensity(), notes: $("notes").value.trim(), baseGear };
  return writeSongs(rows.map((r) => r.track), opts, { apiKey, model });
}

async function writeInstructions() {
  const all = $("all").checked;
  await busily("step-error", async () => {
    const written = $("use-ai").checked ? await aiSongs(all) : new Map();
    state.plan = writeLines(state.plan, { intensity: intensity(), all, written });
    $("all").checked = false;
  });
}

async function recordVoice() {
  await busily("step-error", async () => {
    await recordInBatches(missingLines(), {
      post: async (texts) => (state.manifest = (await postJson("/api/voice", { texts })).manifest),
      onProgress: (done, total) => setStatus("record-status", `Recording: ${done} of ${total} lines.`),
    });
  });
}

function copyTitle(title) {
  return title === state.savedTitle ? `${title.slice(0, 73)} (copy)` : title;
}

async function saveClass(over) {
  await busily("step-error", async () => {
    const typed = $("title").value.trim();
    const title = state.file && !over ? copyTitle(typed) : typed;
    const ride = rideToFile(rideFromPlan(state.plan), title);
    const entry = over ? await postJson("/api/rides/update", { file: state.file, ride }) : await postJson("/api/rides", ride);
    Object.assign(state, { file: entry.file, savedTitle: entry.title });
    $("title").value = entry.title;
    state.savedMark = mark();
    state.savedNote = `Saved as "${entry.title}".`;
    if (lastRide(localStorage)?.file === entry.file) keepForRiding();
    await listClasses();
  });
}

function keepForRiding() {
  keepLastRide(localStorage, { ...rideFromFile(rideToFile(rideFromPlan(state.plan), state.savedTitle)), file: state.file });
}

function bind() {
  $("open").onclick = () => okToLeave() && openClass($("saved").value);
  $("new").onclick = () => okToLeave() && usePlan(emptyPlan(myBase()));
  $("title").oninput = () => renderSteps(outOfDate(state.plan));
  $("search").oninput = () => {
    state.shown = PAGE;
    renderResults();
  };
  $("search").onkeydown = (e) => e.key === "Enter" && !e.repeat && $("results").querySelector("li:first-child button")?.click();
  $("more").onclick = () => {
    state.shown += PAGE;
    renderResults();
  };
  $("import").onclick = () => $("import-file").click();
  $("import-file").onchange = importLibrary;
  $("refresh").onclick = refreshLibrary;
  $("all").onchange = render;
  $("intensity").onchange = render;
  $("use-ai").checked = prefs.get("use_ai") === "1";
  $("use-ai").onchange = (e) => {
    prefs.set("use_ai", e.target.checked ? "1" : "0");
    render();
  };
  $("write").onclick = writeInstructions;
  $("record").onclick = recordVoice;
  $("save-copy").onclick = () => saveClass(false);
  $("save-over").onclick = () => saveClass(true);
  $("ride").onclick = () => {
    keepForRiding();
    location.href = "/";
  };
  addEventListener("beforeunload", (e) => isDirty() && e.preventDefault());
}

bind();
usePlan(state.plan);
[state.config, state.manifest] = await Promise.all([getJson("config.json"), getJson("voice/manifest.json"), loadLibrary(), listClasses()]);
const wanted = new URLSearchParams(location.search).get("file");
if (wanted) await openClass(wanted);
render();
