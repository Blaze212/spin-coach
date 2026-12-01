import { test } from "node:test";
import assert from "node:assert/strict";
import { KEEP_RIDES, listRides, rideRecord, saveRide } from "../public/history.js";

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
  const rec = rideRecord(ride, { ftp: 220, baseGear: 10, startedAt: 5, steps: [[{ atSec: 0, gear: 16 }]] });
  assert.equal(rec.id, "5");
  assert.equal(rec.tracks[0].cues, undefined);
  assert.deepEqual(rec.tracks[0].steps, [{ atSec: 0, gear: 16 }]);
  assert.deepEqual(rec.samples, []);
});
