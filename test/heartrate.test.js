import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { MAX_RETRY_MS, connectHeartRate, parseHeartRate, pickHeartRate, reconnectDelay, simHeartRate, sourceLabel } from "../public/heartrate.js";
import { isShowable } from "../public/bike.js";

const bytes = (...b) => Uint8Array.from(b);

test("parseHeartRate reads an 8-bit value when flags bit 0 is clear", () => {
  assert.deepEqual(parseHeartRate(bytes(0x00, 0x8c)), { heartRate: 140, contact: null });
});

test("parseHeartRate reads a 16-bit little-endian value when flags bit 0 is set", () => {
  assert.deepEqual(parseHeartRate(bytes(0x01, 0x9b, 0x00)), { heartRate: 155, contact: null });
});

test("parseHeartRate accepts a DataView like Chrome hands over", () => {
  const buf = bytes(0xff, 0x00, 0x78).buffer;
  assert.equal(parseHeartRate(new DataView(buf, 1)).heartRate, 120);
});

test("parseHeartRate reports sensor contact when the device supports it", () => {
  assert.equal(parseHeartRate(bytes(0x06, 0x8c)).contact, true);
  assert.equal(parseHeartRate(bytes(0x02, 0x8c)).contact, null);
});

test("parseHeartRate treats a strap that reports no skin contact as no reading", () => {
  assert.equal(parseHeartRate(bytes(0x04, 0x8c)), null);
});

test("parseHeartRate isn't confused by energy expended and RR intervals after the value", () => {
  assert.deepEqual(parseHeartRate(bytes(0x18, 0x8c, 0x10, 0x27, 0x00, 0x04, 0x20, 0x03)), { heartRate: 140, contact: null });
  assert.deepEqual(parseHeartRate(bytes(0x19, 0x8c, 0x00, 0x10, 0x27, 0x00, 0x04)), { heartRate: 140, contact: null });
});

test("parseHeartRate treats zero, out-of-range and truncated packets as no reading", () => {
  assert.equal(parseHeartRate(bytes(0x00, 0x00)), null);
  assert.equal(parseHeartRate(bytes(0x01, 0x00, 0x00)), null);
  assert.equal(parseHeartRate(bytes(0x00, 0xff)), null);
  assert.equal(parseHeartRate(bytes(0x01, 0x2c, 0x01)), null);
  assert.equal(parseHeartRate(bytes(0x00, 0x14)), null);
  assert.equal(parseHeartRate(bytes(0x01, 0x8c)), null);
  assert.equal(parseHeartRate(bytes(0x00)), null);
  assert.equal(parseHeartRate(bytes()), null);
});

test("reconnectDelay backs off and caps, never zero", () => {
  const waits = Array.from({ length: 10 }, (_, i) => reconnectDelay(i));
  assert.deepEqual(waits.slice(0, 5), [1000, 2000, 4000, 8000, 16000]);
  assert.ok(waits.every((w) => w >= 1000 && w <= MAX_RETRY_MS));
  assert.equal(waits.at(-1), MAX_RETRY_MS);
  assert.equal(reconnectDelay(1000), MAX_RETRY_MS);
});

test("pickHeartRate prefers a fresh HR device over the bike", () => {
  const now = 10_000;
  const hr = { heartRate: 150, label: "Garmin", at: now - 500 };
  const bike = { heartRate: 120, at: now - 500 };
  assert.deepEqual(pickHeartRate({ hr, bike }, now), { bpm: 150, source: "Garmin" });
});

test("pickHeartRate falls back to the bike when the HR device is stale or silent", () => {
  const now = 10_000;
  const bike = { heartRate: 120, at: now - 500 };
  assert.deepEqual(pickHeartRate({ hr: { heartRate: 150, label: "Garmin", at: now - 5000 }, bike }, now), { bpm: 120, source: "bike" });
  assert.deepEqual(pickHeartRate({ hr: null, bike }, now), { bpm: 120, source: "bike" });
});

test("pickHeartRate gives nothing when neither source has a fresh heart rate", () => {
  const now = 10_000;
  assert.equal(pickHeartRate({ hr: null, bike: { heartRate: null, at: now } }, now), null);
  assert.equal(pickHeartRate({ hr: { heartRate: 150, label: "Garmin", at: 0 }, bike: { heartRate: 120, at: 0 } }, now), null);
  assert.equal(pickHeartRate({}, now), null);
});

test("pickHeartRate takes a looser freshness check for the tile", () => {
  const now = 10_000;
  const hr = { heartRate: 150, label: "Garmin", at: now - 5000 };
  assert.deepEqual(pickHeartRate({ hr, bike: null }, now, isShowable), { bpm: 150, source: "Garmin" });
});

test("sourceLabel says Garmin for Garmin watches and straps, otherwise the device's name", () => {
  assert.equal(sourceLabel("Forerunner 265"), "Garmin");
  assert.equal(sourceLabel("fenix 7"), "Garmin");
  assert.equal(sourceLabel("HRM-Pro:123456"), "Garmin");
  assert.equal(sourceLabel("Polar H10 1A2B3C4D"), "Polar H10 1A2B3C");
  assert.equal(sourceLabel(""), "HR monitor");
  assert.equal(sourceLabel(undefined), "HR monitor");
});

const run = (target, ticks, start) => {
  let hr = start;
  for (let i = 0; i < ticks; i++) hr = simHeartRate(hr, target);
  return hr;
};
const flat = { cadence: [80, 90], gear: [10, 12] };
const climb = { cadence: [60, 75], gear: [17, 19] };

test("simHeartRate climbs with effort and settles higher on a harder target", () => {
  const easy = run(flat, 300, 90);
  const hard = run(climb, 300, 90);
  assert.ok(hard > easy + 10, `${hard} vs ${easy}`);
  assert.ok(easy >= 100 && hard <= 190);
});

test("simHeartRate moves gradually, rising slower than it falls", () => {
  const up = simHeartRate(100, climb) - 100;
  const down = 170 - simHeartRate(170, null);
  assert.ok(up > 0 && up <= 1);
  assert.ok(down > up && down <= 2);
});

test("simHeartRate drifts back to resting when nothing is playing", () => {
  assert.equal(run(null, 300, 160), run(null, 300, 70));
  assert.ok(run(null, 300, 160) < 100);
});

function fakeDevice({ failConnects = 0 } = {}) {
  const listeners = {};
  const char = {
    listeners: {},
    addEventListener(type, fn) {
      this.listeners[type] = fn;
    },
    removeEventListener(type) {
      delete this.listeners[type];
    },
    startNotifications: async () => {},
    send(...b) {
      this.listeners.characteristicvaluechanged?.({ target: { value: new DataView(Uint8Array.from(b).buffer) } });
    },
  };
  const calls = [];
  const device = {
    id: "hr-1",
    name: "Forerunner 265",
    char,
    calls,
    addEventListener: (type, fn) => (listeners[type] = fn),
    removeEventListener: (type) => delete listeners[type],
    fire: (type) => listeners[type]?.(),
    listeners,
    gatt: {
      connected: false,
      async connect() {
        calls.push("connect");
        if (failConnects-- > 0) throw new Error("out of range");
        this.connected = true;
        return {
          getPrimaryService: async (s) => {
            calls.push(s);
            return {
              getCharacteristic: async (c) => {
                calls.push(c);
                return char;
              },
            };
          },
        };
      },
      disconnect() {
        calls.push("disconnect");
        this.connected = false;
      },
    },
  };
  return device;
}

const flush = () => new Promise((r) => setImmediate(r));

test("connectHeartRate subscribes to the heart rate measurement and passes readings on", async () => {
  const device = fakeDevice();
  const readings = [];
  const conn = await connectHeartRate(device, { onReading: (r) => readings.push(r), onStatus: () => {} });
  assert.deepEqual(device.calls, ["connect", "heart_rate", "heart_rate_measurement"]);
  device.char.send(0x00, 0x8c);
  device.char.send(0x00, 0x00);
  assert.equal(readings.length, 1);
  assert.equal(readings[0].heartRate, 140);
  assert.equal(readings[0].label, "Garmin");
  assert.equal(typeof readings[0].at, "number");
  assert.equal(conn.id, "hr-1");
  conn.disconnect();
});

test("connectHeartRate reconnects after a drop on a capped backoff, and stops when disconnected", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const device = fakeDevice();
  const conn = await connectHeartRate(device, { onReading: () => {}, onStatus: () => {} });
  device.gatt.connect = mock.fn(async () => {
    throw new Error("out of range");
  });
  device.fire("gattserverdisconnected");
  t.mock.timers.tick(999);
  await flush();
  assert.equal(device.gatt.connect.mock.callCount(), 0);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(device.gatt.connect.mock.callCount(), 1);
  t.mock.timers.tick(1999);
  await flush();
  assert.equal(device.gatt.connect.mock.callCount(), 1);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(device.gatt.connect.mock.callCount(), 2);
  conn.disconnect();
  t.mock.timers.tick(MAX_RETRY_MS * 2);
  await flush();
  assert.equal(device.gatt.connect.mock.callCount(), 2);
  assert.equal(device.listeners.gattserverdisconnected, undefined);
});

test("connectHeartRate picks the stream back up once a reconnect works", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const device = fakeDevice();
  const readings = [];
  const conn = await connectHeartRate(device, { onReading: (r) => readings.push(r), onStatus: () => {} });
  device.fire("gattserverdisconnected");
  t.mock.timers.tick(1000);
  await flush();
  device.char.send(0x00, 0x90);
  assert.equal(readings.at(-1).heartRate, 144);
  device.fire("gattserverdisconnected");
  t.mock.timers.tick(999);
  await flush();
  assert.equal(device.calls.filter((c) => c === "connect").length, 2);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(device.calls.filter((c) => c === "connect").length, 3);
  conn.disconnect();
});
