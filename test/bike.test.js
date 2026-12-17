import { test } from "node:test";
import assert from "node:assert/strict";
import { HOLD_MS, KEISER_COMPANY_ID, MAX_REWATCH_MS, PEDAL_REWATCH_MS, REWATCH_MS, findDevice, isFresh, isPedalling, isShowable, parseKeiser, quietWait, restartWhy, watchKeiser, withCompanyPrefix } from "../public/bike.js";
import { MAX_DROPS, dropFields, dropLog, logFinish, logReading, logRestart } from "../public/history.js";
import { GAP_MS, SETTLE_MS, SUSTAIN_MS, emptyNudgeState, nextNudge, targetStatus } from "../public/nudges.js";

const hex = (s) => Uint8Array.from(s.split(" ").map((h) => parseInt(h, 16)));
const DOCS_EXAMPLE = "02 01 06 30 00 38 38 03 46 05 73 00 0D 00 04 27 01 00 0A";

test("parseKeiser decodes Keiser's documented example packet", () => {
  assert.deepEqual(parseKeiser(hex(DOCS_EXAMPLE)), {
    version: "6.30",
    equipmentId: 56,
    cadence: 82,
    heartRate: 135,
    power: 115,
    calories: 13,
    durationSec: 279,
    distance: 0.1,
    distanceUnit: "mi",
    gear: 10,
  });
});

test("parseKeiser ignores review-mode, short and foreign packets", () => {
  const review = hex(DOCS_EXAMPLE);
  review[4] = 5;
  assert.equal(parseKeiser(review), null);
  assert.equal(parseKeiser(hex("02 01 06 30 00 38")), null);
  const foreign = hex(DOCS_EXAMPLE);
  foreign[0] = 0x4c;
  assert.equal(parseKeiser(foreign), null);
});

test("parseKeiser accepts offset real-time types and handles missing gear and heart rate", () => {
  const b = hex(DOCS_EXAMPLE);
  b[4] = 130;
  b[8] = 0;
  b[9] = 0;
  b[18] = 0;
  b[17] = 0x80;
  const r = parseKeiser(b);
  assert.equal(r.heartRate, null);
  assert.equal(r.gear, null);
  assert.equal(r.distanceUnit, "km");
});

test("withCompanyPrefix restores the two bytes Chrome strips off", () => {
  const full = hex(DOCS_EXAMPLE);
  const view = new DataView(full.buffer, 2);
  assert.deepEqual(withCompanyPrefix(view), full);
});

test("isFresh treats readings older than 3 seconds as stale", () => {
  assert.equal(isFresh({ at: 1000 }, 3500), true);
  assert.equal(isFresh({ at: 1000 }, 4500), false);
  assert.equal(isFresh(null), false);
});

const climb = { cadence: [60, 75], gear: [15, 18] };
const at = (cadence, gear) => ({ cadence, gear });

test("targetStatus marks cadence and gear low, ok or high", () => {
  assert.deepEqual(targetStatus(at(70, 16), climb), { cadence: "ok", gear: "ok" });
  assert.deepEqual(targetStatus(at(55, 13), climb), { cadence: "low", gear: "low" });
  assert.deepEqual(targetStatus(at(90, 20), climb), { cadence: "high", gear: "high" });
  assert.deepEqual(targetStatus(at(70, null), climb), { cadence: "ok", gear: null });
});

function ride(readings, start = SETTLE_MS) {
  let state = emptyNudgeState();
  const said = [];
  readings.forEach((reading, i) => {
    const now = i * 1000;
    const out = nextNudge(state, { reading, track: climb, positionMs: start + now, now });
    state = out.state;
    if (out.text) said.push([now, out.text]);
  });
  return said;
}

test("a gear that stays low for 8 seconds gets one nudge", () => {
  const said = ride(Array(12).fill(at(70, 13)));
  assert.deepEqual(said, [[SUSTAIN_MS, "Too light for this one. Find gear 15."]]);
});

test("a brief dip does not nudge", () => {
  const readings = [...Array(5).fill(at(70, 13)), ...Array(10).fill(at(70, 16))];
  assert.deepEqual(ride(readings), []);
});

test("gear wins over cadence, then the coach waits before nudging again", () => {
  const said = ride(Array(40).fill(at(50, 13)));
  assert.equal(said[0][1], "Too light for this one. Find gear 15.");
  assert.ok(said[1][0] - said[0][0] >= GAP_MS);
});

test("cadence nudges when gear is fine, with slack around the range", () => {
  assert.deepEqual(ride(Array(10).fill(at(58, 16))), []);
  assert.deepEqual(ride(Array(10).fill(at(50, 16))), [[SUSTAIN_MS, "Legs are slowing down. Get back up to 60."]]);
  assert.deepEqual(ride(Array(10).fill(at(90, 16))), [[SUSTAIN_MS, "Easy, you're running away from it. Bring the legs back to 75."]]);
});

test("one gear over the top is fine, two over gets a nudge", () => {
  assert.deepEqual(ride(Array(10).fill(at(70, 19))), []);
  assert.deepEqual(ride(Array(10).fill(at(70, 20))), [[SUSTAIN_MS, "That's more than we need here. Come down to gear 18."]]);
});

test("no nudges in the first 12 seconds of a song", () => {
  assert.deepEqual(ride(Array(10).fill(at(70, 13)), 0), []);
});

const sprintWork = { cadence: [100, 115], gear: [12, 14] };
const sprintRest = { cadence: [75, 85], gear: [7, 9] };

function intervalRide(steps) {
  let state = emptyNudgeState();
  const said = [];
  steps.forEach(({ reading, track, period }, i) => {
    const now = i * 1000;
    const out = nextNudge(state, { reading, track, period, positionMs: SETTLE_MS + now, now });
    state = out.state;
    if (out.text) said.push([now, out.text]);
  });
  return said;
}

test("off-target timing starts over when a sprint switches to recovery", () => {
  const work = Array.from({ length: 5 }, (_, i) => ({ reading: at(105, 11), track: sprintWork, period: { key: "work:1", leftMs: (5 - i) * 1000 + 15_000 } }));
  const rest = Array.from({ length: 12 }, (_, i) => ({ reading: at(80, 11), track: sprintRest, period: { key: "rest:1", leftMs: (40 - i) * 1000 } }));
  assert.deepEqual(intervalRide([...work, ...rest]), [[5000 + SUSTAIN_MS, "That's more than we need here. Come down to gear 9."]]);
});

test("no nudge with under five seconds left in a work or rest period", () => {
  const rest = Array.from({ length: 10 }, (_, i) => ({ reading: at(100, 13), track: { cadence: [75, 85], gear: [13, 13] }, period: { key: "rest:1", leftMs: (10 - i) * 1000 } }));
  assert.deepEqual(intervalRide(rest), []);
});

test("the tail of a sprint song after the last round still nudges", () => {
  const tail = Array.from({ length: 10 }, () => ({ reading: at(80, 13), track: sprintRest, period: { key: "done:3", leftMs: 50_000 } }));
  assert.deepEqual(intervalRide(tail), [[SUSTAIN_MS, "That's more than we need here. Come down to gear 9."]]);
});

test("restartWhy restarts a stopped watch at once", () => {
  const now = 100_000;
  assert.equal(restartWhy({ watching: false, lastAt: now - 100, startedAt: now - 1000, now }), "stopped");
  assert.equal(restartWhy({ watching: false, lastAt: now - 100, startedAt: now - 1000, pedalling: true, now }), "stopped");
  assert.equal(restartWhy({ watching: true, lastAt: now - 500, startedAt: now - 60_000, pedalling: true, now }), null);
  assert.equal(restartWhy({ watching: true, lastAt: null, startedAt: now - 1000, now }), null);
  assert.equal(restartWhy({ watching: true, lastAt: now - 60_000, startedAt: now - 1000, now }), null);
});

test("restartWhy restarts after 4 seconds of quiet while the rider was pedalling, with no backoff", () => {
  const now = 100_000;
  assert.equal(PEDAL_REWATCH_MS, 4000);
  const quiet = (lastAgo, startedAgo, quietRestarts) => restartWhy({ watching: true, lastAt: now - lastAgo, startedAt: now - startedAgo, quietRestarts, pedalling: true, now });
  assert.equal(quiet(4000, 60_000, 0), null);
  assert.equal(quiet(4001, 60_000, 0), "quiet");
  assert.equal(quiet(30_000, 4001, 5), "quiet");
});

test("restartWhy gives an idle or never-heard bike 6 seconds of quiet, then backs off up to 30 seconds", () => {
  const now = 100_000;
  assert.equal(REWATCH_MS, 6000);
  assert.deepEqual([0, 1, 2, 3, 4, 9].map(quietWait), [6000, 12_000, 24_000, 30_000, 30_000, MAX_REWATCH_MS]);
  const idle = (lastAt, startedAgo, quietRestarts) => restartWhy({ watching: true, lastAt, startedAt: now - startedAgo, quietRestarts, pedalling: false, now });
  assert.equal(idle(now - 4500, 60_000, 0), null);
  assert.equal(idle(now - REWATCH_MS - 1, 60_000, 0), "quiet");
  assert.equal(idle(null, REWATCH_MS + 1, 0), "quiet");
  assert.equal(idle(now - 90_000, 7000, 1), null);
  assert.equal(idle(now - 90_000, 12_001, 1), "quiet");
  assert.equal(idle(now - 90_000, 24_000, 2), null);
  assert.equal(idle(now - 90_000, 30_001, 5), "quiet");
});

test("restartWhy on focus or click only restarts when nothing came in for 3 seconds", () => {
  const now = 100_000;
  assert.equal(restartWhy({ trigger: "focus", watching: true, lastAt: now - 1000, startedAt: now - 60_000, now }), null);
  assert.equal(restartWhy({ trigger: "focus", watching: true, lastAt: now - 3500, startedAt: now - 60_000, now }), "focus");
  assert.equal(restartWhy({ trigger: "click", watching: true, lastAt: now - 3500, startedAt: now - 60_000, now }), "click");
  assert.equal(restartWhy({ trigger: "focus", watching: true, lastAt: now - 9000, startedAt: now - 1000, now }), null);
  assert.equal(restartWhy({ trigger: "focus", watching: false, lastAt: now - 1000, startedAt: now - 60_000, now }), "focus");
});

test("isPedalling is true when the last reading had cadence or power", () => {
  assert.equal(isPedalling({ cadence: 80, power: 0 }), true);
  assert.equal(isPedalling({ cadence: 0, power: 40 }), true);
  assert.equal(isPedalling({ cadence: 0, power: 0 }), false);
  assert.equal(isPedalling(null), false);
});

function deferred() {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
}

const flush = () => new Promise((r) => setImmediate(r));

function fakeKeiser() {
  const device = Object.assign(new EventTarget(), {
    id: "bike-1",
    name: "M3i",
    watches: 0,
    watchingAdvertisements: false,
    hold: null,
    async watchAdvertisements({ signal }) {
      device.watches += 1;
      signal.addEventListener("abort", () => (device.watchingAdvertisements = false));
      if (device.hold) await device.hold.promise;
      device.watchingAdvertisements = true;
    },
    advert({ idle = false } = {}) {
      const full = hex(DOCS_EXAMPLE);
      if (idle) full.set([0, 0], 6), full.set([0, 0], 10);
      const event = Object.assign(new Event("advertisementreceived"), { rssi: -61, manufacturerData: new Map([[KEISER_COMPANY_ID, new DataView(full.buffer, 2)]]) });
      device.dispatchEvent(event);
    },
  });
  return device;
}

async function startWatch(t, extra = {}) {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 1_000_000 });
  globalThis.window = Object.assign(new EventTarget(), { BluetoothDevice: { prototype: { watchAdvertisements() {} } } });
  globalThis.document = Object.assign(new EventTarget(), { hidden: false });
  const device = fakeKeiser();
  const restarts = [];
  const readings = [];
  const conn = await watchKeiser(device, { onReading: (r) => readings.push(r), onStatus: () => {}, onRestart: (r) => restarts.push(r), ...extra });
  t.after(() => conn.disconnect());
  const tick = async (ms) => {
    for (let i = 0; i < ms / 1000; i++) {
      t.mock.timers.tick(1000);
      await flush();
    }
  };
  return { device, restarts, readings, conn, tick };
}

test("watchKeiser never has two restarts in flight", async (t) => {
  const { device, tick } = await startWatch(t);
  device.hold = deferred();
  device.watchingAdvertisements = false;
  await tick(1000);
  window.dispatchEvent(new Event("focus"));
  document.dispatchEvent(new Event("click"));
  await tick(3000);
  assert.equal(device.watches, 2);
  device.hold.resolve();
  await flush();
  assert.equal(device.watchingAdvertisements, true);
});

test("watchKeiser restarts a stopped watch within a second", async (t) => {
  const { device, restarts, tick } = await startWatch(t);
  device.advert();
  device.watchingAdvertisements = false;
  await tick(1000);
  assert.equal(device.watches, 2);
  assert.deepEqual(restarts, [{ why: "stopped", since: 1_000_000 }]);
});

test("watchKeiser leaves a healthy watch alone through a 4 second gap", async (t) => {
  const { device, restarts, tick } = await startWatch(t);
  device.advert();
  await tick(4000);
  device.advert();
  await tick(4000);
  assert.equal(device.watches, 1);
  assert.deepEqual(restarts, []);
});

test("watchKeiser keeps retrying about every 5 seconds while a pedalling rider's signal is gone", async (t) => {
  const { device, restarts, tick } = await startWatch(t);
  device.advert();
  const times = [];
  for (let i = 0; i < 30; i++) {
    await tick(1000);
    if (restarts.length > times.length) times.push(Date.now() - 1_000_000);
  }
  assert.deepEqual(times, [5000, 10_000, 15_000, 20_000, 25_000, 30_000]);
  assert.ok(restarts.every((r) => r.why === "quiet"));
});

test("watchKeiser doesn't restart on window focus while readings are fresh", async (t) => {
  const { device, restarts, tick } = await startWatch(t);
  device.advert();
  await tick(1000);
  window.dispatchEvent(new Event("focus"));
  document.dispatchEvent(new Event("click"));
  await flush();
  assert.equal(device.watches, 1);
  assert.deepEqual(restarts, []);
});

test("watchKeiser restarts on focus once readings have gone stale", async (t) => {
  const { device, restarts, tick } = await startWatch(t);
  device.advert();
  await tick(4000);
  window.dispatchEvent(new Event("focus"));
  await flush();
  assert.equal(device.watches, 2);
  assert.deepEqual(restarts, [{ why: "focus", since: 1_000_000 }]);
});

test("watchKeiser backs off while an idle bike stays quiet, and starts over once readings return", async (t) => {
  const { device, restarts, tick } = await startWatch(t);
  device.advert({ idle: true });
  await tick(7000);
  assert.equal(restarts.length, 1);
  await tick(12_000);
  assert.equal(restarts.length, 1);
  await tick(1000);
  assert.equal(restarts.length, 2);
  device.advert({ idle: true });
  await tick(7000);
  assert.equal(restarts.length, 3);
  assert.deepEqual(restarts.map((r) => r.why), ["quiet", "quiet", "quiet"]);
});

test("watchKeiser resetBackoff starts the idle wait over at 6 seconds", async (t) => {
  const { device, restarts, conn, tick } = await startWatch(t);
  device.advert({ idle: true });
  await tick(7000);
  await tick(13_000);
  assert.equal(restarts.length, 2);
  conn.resetBackoff();
  await tick(7000);
  assert.equal(restarts.length, 3);
});

test("findDevice picks the remembered bike by id", () => {
  const devices = [{ id: "a", name: "M3" }, { id: "b", name: "M3" }];
  assert.equal(findDevice(devices, "b"), devices[1]);
  assert.equal(findDevice(devices, "c"), null);
  assert.equal(findDevice(devices, ""), null);
  assert.equal(findDevice([], "a"), null);
});

test("isShowable keeps the last reading on screen through a listener restart", () => {
  assert.ok(HOLD_MS > REWATCH_MS + 1000);
  assert.equal(isShowable({ at: 1000 }, 1000 + REWATCH_MS + 1000), true);
  assert.equal(isShowable({ at: 1000 }, 1000 + HOLD_MS), false);
  assert.equal(isShowable(null), false);
});

test("a ride logs the gap from the last reading to the next, with the restart that happened inside it", async (t) => {
  const { device, restarts, readings, tick } = await startWatch(t);
  let log = dropLog();
  const clock = { t: 30_000, at: 1_000_000 };
  const feed = () => {
    while (readings.length) log = logReading(log, readings.shift(), { clock, running: true });
    while (restarts.length) log = logRestart(log, restarts.shift().why);
  };
  await tick(2000);
  device.advert();
  feed();
  await tick(5000);
  feed();
  await tick(4000);
  device.advert();
  feed();
  assert.deepEqual(dropFields(log).drops, [{ t: 32_000, sec: 9, why: "quiet" }]);
});

test("watchKeiser reports every raw broadcast, the ones it can't read, and each restart", async (t) => {
  const events = [];
  const { device, tick } = await startWatch(t, { onSignal: (event, fields) => events.push({ event, ...fields }) });
  assert.deepEqual(events.map((e) => [e.event, e.why]), [["watch_start", "connect"], ["watch_ready", undefined]]);
  device.advert();
  const advert = events.at(-1);
  assert.equal(advert.event, "advert");
  assert.equal(advert.rssi, -61);
  assert.equal(advert.bytes, DOCS_EXAMPLE.replace(/[^0-9a-f]/gi, "").toLowerCase().slice(4));
  assert.ok(advert.cadence > 0);
  device.dispatchEvent(Object.assign(new Event("advertisementreceived"), { manufacturerData: new Map([[KEISER_COMPANY_ID, new DataView(new ArrayBuffer(3))]]) }));
  assert.equal(events.at(-1).note, "unreadable");
  device.dispatchEvent(Object.assign(new Event("advertisementreceived"), { manufacturerData: new Map() }));
  assert.equal(events.at(-1).note, "no Keiser data");
  device.watchingAdvertisements = false;
  await tick(1000);
  assert.deepEqual(events.slice(-2).map((e) => [e.event, e.why]), [["watch_start", "stopped"], ["watch_ready", undefined]]);
  window.dispatchEvent(new Event("blur"));
  assert.equal(events.at(-1).event, "blur");
});

test("a recorder that throws never costs a reading", async (t) => {
  const { device, readings } = await startWatch(t, { onSignal: () => { throw new Error("log broke"); } });
  device.advert();
  assert.equal(readings.length, 1);
});
