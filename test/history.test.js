import { test } from "node:test";
import assert from "node:assert/strict";
import { KEEP_RIDES, copyMissingRides, fetchRideIndex, listRides, mergeRides, missingRides, openRide, postRideFile, dropFields, dropLog, dropText, logFinish, logPause, logReading, logRestart, MAX_DROPS, rejectedNote, rideRecord, rideSample, rideTimeAt, saveFinished, saveRide } from "../public/history.js";

function memory() {
  const data = new Map();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)) };
}

test("saveRide keeps the newest rides first and caps the list", () => {
  const store = memory();
  for (let i = 0; i < KEEP_RIDES + 3; i++) saveRide(store, { id: String(i) });
  const rides = listRides(store);
  assert.equal(rides.length, KEEP_RIDES);
  assert.equal(rides[0].id, String(KEEP_RIDES + 2));
});

test("saveRide replaces a ride saved twice", () => {
  const store = memory();
  saveRide(store, { id: "a", n: 1 });
  saveRide(store, { id: "a", n: 2 });
  assert.deepEqual(listRides(store), [{ id: "a", n: 2 }]);
});

test("listRides survives junk in storage", () => {
  const store = memory();
  store.setItem("ride_history", "{not json");
  assert.deepEqual(listRides(store), []);
});

test("rideRecord keeps only what the review needs", () => {
  const ride = { title: "T", tracks: [{ name: "A", artist: "B", uri: "x", phase: "climb", label: "Hill", durationMs: 1000, cadence: [60, 70], gear: [16, 18], cues: [{ atSec: 1, text: "hi" }] }] };
  const rec = rideRecord(ride, { ftp: 220, maxHr: 192, baseGear: 10, startedAt: 5, steps: [[{ atSec: 0, gear: 16 }]] });
  assert.equal(rec.id, "5");
  assert.equal(rec.maxHr, 192);
  assert.equal(rec.tracks[0].cues, undefined);
  assert.deepEqual(rec.tracks[0].steps, [{ atSec: 0, gear: 16 }]);
  assert.deepEqual(rec.samples, []);
});

test("rideRecord starts with an empty list of signal drops", () => {
  const ride = { title: "T", tracks: [{ name: "A", phase: "flat", durationMs: 1000, cadence: [80, 90], gear: [10, 11] }] };
  assert.deepEqual(rideRecord(ride, { ftp: 200, baseGear: 10, startedAt: 7, steps: [[]] }).drops, []);
});

test("rideTimeAt turns a clock time into ride time from the last tick, never below zero", () => {
  const clock = { t: 90_000, at: 1_000_000 };
  assert.equal(rideTimeAt(clock, 1_000_200), 90_200);
  assert.equal(rideTimeAt(clock, 995_000), 85_000);
  assert.equal(rideTimeAt({ t: 2000, at: 1_000_000 }, 990_000), 0);
  assert.equal(rideTimeAt(null, 1_000_000), 0);
});

const pedal = (at) => ({ at, cadence: 80, power: 150 });
const idle = (at) => ({ at, cadence: 0, power: 0 });
const clock = { t: 0, at: 0 };
const run = { clock, running: true };
const feed = (events, log = dropLog()) =>
  events.reduce((l, [kind, arg]) => (kind === "r" ? logReading(l, arg, run) : kind === "x" ? logRestart(l, arg) : kind === "p" ? logPause(l) : logReading(l, arg, { clock, running: false })), log);

test("a gap over 3 seconds between readings is a drop, from the last reading to the next", () => {
  const log = feed([["r", pedal(1000)], ["r", pedal(2000)], ["r", pedal(5000)], ["r", pedal(9500)], ["r", pedal(10_000)]]);
  assert.deepEqual(dropFields(log).drops, [{ t: 5000, sec: 4.5, why: "gap" }]);
});

test("a drop takes the reason of the first restart inside it", () => {
  const log = feed([["r", pedal(1000)], ["x", "quiet"], ["x", "focus"], ["r", pedal(8000)], ["x", "click"], ["r", pedal(9000)]]);
  assert.deepEqual(dropFields(log).drops, [{ t: 1000, sec: 7, why: "quiet" }]);
});

test("no drop before the first reading of the ride, so the Start click can't open one", () => {
  const log = feed([["x", "click"], ["r", pedal(9000)], ["r", pedal(10_000)]]);
  assert.deepEqual(dropFields(log).drops, []);
});

test("a gap that starts while paused, or after the rider stopped pedalling, isn't a drop", () => {
  assert.deepEqual(dropFields(feed([["r", pedal(1000)], ["p"], ["r", pedal(20_000)], ["r", pedal(21_000)]])).drops, []);
  assert.deepEqual(dropFields(feed([["r", pedal(1000)], ["q", pedal(1500)], ["r", pedal(20_000)]])).drops, []);
  assert.deepEqual(dropFields(feed([["r", idle(1000)], ["r", pedal(20_000)]])).drops, []);
});

test("a drop still open when the ride finishes ends at the finish", () => {
  const log = logFinish(feed([["r", pedal(1000)], ["x", "stopped"]]), 6000);
  assert.deepEqual(dropFields(log).drops, [{ t: 1000, sec: 5, why: "stopped" }]);
  assert.deepEqual(dropFields(logFinish(feed([["r", pedal(1000)]]), 2000)).drops, []);
});

test("a ride keeps at most 300 drops and counts the rest", () => {
  const events = Array.from({ length: MAX_DROPS + 5 }, (_, i) => ["r", pedal(i * 5000)]);
  const fields = dropFields(feed(events));
  assert.equal(MAX_DROPS, 300);
  assert.equal(fields.drops.length, MAX_DROPS);
  assert.equal(fields.dropsOver, 4);
  assert.equal(fields.dropsOverSec, 20);
});

test("dropText counts real drops plus any over the cap, and says nothing for old rides", () => {
  assert.equal(dropText({}), "");
  assert.equal(dropText({ drops: [] }), "");
  assert.equal(dropText({ drops: "junk" }), "");
  assert.equal(dropText({ drops: [null] }), "");
  assert.equal(dropText({ drops: [{ t: 0, sec: 7.4, why: "quiet" }] }), "Signal dropped 1 time, 7 s lost");
  assert.equal(dropText({ drops: [{ t: 0, sec: "7" }, null, { t: 9, sec: 3, why: "gap" }] }), "Signal dropped 1 time, 3 s lost");
  assert.equal(dropText({ drops: [{ t: 0, sec: 7.5, why: "quiet" }, { t: 9, sec: 12.6, why: "stopped" }], dropsOver: 2, dropsOverSec: 10 }), "Signal dropped 4 times, 30 s lost");
});

test("rideRecord keeps a climb's standing sections so Review grades the same cadence", () => {
  const standing = [{ startSec: 60, endSec: 90 }];
  const ride = { title: "T", tracks: [{ name: "A", phase: "climb", durationMs: 120_000, cadence: [60, 75], gear: [15, 18], standing }, { name: "B", phase: "recovery", durationMs: 1000, cadence: [75, 85], gear: [7, 9] }] };
  const rec = rideRecord(ride, { ftp: 200, baseGear: 10, startedAt: 6, steps: [[{ atSec: 0, gear: 15 }], [{ atSec: 0, gear: 7 }]] });
  assert.deepEqual(rec.tracks[0].standing, standing);
  assert.equal(rec.tracks[1].standing, null);
});

test("rideSample stores the chosen heart rate, not the bike's own", () => {
  const reading = { gear: 15, cadence: 70, power: 210, heartRate: 120, distance: 1.2 };
  assert.deepEqual(rideSample({ t: 5000, index: 2, positionMs: 4600, reading, heartRate: 151 }), { t: 5000, i: 2, s: 5, g: 15, c: 70, p: 210, h: 151, d: 1.2 });
  assert.equal(rideSample({ t: 0, index: 0, positionMs: 0, reading: { cadence: 80 }, heartRate: null }).h, null);
  assert.equal(rideSample({ t: 0, index: 0, positionMs: 0, reading: { cadence: 80 } }).g, null);
});

test("mergeRides lists file rides and browser rides newest first with no duplicates", () => {
  const local = [{ id: "300", title: "C", startedAt: 300, samples: [1] }, { id: "100", title: "A", startedAt: 100, samples: [1] }];
  const files = [{ id: "400", file: "400.json", title: "D", startedAt: 400 }, { id: "300", file: "300.json", title: "C", startedAt: 300 }, { id: "200", file: "200.json", title: "B", startedAt: 200 }];
  const rides = mergeRides(local, files);
  assert.deepEqual(rides.map((r) => r.id), ["400", "300", "200", "100"]);
  assert.deepEqual(rides[1].samples, [1]);
});

test("mergeRides ignores junk in the file list", () => {
  assert.deepEqual(mergeRides([{ id: "1", startedAt: 1 }], null).map((r) => r.id), ["1"]);
  assert.deepEqual(mergeRides([], [null, { title: "no id" }, { id: "2", startedAt: 2 }]).map((r) => r.id), ["2"]);
});

const full = () => { throw Object.assign(new Error("The quota has been exceeded."), { name: "QuotaExceededError" }); };
const offline = async () => { throw new Error("Failed to fetch"); };

test("saveFinished still writes the ride file and goes to Review when the browser is full", async () => {
  const filed = [];
  const out = await saveFinished({ id: "1" }, { saveLocal: full, saveFile: async (rec) => filed.push(rec.id) });
  assert.deepEqual(filed, ["1"]);
  assert.deepEqual(out, { review: true, error: null });
});

test("saveFinished goes to Review when only the browser save works", async () => {
  const kept = [];
  const out = await saveFinished({ id: "1" }, { saveLocal: (rec) => kept.push(rec.id), saveFile: offline });
  assert.deepEqual(kept, ["1"]);
  assert.deepEqual(out, { review: true, error: null });
});

test("saveFinished reports an error only when both saves fail", async () => {
  const out = await saveFinished({ id: "1" }, { saveLocal: full, saveFile: offline });
  assert.equal(out.review, false);
  assert.match(out.error, /quota/);
  assert.match(out.error, /Failed to fetch/);
  const sync = await saveFinished({ id: "1" }, { saveLocal: full, saveFile: () => { throw new Error("boom"); } });
  assert.equal(sync.review, false);
});

test("openRide opens the chosen ride, or the next one that loads", async () => {
  const rides = [{ id: "3" }, { id: "2" }, { id: "1" }];
  const load = async (r) => (r.id === "2" ? null : { ...r, loaded: true });
  assert.deepEqual(await openRide(rides, "1", load), { id: "1", loaded: true });
  assert.deepEqual(await openRide(rides, "2", load), { id: "3", loaded: true });
  assert.deepEqual(await openRide(rides, null, load), { id: "3", loaded: true });
  const tried = [];
  assert.equal(await openRide(rides, "2", async (r) => { tried.push(r.id); return null; }), null);
  assert.deepEqual(tried, ["2", "3", "1"]);
});

const browserRides = [{ id: "300", startedAt: 300 }, { id: "200", startedAt: 200 }, { id: "100", startedAt: 100 }];

test("missingRides finds browser rides that have no ride file yet", () => {
  const index = [{ id: "200", file: "200.json", startedAt: 200 }];
  assert.deepEqual(missingRides(browserRides, index).map((r) => r.id), ["300", "100"]);
  assert.deepEqual(missingRides(browserRides, browserRides), []);
  assert.deepEqual(missingRides(browserRides, []).map((r) => r.id), ["300", "200", "100"]);
});

test("missingRides ignores junk on either side", () => {
  assert.deepEqual(missingRides([null, { title: "no id" }, { id: 5 }, { id: "1" }], [null, { file: "x" }]).map((r) => r.id), ["1"]);
  assert.deepEqual(missingRides(browserRides, null).map((r) => r.id), ["300", "200", "100"]);
});

test("copyMissingRides posts only the missing rides and keeps going after a failure", async () => {
  const posted = [];
  const post = async (rec) => {
    posted.push(rec.id);
    if (rec.id === "300") throw new Error("400 Not a finished ride record.");
  };
  const out = await copyMissingRides(browserRides, [{ id: "200" }], post);
  assert.deepEqual(posted, ["300", "100"]);
  assert.equal(out.copied, 1);
  assert.equal(out.failed, 1);
});

test("copyMissingRides posts nothing when every ride already has a file", async () => {
  const posted = [];
  const out = await copyMissingRides(browserRides, browserRides, async (rec) => posted.push(rec.id));
  assert.deepEqual(posted, []);
  assert.deepEqual(out, { copied: 0, failed: 0, rejected: [] });
});

function stubFetch(result) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push(url);
    if (result instanceof Error) throw result;
    return { ok: result.status === 200, status: result.status, json: async () => result.body };
  };
  return { fn, calls };
}

test("fetchRideIndex reads the ride list, or says when it can't", async () => {
  const ok = stubFetch({ status: 200, body: [{ id: "1" }] });
  assert.deepEqual(await fetchRideIndex(ok.fn), [{ id: "1" }]);
  assert.deepEqual(ok.calls, ["history/index.json"]);
  assert.deepEqual(await fetchRideIndex(stubFetch({ status: 404 }).fn), []);
  assert.equal(await fetchRideIndex(stubFetch({ status: 500 }).fn), null);
  assert.equal(await fetchRideIndex(stubFetch({ status: 200, body: { not: "a list" } }).fn), null);
  assert.equal(await fetchRideIndex(stubFetch(new TypeError("Failed to fetch")).fn), null);
});

test("postRideFile says whether the server refused the ride", async () => {
  const refused = async () => ({ ok: false, status: 400, text: async () => "Not a finished ride record." });
  await assert.rejects(postRideFile({ id: "1" }, refused), (err) => err.status === 400 && /finished ride/.test(err.message));
  const down = async () => { throw new TypeError("Failed to fetch"); };
  await assert.rejects(postRideFile({ id: "1" }, down), (err) => err.status === undefined);
});

test("copyMissingRides keeps rides the server rejected apart from ones it couldn't reach", async () => {
  const rides = [{ id: "4", title: "A" }, { id: "3", title: "B" }, { id: "2", title: "C" }, { id: "1", title: "D" }];
  const answers = { 4: 400, 3: 503, 2: null, 1: "offline" };
  const post = async (rec) => {
    const a = answers[rec.id];
    if (a === "offline") throw new TypeError("Failed to fetch");
    if (a) throw Object.assign(new Error(`HTTP ${a}`), { status: a });
  };
  const out = await copyMissingRides(rides, [], post);
  assert.equal(out.copied, 1);
  assert.equal(out.failed, 2);
  assert.deepEqual(out.rejected.map((r) => r.id), ["4"]);
});

test("rejectedNote names each rejected ride by title and date", () => {
  const date = (ms) => `Dec ${ms}`;
  assert.equal(rejectedNote([], date), "");
  assert.equal(rejectedNote([{ title: "Mixed ride", startedAt: 14 }], date), "Couldn't save to file: Mixed ride, Dec 14. It's only in this browser.");
  assert.equal(
    rejectedNote([{ title: "Mixed ride", startedAt: 14 }, { title: "Hills", startedAt: 12 }], date),
    "Couldn't save to file: Mixed ride, Dec 14; Hills, Dec 12. They're only in this browser.",
  );
});
