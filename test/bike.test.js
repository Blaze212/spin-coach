import { test } from "node:test";
import assert from "node:assert/strict";
import { HOLD_MS, KEISER_COMPANY_ID, MAX_REWATCH_MS, REWATCH_MS, closeDrop, dropText, findDevice, isFresh, isShowable, openDrop, parseKeiser, quietWait, restartWhy, watchKeiser, withCompanyPrefix } from "../public/bike.js";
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
  assert.deepEqual(said, [[SUSTAIN_MS, "You're in gear 13. Bump up to 15."]]);
});

test("a brief dip does not nudge", () => {
  const readings = [...Array(5).fill(at(70, 13)), ...Array(10).fill(at(70, 16))];
  assert.deepEqual(ride(readings), []);
});

test("gear wins over cadence, then the coach waits before nudging again", () => {
  const said = ride(Array(40).fill(at(50, 13)));
  assert.equal(said[0][1], "You're in gear 13. Bump up to 15.");
  assert.ok(said[1][0] - said[0][0] >= GAP_MS);
});

test("cadence nudges when gear is fine, with slack around the range", () => {
  assert.deepEqual(ride(Array(10).fill(at(58, 16))), []);
  assert.deepEqual(ride(Array(10).fill(at(50, 16))), [[SUSTAIN_MS, "Cadence 50. Lift it to 60."]]);
  assert.deepEqual(ride(Array(10).fill(at(90, 16))), [[SUSTAIN_MS, "Cadence 90. Settle it back to 75."]]);
});

test("one gear over the top is fine, two over gets a nudge", () => {
  assert.deepEqual(ride(Array(10).fill(at(70, 19))), []);
  assert.deepEqual(ride(Array(10).fill(at(70, 20))), [[SUSTAIN_MS, "You're in gear 20. Drop to 18."]]);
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
  assert.deepEqual(intervalRide([...work, ...rest]), [[5000 + SUSTAIN_MS, "You're in gear 11. Drop to 9."]]);
});

test("no nudge with under five seconds left in a work or rest period", () => {
  const rest = Array.from({ length: 10 }, (_, i) => ({ reading: at(100, 13), track: { cadence: [75, 85], gear: [13, 13] }, period: { key: "rest:1", leftMs: (10 - i) * 1000 } }));
  assert.deepEqual(intervalRide(rest), []);
});

test("the tail of a sprint song after the last round still nudges", () => {
  const tail = Array.from({ length: 10 }, () => ({ reading: at(80, 13), track: sprintRest, period: { key: "done:3", leftMs: 50_000 } }));
  assert.deepEqual(intervalRide(tail), [[SUSTAIN_MS, "You're in gear 13. Drop to 9."]]);
});

test("restartWhy restarts a stopped watch at once", () => {
  const now = 100_000;
  assert.equal(restartWhy({ watching: false, lastAt: now - 100, startedAt: now - 1000, now }), "stopped");
  assert.equal(restartWhy({ watching: true, lastAt: now - 500, startedAt: now - 60_000, now }), null);
  assert.equal(restartWhy({ watching: true, lastAt: null, startedAt: now - 1000, now }), null);
  assert.equal(restartWhy({ watching: true, lastAt: now - 60_000, startedAt: now - 1000, now }), null);
});

test("restartWhy gives a running watch 6 seconds of quiet before restarting it", () => {
  const now = 100_000;
  assert.equal(REWATCH_MS, 6000);
  assert.equal(restartWhy({ watching: true, lastAt: now - 4500, startedAt: now - 60_000, now }), null);
  assert.equal(restartWhy({ watching: true, lastAt: now - REWATCH_MS, startedAt: now - 60_000, now }), null);
  assert.equal(restartWhy({ watching: true, lastAt: now - REWATCH_MS - 1, startedAt: now - 60_000, now }), "quiet");
});

test("restartWhy waits twice as long after each quiet restart that brings nothing back, up to 30 seconds", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 9].map(quietWait), [6000, 12_000, 24_000, 30_000, 30_000, MAX_REWATCH_MS]);
  const now = 100_000;
  const quiet = (sinceStart, quietRestarts) => restartWhy({ watching: true, lastAt: now - 90_000, startedAt: now - sinceStart, quietRestarts, now });
  assert.equal(quiet(7000, 1), null);
  assert.equal(quiet(12_001, 1), "quiet");
  assert.equal(quiet(24_000, 2), null);
  assert.equal(quiet(30_001, 5), "quiet");
});

test("restartWhy on focus or click only restarts when nothing came in for 3 seconds", () => {
  const now = 100_000;
  assert.equal(restartWhy({ trigger: "focus", watching: true, lastAt: now - 1000, startedAt: now - 60_000, now }), null);
  assert.equal(restartWhy({ trigger: "focus", watching: true, lastAt: now - 3500, startedAt: now - 60_000, now }), "focus");
  assert.equal(restartWhy({ trigger: "click", watching: true, lastAt: now - 3500, startedAt: now - 60_000, now }), "click");
  assert.equal(restartWhy({ trigger: "focus", watching: true, lastAt: now - 9000, startedAt: now - 1000, now }), null);
  assert.equal(restartWhy({ trigger: "focus", watching: false, lastAt: now - 1000, startedAt: now - 60_000, now }), "focus");
});

test("a drop opens once, and readings coming back close it with the time lost", () => {
  let drops = openDrop([], { t: 60_000, at: 10_000, why: "quiet" });
  drops = openDrop(drops, { t: 70_000, at: 20_000, why: "focus" });
  assert.equal(drops.length, 1);
  drops = closeDrop(drops, 17_540);
  assert.deepEqual(drops, [{ t: 60_000, sec: 7.5, why: "quiet" }]);
  assert.equal(closeDrop(drops, 30_000), drops);
  drops = openDrop(drops, { t: 90_000, at: 40_000, why: "stopped" });
  assert.deepEqual(drops[1], { t: 90_000, at: 40_000, why: "stopped" });
});

test("a drop still open when the ride finishes is closed at the finish", () => {
  const drops = closeDrop(openDrop([], { t: 1000, at: 5000, why: "stopped" }), 9000);
  assert.deepEqual(drops, [{ t: 1000, sec: 4, why: "stopped" }]);
});

test("dropText sums the time lost, and says nothing for a ride with no drops", () => {
  assert.equal(dropText(undefined), "");
  assert.equal(dropText([]), "");
  assert.equal(dropText("junk"), "");
  assert.equal(dropText([{ t: 0, sec: "7", why: "quiet" }, { t: 9, sec: 3, why: "quiet" }]), "Signal dropped 2 times, 3 s lost");
  assert.equal(dropText([{ t: 0, sec: 7.4, why: "quiet" }]), "Signal dropped 1 time, 7 s lost");
  assert.equal(dropText([{ t: 0, sec: 7.5, why: "quiet" }, { t: 9, sec: 12.6, why: "stopped" }]), "Signal dropped 2 times, 20 s lost");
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
    advert() {
      const full = hex(DOCS_EXAMPLE);
      const event = Object.assign(new Event("advertisementreceived"), { manufacturerData: new Map([[KEISER_COMPANY_ID, new DataView(full.buffer, 2)]]) });
      device.dispatchEvent(event);
    },
  });
  return device;
}

async function startWatch(t) {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 1_000_000 });
  globalThis.window = Object.assign(new EventTarget(), { BluetoothDevice: { prototype: { watchAdvertisements() {} } } });
  globalThis.document = Object.assign(new EventTarget(), { hidden: false });
  const device = fakeKeiser();
  const restarts = [];
  const readings = [];
  const conn = await watchKeiser(device, { onReading: (r) => readings.push(r), onStatus: () => {}, onRestart: (r) => restarts.push(r) });
  t.after(() => conn.disconnect());
  const tick = async (ms) => {
    for (let i = 0; i < ms / 1000; i++) {
      t.mock.timers.tick(1000);
      await flush();
    }
  };
  return { device, restarts, readings, tick };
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

test("watchKeiser leaves a healthy watch alone through a 5 second gap", async (t) => {
  const { device, restarts, tick } = await startWatch(t);
  device.advert();
  await tick(5000);
  device.advert();
  await tick(5000);
  assert.equal(device.watches, 1);
  assert.deepEqual(restarts, []);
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

test("watchKeiser measures the gap from the last reading to the next one", async (t) => {
  const { device, restarts, readings, tick } = await startWatch(t);
  await tick(2000);
  device.advert();
  await tick(7000);
  assert.deepEqual(restarts, [{ why: "quiet", since: 1_002_000 }]);
  await tick(2000);
  device.advert();
  let drops = openDrop([], { t: 30_000, at: restarts[0].since, why: restarts[0].why });
  drops = closeDrop(drops, readings.at(-1).at);
  assert.deepEqual(drops, [{ t: 30_000, sec: 9, why: "quiet" }]);
});

test("watchKeiser backs off while the bike stays quiet, and starts over once readings return", async (t) => {
  const { device, restarts, tick } = await startWatch(t);
  device.advert();
  await tick(7000);
  assert.equal(restarts.length, 1);
  await tick(12_000);
  assert.equal(restarts.length, 1);
  await tick(1000);
  assert.equal(restarts.length, 2);
  device.advert();
  await tick(7000);
  assert.equal(restarts.length, 3);
  assert.deepEqual(restarts.map((r) => r.why), ["quiet", "quiet", "quiet"]);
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
