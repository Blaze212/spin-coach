import { PHASES, dueCues, fallbackRide, findTrackIndex, formatDuration, keepLastRide, lastRide, nextCue, rideFromFile, rideToFile, shuffle, totalMs, trimToLength } from "./ride.js";
import { DEFAULT_MODEL, generateRide } from "./ai.js";
import * as spotify from "./spotify.js";
import { DEMO_TRACKS, demoTransport, playRecorded, speak, spotifyTransport, stopSpeaking, voices } from "./coach.js";
import { cueTexts, recordInBatches, recordedFile } from "./voice.js";
import { DEFAULT_BASE, clampGear } from "./gears.js";
import { isFresh, isShowable, pickKeiser, savedKeiser, simulatedBike, watchKeiser } from "./bike.js";
import { connectHeartRate, heartRateSlot, pickHeartRate, pickHeartRateDevice, savedHeartRateDevice, simulatedHeartRate } from "./heartrate.js";
import { emptyNudgeState, nextNudge, targetStatus } from "./nudges.js";
import { startSignalLog } from "./signal.js";
import { beepFor, intervalAt, intervalLabels } from "./intervals.js";
import { POSITION_LABELS, TYPES, gearDiff, gearSteps, nextGearChange, rideType, stepAt, targetGearText, targetsAt } from "./targets.js";
import { DEFAULT_FTP, DEFAULT_MAX_HR, HR_ZONES, ZONES, ftpPct, hrZoneIndex, parseMaxHr, workKj, zoneIndex } from "./metrics.js";
import { HR_ZONE_COLORS, ZONE_COLORS, cadenceDial, hrBar, powerDial, recentGraph } from "./dials.js";
import { copyMissingRides, dropFields, dropLog, fetchRideIndex, listRides, logFinish, logPause, logReading, logRestart, postRideFile, rideRecord, rideSample, saveFinished, saveRide } from "./history.js";

const $ = (id) => document.getElementById(id);
const typeColor = (track) => `var(--${rideType(track)})`;
const SAMPLE_MS = 1000;

const state = {
  ride: null,
  transport: null,
  fired: new Set(),
  queue: [],
  speaking: false,
  trackIndex: 0,
  loop: null,
  spotifyUser: null,
  spotifyPlayer: null,
  positionMs: 0,
  bike: null,
  reading: null,
  hrSlot: heartRateSlot(),
  hr: null,
  signal: null,
  building: false,
  nudge: emptyNudgeState(),
  ivPrev: null,
  beepCtx: null,
  steps: [],
  record: null,
  rideClock: null,
  drops: dropLog(),
  paused: false,
  finished: false,
  openrouterFromEnv: false,
  voiceFromEnv: false,
};

const prefs = {
  get(k, d = "") {
    try {
      return localStorage.getItem(k) ?? d;
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* storage unavailable */
    }
  },
};

function source() {
  return document.querySelector('input[name="source"]:checked').value;
}

function showError(id, err) {
  $(id).textContent = err ? String(err.message ?? err) : "";
}

function bindSetup() {
  $("redirect").textContent = spotify.redirectUri();
  $("client-id").value = spotify.clientId();
  $("client-id").addEventListener("change", (e) => spotify.setClientId(e.target.value));
  $("base-gear").value = clampGear(Number(prefs.get("base_gear")) || DEFAULT_BASE);
  $("base-gear").addEventListener("change", (e) => {
    e.target.value = clampGear(Number(e.target.value) || DEFAULT_BASE);
    prefs.set("base_gear", e.target.value);
  });
  $("length").value = prefs.get("length", "40");
  $("length").addEventListener("change", (e) => prefs.set("length", e.target.value));
  $("or-key").value = prefs.get("or_key");
  $("or-key").addEventListener("change", (e) => prefs.set("or_key", e.target.value.trim()));
  const savedModel = prefs.get("or_model");
  const models = [...$("model").options].map((o) => o.value);
  $("model").value = models.includes(savedModel) && prefs.get("or_model_picked") === "1" ? savedModel : DEFAULT_MODEL;
  $("model").addEventListener("change", (e) => {
    prefs.set("or_model", e.target.value);
    prefs.set("or_model_picked", "1");
  });
  $("use-ai").checked = prefs.get("use_ai") === "1";
  $("ai-opts").classList.toggle("hidden", !$("use-ai").checked);
  $("use-ai").addEventListener("change", (e) => {
    prefs.set("use_ai", e.target.checked ? "1" : "0");
    $("ai-opts").classList.toggle("hidden", !e.target.checked);
  });

  document.querySelectorAll('input[name="source"]').forEach((el) =>
    el.addEventListener("change", () => {
      const isSpotify = source() === "spotify";
      $("spotify-opts").classList.toggle("hidden", !isSpotify);
      $("demo-opts").classList.toggle("hidden", isSpotify);
      prefs.set("source", source());
    }),
  );
  if (prefs.get("source") === "spotify") {
    document.querySelector('input[value="spotify"]').checked = true;
    $("spotify-opts").classList.remove("hidden");
    $("demo-opts").classList.add("hidden");
  }

  $("connect").addEventListener("click", () => {
    spotify.setClientId($("client-id").value);
    if (!spotify.clientId()) return showError("gen-error", "Paste your Spotify client ID first.");
    spotify.login();
  });
  $("disconnect").addEventListener("click", () => {
    spotify.logout();
    location.reload();
  });

  $("duck").addEventListener("input", (e) => ($("duck-val").textContent = `${e.target.value}%`));
  $("volume").addEventListener("input", (e) => {
    $("volume-val").textContent = `${e.target.value}%`;
    const t = state.transport;
    if (!t) return;
    t.volume = e.target.value / 100;
    if (!state.speaking) t.setVolume(t.volume);
  });

  $("generate").addEventListener("click", buildRide);
  $("load-ride").addEventListener("click", loadSavedRide);
  $("export-library").addEventListener("click", exportLibrary);
  $("save-playlist").addEventListener("click", savePlaylist);
  $("save-class").addEventListener("click", () => storeRide(state.ride, $("class-name").value.trim()));
  $("start").addEventListener("click", startRide);
  $("pause").addEventListener("click", togglePause);
  $("next").addEventListener("click", () => state.transport?.next());
  $("finish").addEventListener("click", finishRide);
  $("toggle-setup").addEventListener("click", () => setRiding(!document.body.classList.contains("riding")));
  $("ftp").value = ftp();
  $("ftp").addEventListener("change", (e) => {
    const v = Math.round(Number(e.target.value));
    prefs.set("ftp", v >= 50 && v <= 600 ? String(v) : "");
    e.target.value = ftp();
    renderLive();
  });
  showMaxHr();
  $("max-hr").addEventListener("change", (e) => {
    prefs.set("max_hr", String(parseMaxHr(e.target.value) ?? ""));
    showMaxHr();
    renderLive();
  });
  $("test-voice").addEventListener("click", () => enqueue({ id: "test", text: testLine() }));
}

const TEST_LINE = "Let's ride. Cadence ninety, flat road plus two.";

function testLine() {
  return state.ride?.tracks[0]?.cues[0]?.text ?? TEST_LINE;
}

function ftp() {
  const v = Number(prefs.get("ftp"));
  return v >= 50 && v <= 600 ? v : DEFAULT_FTP;
}

function maxHr() {
  return parseMaxHr(prefs.get("max_hr")) ?? DEFAULT_MAX_HR;
}

function showMaxHr() {
  $("max-hr").value = parseMaxHr(prefs.get("max_hr")) ?? "";
  $("max-hr-hint").classList.toggle("hidden", parseMaxHr(prefs.get("max_hr")) != null);
}

function setRiding(on) {
  document.body.classList.toggle("riding", on);
  $("toggle-setup").textContent = on ? "Show setup" : "Hide setup";
}

function fillVoices() {
  const list = voices();
  const saved = prefs.get("voice");
  $("voice").innerHTML = "";
  list.forEach((v) => $("voice").add(new Option(`${v.name} (${v.lang})`, v.name, false, v.name === saved)));
  $("voice").onchange = (e) => prefs.set("voice", e.target.value);
}

async function loadConfig() {
  try {
    const cfg = await (await fetch("/config.json")).json();
    state.openrouterFromEnv = Boolean(cfg.openrouterFromEnv);
    state.voiceFromEnv = Boolean(cfg.voiceFromEnv);
    if (state.voiceFromEnv) recordRideVoice({ tracks: [] });
    $("or-key-row").classList.toggle("hidden", state.openrouterFromEnv);
    $("or-key-source").classList.toggle("hidden", !state.openrouterFromEnv);
    if (!cfg.spotifyClientId) return;
    spotify.setClientId(cfg.spotifyClientId);
    $("client-id").value = cfg.spotifyClientId;
    $("client-id").readOnly = true;
    $("client-id-source").classList.remove("hidden");
  } catch {
    /* no config: use the pasted ID */
  }
}

async function initSpotify() {
  try {
    await spotify.handleRedirect();
  } catch (err) {
    showError("gen-error", err);
  }
  if (!spotify.isLoggedIn()) return;
  try {
    state.spotifyUser = await spotify.me();
    $("who").textContent = `Connected as ${state.spotifyUser.display_name ?? state.spotifyUser.id}`;
    $("connect").classList.add("hidden");
    $("disconnect").classList.remove("hidden");
    $("export-library").disabled = false;
    if (spotify.missingScopes().length) {
      $("library-status").textContent = "Export will ask you to reconnect once, so Spotify can approve library access.";
    }
    const lists = await spotify.myPlaylists(state.spotifyUser.id);
    const select = $("playlist");
    select.innerHTML = "";
    if (!lists.length) select.add(new Option("No playlists you own", ""));
    lists.forEach((p) => select.add(new Option(`${p.name} (${p.count})`, p.id, false, p.id === prefs.get("playlist"))));
    select.disabled = !lists.length;
    select.onchange = (e) => prefs.set("playlist", e.target.value);
  } catch (err) {
    showError("gen-error", err);
  }
}

async function loadTracks() {
  if (source() === "demo") return DEMO_TRACKS;
  const id = $("playlist").value;
  if (!id) throw new Error("Connect Spotify and pick a playlist first, or switch to Demo beat.");
  const tracks = await spotify.playlistTracks(id);
  if (!tracks.length) throw new Error("That playlist has no playable tracks.");
  return shuffle(tracks);
}

function buildStatus(text, { done = false, pct = null } = {}) {
  $("build-status").classList.toggle("hidden", !text);
  $("build-text").textContent = text ?? "";
  $("build-spinner").classList.toggle("hidden", done);
  $("build-bar").classList.toggle("hidden", pct == null);
  $("build-bar").firstElementChild.style.width = `${pct ?? 0}%`;
}

async function withTimer(text, work) {
  const started = Date.now();
  const show = () => buildStatus(`${text} ${Math.round((Date.now() - started) / 1000)} s`);
  show();
  const timer = setInterval(show, 1000);
  try {
    return await work;
  } finally {
    clearInterval(timer);
  }
}

async function planRide(tracks, opts, apiKey) {
  if (!$("use-ai").checked) return fallbackRide(tracks, opts);
  return withTimer(`AI is planning ${tracks.length} songs and writing the cues. This is the slow part:`, generateRide(tracks, opts, { apiKey, model: $("model").value }));
}

async function buildRide() {
  showError("gen-error", null);
  $("generate").disabled = true;
  $("generate").textContent = "Building…";
  try {
    stopRide();
    state.building = true;
    buildStatus(source() === "demo" ? "Building your ride…" : "Reading your Spotify playlist…");
    const tracks = trimToLength(await loadTracks(), Number($("length").value));
    const opts = {
      style: $("style").value,
      intensity: Number($("intensity").value),
      notes: $("notes").value.trim(),
      baseGear: clampGear(Number($("base-gear").value) || DEFAULT_BASE),
    };
    const key = $("or-key").value.trim();
    if ($("use-ai").checked && !key && !state.openrouterFromEnv) throw new Error("Add an OpenRouter key, or untick AI to use templates.");
    const ride = await planRide(tracks, opts, key);
    state.building = false;
    useRide(ride, "Your ride is ready.");
    if (isSavable(ride)) await storeRide(ride, $("class-name").value);
  } catch (err) {
    buildStatus(null);
    showError("gen-error", err);
  } finally {
    state.building = false;
    $("generate").disabled = false;
    $("generate").textContent = "Build ride";
  }
}

function reopenLastRide() {
  const ride = state.ride ? null : lastRide(localStorage);
  if (!ride) return;
  useRide(ride);
  $("save-result").textContent = "This is the last ride you had open.";
}

function isSavable(ride) {
  return ride.source !== "curated" && ride.tracks.every((t) => t.uri.startsWith("spotify:track:"));
}

function defaultClassName(ride) {
  const built = new Date().toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return `${ride.title}, ${built}`;
}

function useRide(ride, status = null) {
  state.ride = ride;
  if (!state.building) buildStatus(status, { done: true });
  keepLastRide(localStorage, ride);
  state.steps = ride.tracks.map((t) => gearSteps(t, ride.baseGear));
  state.fired = new Set();
  state.trackIndex = 0;
  state.record = null;
  renderRide();
  renderNow(null);
  renderLive();
  $("start").disabled = false;
  $("save-playlist").classList.toggle("hidden", !spotify.isLoggedIn() || !ride.tracks.every((t) => t.uri.startsWith("spotify:")));
  $("save-result").textContent = "";
  $("save-class-row").classList.toggle("hidden", !isSavable(ride));
  $("save-class").textContent = ride.file ? "Rename" : "Save class";
  $("save-class").disabled = false;
  $("class-name").value = ride.savedAs ?? defaultClassName(ride);
  recordRideVoice(ride);
}

async function postVoiceLines(texts) {
  const res = await fetch("/api/voice", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ texts }),
  });
  if (!res.ok) throw new Error(await res.text());
  state.voiceManifest = (await res.json()).manifest;
}

const missingLines = (ride) => [...new Set([TEST_LINE, ...cueTexts([ride])])].filter((t) => !recordedFile(state.voiceManifest, t));

async function recordRideVoice(ride) {
  if (!state.voiceFromEnv) return;
  const showing = () => state.ride === ride && !state.building;
  const onProgress = (done, total) => {
    if (!showing()) return;
    const pct = Math.round((done / total) * 100);
    buildStatus(`Your ride is ready. Recording the coach's voice: ${done} of ${total} lines (${pct}%). Start now and the browser voice reads any that aren't done.`, { pct });
  };
  let recorded = 0;
  try {
    for (let pass = 0; pass < 2; pass++) {
      const missing = missingLines(ride);
      if (!missing.length) break;
      await recordInBatches(missing, { post: postVoiceLines, onProgress });
      recorded += missing.length;
    }
    if (!recorded) return;
    await loadVoiceManifest();
    if (showing()) buildStatus(`Your ride is ready, with ${recorded} new voice lines recorded.`, { done: true });
  } catch (err) {
    if (showing()) buildStatus("Your ride is ready. The browser voice will read the lines that didn't record.", { done: true });
    $("recorded-status").textContent = `Couldn't record this ride's cues with ElevenLabs: ${err.message ?? err}`;
  }
}

async function storeRide(ride, title) {
  showError("play-error", null);
  $("save-class").disabled = true;
  try {
    const res = await fetch(ride.file ? "/api/rides/rename" : "/api/rides", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(ride.file ? { file: ride.file, title } : rideToFile(ride, title)),
    });
    if (!res.ok) throw new Error(await res.text());
    const entry = await res.json();
    ride.file = entry.file;
    ride.savedAs = entry.title;
    await loadSavedRides();
    if (state.ride !== ride) return;
    keepLastRide(localStorage, ride);
    $("saved-ride").value = entry.file;
    $("save-class").textContent = "Rename";
    $("save-result").textContent = `Saved as "${entry.title}". It's in Ride a saved class.`;
  } catch (err) {
    showError("play-error", `Couldn't save the class: ${err.message ?? err}`);
  } finally {
    $("save-class").disabled = false;
  }
}

async function loadSavedRides() {
  try {
    const res = await fetch("rides/index.json", { cache: "no-store" });
    const rides = res.ok ? await res.json() : [];
    const select = $("saved-ride");
    select.innerHTML = "";
    if (!rides.length) select.add(new Option("No saved rides yet", ""));
    rides.forEach((r) => select.add(new Option(`${r.title} · ${r.minutes} min`, r.file)));
    select.disabled = !rides.length;
    $("load-ride").disabled = !rides.length;
  } catch (err) {
    showError("gen-error", err);
  }
}

async function loadSavedRide() {
  showError("gen-error", null);
  const file = $("saved-ride").value;
  if (!file) return;
  try {
    stopRide();
    const res = await fetch(`rides/${encodeURIComponent(file)}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`Couldn't load ${file} (${res.status})`);
    useRide(rideFromFile(await res.json(), clampGear(Number($("base-gear").value) || DEFAULT_BASE)));
  } catch (err) {
    showError("gen-error", err);
  }
}

async function exportLibrary() {
  showError("gen-error", null);
  if (spotify.missingScopes().length) {
    $("library-status").textContent = "Spotify needs to approve library access first. Sending you to reconnect…";
    setTimeout(() => spotify.login(), 1200);
    return;
  }
  $("export-library").disabled = true;
  try {
    const data = await spotify.exportLibrary(state.spotifyUser.id, (msg) => ($("library-status").textContent = msg));
    const blob = new Blob([JSON.stringify(data, null, 1)], { type: "application/json" });
    const link = Object.assign(document.createElement("a"), {
      href: URL.createObjectURL(blob),
      download: "spin-coach-library.json",
    });
    link.click();
    URL.revokeObjectURL(link.href);
    $("library-status").textContent = `Saved spin-coach-library.json: ${data.tracks.length} songs from Liked Songs and ${data.playlists.length} playlists.`;
  } catch (err) {
    showError("gen-error", err);
    $("library-status").textContent = "";
  } finally {
    $("export-library").disabled = false;
  }
}

async function savePlaylist() {
  const ride = state.ride;
  if (!ride) return;
  if (spotify.missingScopes().length) {
    $("save-result").textContent = "Spotify needs to approve playlist saving first. Sending you to reconnect…";
    setTimeout(() => spotify.login(), 1200);
    return;
  }
  $("save-playlist").disabled = true;
  try {
    const url = await spotify.createPlaylist({
      name: `Spin Coach: ${ride.title}`,
      description: ride.summary.slice(0, 280),
      uris: ride.tracks.map((t) => t.uri),
    });
    $("save-result").replaceChildren(
      "Saved to your Spotify as a private playlist. ",
      url ? Object.assign(document.createElement("a"), { href: url, target: "_blank", rel: "noopener", textContent: "Open it" }) : "",
    );
  } catch (err) {
    showError("play-error", err);
  } finally {
    $("save-playlist").disabled = false;
  }
}

async function makeTransport() {
  if (source() === "demo") return demoTransport({ speed: Number($("speed").value) });
  if (!state.spotifyPlayer) {
    state.spotifyPlayer = await spotify.createPlayer({ onError: (err) => showError("play-error", err) });
  }
  const { player, deviceId } = state.spotifyPlayer;
  return spotifyTransport(player, deviceId, spotify.playUris);
}

async function startRide() {
  if (!state.ride) return;
  showError("play-error", null);
  $("start").disabled = true;
  try {
    stopRide();
    state.fired = new Set();
    state.nudge = emptyNudgeState();
    state.trackIndex = 0;
    state.positionMs = 0;
    state.ivPrev = null;
    state.finished = false;
    state.rideClock = null;
    state.drops = dropLog();
    state.paused = false;
    state.bike?.resetBackoff?.();
    state.record = rideRecord(state.ride, { ftp: ftp(), maxHr: maxHr(), baseGear: state.ride.baseGear, startedAt: Date.now(), steps: state.steps });
    state.beepCtx ??= new AudioContext();
    await state.beepCtx.resume();
    state.transport = await makeTransport();
    state.transport.volume = $("volume").value / 100;
    await state.transport.start(state.ride);
    await state.transport.setVolume(state.transport.volume);
    state.loop = setInterval(tickRide, 250);
    state.signal?.add("ride_start", { note: state.record.id });
    $("pause").disabled = false;
    $("next").disabled = false;
    $("finish").disabled = false;
    $("pause").textContent = "Pause";
    setRiding(true);
  } catch (err) {
    showError("play-error", err);
  } finally {
    $("start").disabled = false;
    $("start").textContent = "Restart";
  }
}

function stopRide() {
  clearInterval(state.loop);
  state.loop = null;
  state.queue = [];
  stopSpeaking();
  state.transport?.stop();
  state.transport = null;
}

async function togglePause() {
  const t = state.transport;
  if (!t) return;
  const s = await t.state();
  if (s?.paused) {
    await t.resume();
    $("pause").textContent = "Pause";
  } else {
    await t.pause();
    stopSpeaking();
    $("pause").textContent = "Resume";
  }
}

async function tickRide() {
  const t = state.transport;
  if (!t) return;
  const s = await t.state();
  if (!s) return;
  const index = findTrackIndex(state.ride, s.uris, state.trackIndex);
  if (index < 0) return;
  if (index !== state.trackIndex) state.nudge = { ...emptyNudgeState(), lastNudgeAt: state.nudge.lastNudgeAt, count: state.nudge.count };
  state.trackIndex = index;
  state.positionMs = s.positionMs;
  state.rideClock = { t: rideElapsed(index, s.positionMs), at: Date.now() };
  if (state.paused && !s.paused) state.bike?.resetBackoff?.();
  state.paused = s.paused;
  if (s.paused) state.drops = logPause(state.drops);
  if (!s.paused) {
    dueCues(state.ride, index, s.positionMs, state.fired).forEach((cue) => {
      state.fired.add(cue.id);
      enqueue(cue);
    });
    checkNudge(index, s.positionMs);
    recordSample(index, s.positionMs);
  }
  renderNow(s, index);
  renderLive();
  const last = state.ride.tracks.length - 1;
  if (index === last && s.positionMs >= state.ride.tracks[last].durationMs - 1000) finishRide();
}

function rideElapsed(index, positionMs) {
  return totalMs(state.ride.tracks.slice(0, index)) + positionMs;
}

function recordSample(index, positionMs) {
  const rec = state.record;
  const r = state.reading;
  if (!rec || !isFresh(r)) return;
  const t = rideElapsed(index, positionMs);
  const prev = rec.samples.at(-1);
  if (prev && t - prev.t < SAMPLE_MS) return;
  rec.distanceUnit ??= r.distanceUnit;
  rec.samples.push(rideSample({ t, index, positionMs, reading: r, heartRate: heartRateNow(isFresh)?.bpm }));
}

async function finishRide() {
  if (state.finished || !state.record) return;
  state.finished = true;
  const rec = state.record;
  Object.assign(rec, dropFields(logFinish(state.drops, Date.now())));
  rec.maxHr = maxHr();
  stopRide();
  state.signal?.add("ride_finish", { note: rec.id });
  $("finish").disabled = true;
  $("pause").disabled = true;
  $("next").disabled = true;
  if (!rec.samples.length) {
    showError("play-error", "Ride finished. No bike data was recorded, so there is nothing to review.");
    return;
  }
  const saved = await saveFinished(rec, { saveLocal: (r) => saveRide(localStorage, r), saveFile: postRideFile });
  if (!saved.review) {
    showError("play-error", `Couldn't save the ride for review: ${saved.error}`);
    return;
  }
  await state.signal?.flush();
  location.href = `review.html?id=${encodeURIComponent(rec.id)}`;
}

async function copyRidesToFiles() {
  const index = await fetchRideIndex();
  if (!index) return;
  const { failed, rejected } = await copyMissingRides(listRides(localStorage), index, postRideFile);
  if (rejected.length) console.warn(`The server refused ${rejected.length} saved rides. They stay in this browser only; see Review.`);
  if (failed) console.warn(`Couldn't reach the server to copy ${failed} saved rides. They stay in this browser and are tried again next time.`);
}

async function loadVoiceManifest() {
  try {
    const res = await fetch("voice/manifest.json", { cache: "no-store" });
    state.voiceManifest = res.ok ? await res.json() : null;
  } catch {
    state.voiceManifest = null;
  }
  const count = Object.keys(state.voiceManifest?.files ?? {}).length;
  $("recorded-status").textContent = count
    ? `${count} cues recorded with ElevenLabs. Anything else (like live bike nudges) uses the browser voice below.`
    : "No recorded cues yet. The browser voice below reads everything.";
  $("use-recorded").disabled = !count;
}

async function sayCue(text) {
  state.signal?.add("say", { note: text });
  const file = $("use-recorded").checked ? recordedFile(state.voiceManifest, text) : null;
  if (file) {
    try {
      await playRecorded(`voice/${file}`);
      return;
    } catch {
      /* fall back to the browser voice */
    }
  }
  await speak(text, { voiceName: $("voice").value });
}

const BEEPS = { go: [[880, 0.25]], rest: [[440, 0.3]], tick: [[660, 0.08]], end: [[880, 0.15], [1320, 0.3]] };

function beep(kind) {
  const ctx = state.beepCtx;
  if (!ctx || !BEEPS[kind]) return;
  let at = ctx.currentTime;
  for (const [freq, len] of BEEPS[kind]) {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.frequency.value = freq;
    env.gain.setValueAtTime(0.4, at);
    env.gain.exponentialRampToValueAtTime(0.001, at + len);
    osc.connect(env).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + len);
    at += len + 0.05;
  }
}

function renderInterval(track, s) {
  if (!track?.intervals || !s) {
    state.ivPrev = null;
    return false;
  }
  const now = intervalAt(track.intervals, s.positionMs / 1000);
  if (!s.paused) beep(beepFor(state.ivPrev, now));
  state.ivPrev = now;
  const labels = intervalLabels(track.intervals);
  const left = formatDuration(track.durationMs - s.positionMs);
  $("countdown").classList.toggle("rest", now.phase === "rest" || now.phase === "before");
  setCountdown({
    label: labels[now.phase],
    big: now.phase === "done" ? "✓" : String(Math.ceil(now.remaining)),
    sub: now.phase === "done" ? `${now.rounds} rounds complete` : `Round ${now.round} of ${now.rounds}${now.phase === "work" ? ` · ${labels.rest.toLowerCase()} next` : ""}`,
    dots: Array.from({ length: now.rounds }, (_, i) => {
      const r = i + 1;
      return now.phase === "done" || r < now.round ? "done" : r === now.round && now.phase !== "before" ? "now" : "";
    }),
    foot: `${left} left in ${track.label ?? "this song"}`,
  });
  return true;
}

function setCountdown({ label, big, sub, dots = [], foot = "" }) {
  $("cd-label").textContent = label;
  $("cd-big").textContent = big;
  $("cd-sub").textContent = sub;
  $("cd-foot").textContent = foot;
  const box = $("cd-dots");
  if (box.children.length !== dots.length) box.replaceChildren(...dots.map(() => document.createElement("span")));
  [...box.children].forEach((d, i) => (d.className = dots[i]));
}

function renderSongCountdown(track, index, pos) {
  $("countdown").classList.remove("rest");
  const steps = state.steps[index];
  const sec = pos / 1000;
  const left = formatDuration(track.durationMs - pos);
  const change = nextGearChange(steps, sec);
  if (change) {
    const now = stepAt(steps, sec);
    setCountdown({
      label: "Next gear change in",
      big: formatDuration(change.inSec * 1000),
      sub: `Step ${now + 1} of ${steps.length} · gear ${change.from} → ${change.to}`,
      dots: steps.map((_, i) => (i < now ? "done" : i === now ? "now" : "")),
      foot: `${left} left in ${track.label ?? "this song"}`,
    });
    return;
  }
  const next = state.ride.tracks[index + 1];
  setCountdown({
    label: `${track.label ?? "Song"} · time left`,
    big: left,
    sub: next ? `Up next: ${next.label ?? next.name}` : "Last song. Bring it home.",
  });
}

function checkNudge(index, positionMs) {
  if (!$("nudges").checked || !isFresh(state.reading)) return;
  const now = momentTargets(index, positionMs / 1000);
  const out = nextNudge(state.nudge, {
    reading: state.reading,
    track: now,
    period: now.period,
    positionMs,
    now: Date.now(),
  });
  state.nudge = out.state;
  if (out.text) enqueue({ id: "nudge", text: out.text });
}

const bikeStatus = (msg) => ($("bike-status").textContent = msg);

function bindBike() {
  $("bike-connect").addEventListener("click", () => startBike("keiser"));
  $("bike-sim").addEventListener("click", () => startBike("sim"));
  $("bike-other").addEventListener("click", () => {
    prefs.set("bike_id", "");
    startBike("keiser");
  });
  $("bike-disconnect").addEventListener("click", stopBike);
  $("bike-other").classList.toggle("hidden", !prefs.get("bike_id"));
  setInterval(renderLive, 1000);
  renderLive();
  reconnectSavedBike();
}

async function reconnectSavedBike() {
  const id = prefs.get("bike_id");
  if (!id) return;
  try {
    const device = await savedKeiser(id);
    if (!device || state.bike) return;
    await useKeiser(device);
  } catch {
    bikeStatus("Your saved bike is ready. Click Connect Keiser to pick it back up.");
  }
}

async function useKeiser(device) {
  const log = startSignalLog();
  try {
    state.bike = await watchKeiser(device, { onReading, onStatus: bikeStatus, onRestart: onBikeRestart, onSignal: log.add });
  } catch (err) {
    log.stop();
    throw err;
  }
  state.signal = log;
  prefs.set("bike_id", device.id);
  $("bike-disconnect").classList.remove("hidden");
  $("bike-other").classList.remove("hidden");
}

async function startBike(kind) {
  showError("bike-error", null);
  stopBike();
  try {
    if (kind === "sim") {
      state.bike = simulatedBike({ getTarget: currentTarget, onReading });
      bikeStatus("Simulated bike: follows the targets, a couple of gears low at the start of each song.");
      $("bike-disconnect").classList.remove("hidden");
      return;
    }
    const device = (await savedKeiser(prefs.get("bike_id"))) ?? (await pickKeiser());
    await useKeiser(device);
  } catch (err) {
    if (err.name !== "NotFoundError") showError("bike-error", err);
  }
}

function stopBike() {
  state.bike?.disconnect();
  state.signal?.stop();
  state.signal = null;
  state.bike = null;
  state.reading = null;
  $("bike-disconnect").classList.add("hidden");
  $("bike-other").classList.toggle("hidden", !prefs.get("bike_id"));
  bikeStatus("Chrome on a laptop. Turn the console on by pedalling, then connect.");
  renderLive();
}

const hrStatus = (msg) => ($("hr-status").textContent = msg);

function bindHeartRate() {
  $("hr-connect").addEventListener("click", () => startHeartRate("device"));
  $("hr-sim").addEventListener("click", () => startHeartRate("sim"));
  $("hr-disconnect").addEventListener("click", stopHeartRate);
  reconnectSavedHeartRate();
}

async function reconnectSavedHeartRate() {
  const id = prefs.get("hr_id");
  if (!id) return;
  try {
    await useHeartRateDevice(() => savedHeartRateDevice(id));
  } catch {
    hrStatus("Couldn't reach your heart rate monitor. Turn on its broadcast, then click Connect heart rate.");
  }
}

async function useHeartRateDevice(findDevice) {
  const conn = await state.hrSlot.start(async (live) => {
    const device = await findDevice();
    return device ? connectHeartRate(device, { onReading: live(onHeartRate), onStatus: live(hrStatus) }) : null;
  });
  if (!conn) return;
  prefs.set("hr_id", conn.id);
  $("hr-disconnect").classList.remove("hidden");
}

async function startHeartRate(kind) {
  stopHeartRate();
  try {
    if (kind === "sim") {
      await state.hrSlot.start(async (live) => simulatedHeartRate({ getTarget: currentTarget, onReading: live(onHeartRate) }));
      hrStatus("Simulated HR: climbs with the target gear and cadence.");
      $("hr-disconnect").classList.remove("hidden");
      return;
    }
    hrStatus("Pick your watch or strap. On a Garmin, turn on Broadcast Heart Rate first.");
    await useHeartRateDevice(pickHeartRateDevice);
  } catch (err) {
    hrStatus(err.name === "NotFoundError" ? "No heart rate monitor picked." : String(err.message ?? err));
  }
}

function stopHeartRate() {
  state.hrSlot.stop();
  state.hr = null;
  $("hr-disconnect").classList.add("hidden");
  hrStatus("A Garmin watch with Broadcast Heart Rate on, or a chest strap. It wins over the bike's heart rate.");
  renderLive();
}

function onHeartRate(reading) {
  state.signal?.add("hr", { hr: reading.heartRate });
  state.hr = reading;
  renderLive();
}

function heartRateNow(fresh) {
  return pickHeartRate({ hr: state.hrSlot.current ? state.hr : null, bike: state.bike ? state.reading : null }, Date.now(), fresh);
}

function momentTargets(index, sec) {
  return targetsAt(state.ride.tracks[index], state.steps[index], sec, state.ride.baseGear);
}

function currentTarget() {
  const track = state.ride?.tracks[state.trackIndex];
  if (!track || !state.transport) return null;
  const sec = state.positionMs / 1000;
  const { cadence, gear: range, steps } = momentTargets(state.trackIndex, sec);
  const gear = steps.length > 1 ? steps[stepAt(steps, sec)].gear : range[0];
  return { cadence, gear: [gear, range[1]], positionMs: state.positionMs };
}

function onBikeRestart({ why }) {
  state.drops = logRestart(state.drops, why);
}

function onReading(reading) {
  state.reading = reading;
  state.drops = logReading(state.drops, reading, { clock: state.rideClock, running: !!state.transport && !state.finished && !state.paused });
  renderLive();
}

function renderLive() {
  const r = state.bike ? state.reading : null;
  const fresh = isShowable(r);
  const index = state.trackIndex;
  const track = state.ride?.tracks[index];
  const riding = !!state.transport;
  $("ride-screen").classList.toggle("stale", !!state.bike && !isFresh(r));
  $("bike-hint").classList.toggle("hidden", !!state.bike);
  const cadence = fresh ? r.cadence : null;
  const power = fresh ? r.power : null;
  const sec = riding ? state.positionMs / 1000 : 0;
  const now = track ? momentTargets(index, sec) : null;
  $("cadence").textContent = cadence ?? "--";
  $("cad-dial").innerHTML = cadenceDial(cadence, now?.cadence);
  $("cad-target").textContent = now ? `rpm · target ${now.cadence[0]}–${now.cadence[1]}` : "rpm";
  const cad = r && now && riding ? targetStatus(r, now).cadence : null;
  setState("cad-state", cad && fresh ? (cad === "ok" ? ["ok", "✓ on target"] : ["off", cad === "low" ? "↑ pick it up" : "↓ ease off"]) : null);

  $("gear").textContent = fresh ? (r.gear ?? "--") : "--";
  $("gear-target").textContent = now ? targetGearText(now, now.steps, sec) : "--";
  $("gear-target").classList.toggle("range", $("gear-target").textContent.includes("–"));
  const diff = now && fresh && riding ? gearDiff(r.gear, now, now.steps, sec) : null;
  setState("gear-state", diff == null ? null : diff === 0 ? ["ok", "✓ on target"] : diff < 0 ? ["off", `↑ bump ${-diff}`] : ["off", `↓ back off ${diff}`]);
  $("position").textContent = POSITION_LABELS[now?.position] ?? "";

  const f = ftp();
  $("power").textContent = power ?? "--";
  $("power-dial").innerHTML = powerDial(power, f);
  $("power-pct").textContent = power == null ? `watts · FTP ${f}` : `watts · ${ftpPct(power, f)}% FTP`;
  const zi = power == null ? null : zoneIndex(power, f);
  $("zone-name").textContent = zi == null ? "" : `Zone ${zi + 1} · ${ZONES[zi].name}`;
  $("zone-name").style.color = zi == null ? "" : ZONE_COLORS[zi];

  const hr = heartRateNow(isShowable);
  $("hr").textContent = hr?.bpm ?? "--";
  $("hr-source").textContent = hr?.source ?? "";
  renderHeartRateZone(hr?.bpm ?? null);
  const samples = state.record?.samples ?? [];
  $("kj").textContent = workKj(samples);
  const nowT = state.ride && riding ? rideElapsed(index, state.positionMs) : null;
  const graph = nowT == null ? { svg: "", hrRuns: 0 } : recentGraph(samples, nowT, f, maxHr());
  $("graph").innerHTML = graph.svg;
  $("hr-legend").classList.toggle("hidden", !graph.hrRuns);
  $("graph").setAttribute("aria-label", graph.hrRuns ? "Power, cadence and heart rate over the last five minutes" : "Power and cadence over the last five minutes");
}

function renderHeartRateZone(bpm) {
  const zone = bpm == null ? null : hrZoneIndex(bpm, maxHr());
  const color = zone == null ? "" : HR_ZONE_COLORS[zone];
  $("hr-zone").textContent = zone == null ? "" : `Zone ${zone + 1} · ${HR_ZONES[zone].name}`;
  $("hr-zone").style.color = color;
  $("hr-meter").classList.toggle("hidden", zone == null);
  $("hr-bar").innerHTML = hrBar(bpm, maxHr());
  $("hr-bar-bpm").textContent = bpm ?? "--";
  $("hr-bar-zone").textContent = zone == null ? "" : `Z${zone + 1}`;
  $("hr-bar-zone").style.color = color;
}

function setState(id, value) {
  const el = $(id);
  el.className = value ? `state ${value[0]}` : "state";
  el.textContent = value ? value[1] : "";
}

const STALE_CUE_MS = 8000;

function enqueue(cue) {
  state.queue.push({ ...cue, queuedAt: performance.now() });
  drainQueue();
}

async function drainQueue() {
  state.queue = state.queue.filter((c) => performance.now() - c.queuedAt < STALE_CUE_MS);
  if (state.speaking || !state.queue.length) return;
  const cue = state.queue.shift();
  state.speaking = true;
  const t = state.transport;
  $("say").textContent = cue.text;
  $("say").classList.add("speaking");
  markFired();
  try {
    await t?.setVolume(t.volume * ($("duck").value / 100));
    await sayCue(cue.text);
  } finally {
    await t?.setVolume(t.volume);
    $("say").classList.remove("speaking");
    state.speaking = false;
    drainQueue();
  }
}

function renderNow(s, index = 0) {
  const ride = state.ride;
  const track = ride?.tracks[index];
  if (!track) return;
  const pos = s?.positionMs ?? 0;
  $("ride-screen").style.setProperty("--type", typeColor(track));
  $("phase").textContent = track.label ?? PHASES[track.phase].label;
  $("track").textContent = `${track.name} — ${track.artist} · song ${index + 1} of ${ride.tracks.length}`;
  $("gear-offset").textContent = `flat road ${ride.baseGear} · ${offsetText(track.gearOffset)}`;
  $("track-bar").style.width = `${Math.min(100, (pos / track.durationMs) * 100)}%`;
  $("track-time").textContent = `${formatDuration(pos)} / ${formatDuration(track.durationMs)} · ${formatDuration(track.durationMs - pos)} left`;
  const total = totalMs(ride.tracks);
  const elapsed = totalMs(ride.tracks.slice(0, index)) + pos;
  $("ride-time").textContent = formatDuration(elapsed);
  $("ride-total").textContent = `of ${formatDuration(total)}`;
  $("playhead").classList.toggle("hidden", !s);
  $("playhead").style.left = `${(elapsed / total) * 100}%`;
  [...$("strip").children].forEach((seg, i) => {
    seg.classList.toggle("done", !!s && i < index);
    seg.classList.toggle("current", !!s && i === index);
  });
  const upcoming = nextCue(ride, index, pos);
  $("upcoming").replaceChildren();
  if (upcoming) {
    const inMs = totalMs(ride.tracks.slice(index, upcoming.trackIndex)) + upcoming.atSec * 1000 - pos;
    $("upcoming").append("Next cue in", Object.assign(document.createElement("b"), { textContent: formatDuration(inMs) }), `“${upcoming.text}”`);
  }
  if (!renderInterval(track, s)) renderSongCountdown(track, index, pos);
  document.querySelectorAll("#timeline > li").forEach((li, i) => li.classList.toggle("current", i === index && !!s));
}

function renderRide() {
  const ride = state.ride;
  $("ride-title").textContent = ride.title;
  $("ride-summary").textContent = ride.summary;
  $("ride-source").textContent = ride.source === "ai" ? `AI · ${ride.model}` : ride.source === "curated" ? "Curated" : "Templates";
  $("ride-source").classList.remove("hidden");
  $("strip").innerHTML = "";
  ride.tracks.forEach((t) => {
    const seg = document.createElement("div");
    seg.style.flex = `${t.durationMs} 1 0`;
    seg.style.height = `${8 + t.gear[1] * 1.2}px`;
    seg.style.background = typeColor(t);
    seg.title = `${t.label ?? PHASES[t.phase].label}: ${t.name}`;
    $("strip").appendChild(seg);
  });
  const used = new Set(ride.tracks.map(rideType));
  $("legend").replaceChildren(
    ...Object.entries(TYPES)
      .filter(([key]) => used.has(key))
      .map(([key, name]) => {
        const span = document.createElement("span");
        const dot = document.createElement("i");
        dot.style.background = `var(--${key})`;
        span.append(dot, name);
        return span;
      }),
  );
  const list = $("timeline");
  list.innerHTML = "";
  ride.tracks.forEach((t, i) => {
    const li = document.createElement("li");
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    const chip = document.createElement("span");
    chip.className = "chip";
    chip.style.background = typeColor(t);
    chip.textContent = t.label ?? PHASES[t.phase].label;
    const name = document.createElement("span");
    name.className = "tname";
    name.textContent = `${t.name} — ${t.artist}`;
    const meta = document.createElement("span");
    meta.className = "tmeta";
    meta.textContent = `${t.cadence[0]}–${t.cadence[1]} rpm · gear ${gearText(t.gear)} · ${formatDuration(t.durationMs)}`;
    summary.append(chip, name, meta);
    const cues = document.createElement("ul");
    t.cues.forEach((c, ci) => {
      const item = document.createElement("li");
      item.dataset.cue = `${i}:${ci}`;
      item.textContent = `${formatDuration(c.atSec * 1000)}  ${c.text}`;
      cues.appendChild(item);
    });
    details.append(summary, cues);
    li.appendChild(details);
    list.appendChild(li);
  });
}

function gearText([lo, hi]) {
  return lo === hi ? String(lo) : `${lo}–${hi}`;
}

function offsetText([lo, hi]) {
  if (lo === 0 && hi === 0) return "flat road";
  const s = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");
  return `flat ${s(lo)}${hi !== lo ? ` to ${s(hi)}` : ""}`;
}

function markFired() {
  document.querySelectorAll("[data-cue]").forEach((el) => el.classList.toggle("fired", state.fired.has(el.dataset.cue)));
}

bindSetup();
bindBike();
bindHeartRate();
loadSavedRides();
copyRidesToFiles();
fillVoices();
speechSynthesis.addEventListener("voiceschanged", fillVoices);
loadVoiceManifest()
  .then(loadConfig)
  .then(reopenLastRide)
  .then(initSpotify);
