import { findDevice, isFresh } from "./bike.js";

const MIN_BPM = 30;
const MAX_BPM = 230;
export const MAX_RETRY_MS = 30000;
const FIRST_RETRY_MS = 1000;
const RESTING_BPM = 75;

export function parseHeartRate(data) {
  const b = data instanceof DataView ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);
  if (b.length < 2) return null;
  const flags = b[0];
  const wide = flags & 0x01;
  if (wide && b.length < 3) return null;
  const contact = flags & 0x04 ? Boolean(flags & 0x02) : null;
  if (contact === false) return null;
  const heartRate = wide ? b[1] | (b[2] << 8) : b[1];
  if (heartRate < MIN_BPM || heartRate > MAX_BPM) return null;
  return { heartRate, contact };
}

export function reconnectDelay(attempt) {
  return Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** Math.max(0, attempt));
}

export function pickHeartRate({ hr, bike } = {}, now = Date.now(), fresh = isFresh) {
  if (fresh(hr, now) && hr.heartRate) return { bpm: hr.heartRate, source: hr.label };
  if (fresh(bike, now) && bike.heartRate) return { bpm: bike.heartRate, source: "bike" };
  return null;
}

const GARMIN = /garmin|forerunner|f[eē]nix|venu|vivoactive|epix|instinct|enduro|hrm-/i;

export function sourceLabel(name) {
  const trimmed = (name ?? "").trim();
  if (!trimmed) return "HR monitor";
  if (GARMIN.test(trimmed)) return "Garmin";
  return trimmed.slice(0, 16);
}

function effortBpm(target) {
  if (!target) return RESTING_BPM;
  const [cLo, cHi] = target.cadence;
  const bpm = 60 + target.gear[0] * 4 + ((cLo + cHi) / 2) * 0.4;
  return Math.min(185, Math.max(95, bpm));
}

export function simHeartRate(prev, target) {
  return prev + Math.min(1, Math.max(-2, effortBpm(target) - prev));
}

export function simulatedHeartRate({ getTarget, onReading, intervalMs = 1000 }) {
  let bpm = 90;
  const timer = setInterval(() => {
    bpm = simHeartRate(bpm, getTarget());
    onReading({ heartRate: Math.round(bpm), label: "simulated", at: Date.now() });
  }, intervalMs);
  return { name: "Simulated HR", label: "simulated", disconnect: () => clearInterval(timer) };
}

export async function pickHeartRateDevice() {
  if (!navigator.bluetooth?.requestDevice) {
    throw new Error("This browser can't use Bluetooth. Use Chrome on a laptop.");
  }
  return navigator.bluetooth.requestDevice({ filters: [{ services: ["heart_rate"] }] });
}

export async function savedHeartRateDevice(id) {
  if (!id || !navigator.bluetooth?.getDevices) return null;
  return findDevice(await navigator.bluetooth.getDevices(), id);
}

export async function connectHeartRate(device, { onReading, onStatus }) {
  const name = device.name ?? "heart rate monitor";
  const label = sourceLabel(device.name);
  let char = null;
  let timer = null;
  let attempt = 0;
  let stopped = false;

  const onValue = (event) => {
    const reading = parseHeartRate(event.target.value);
    if (reading) onReading({ heartRate: reading.heartRate, label, at: Date.now() });
  };

  const unsubscribe = () => {
    char?.removeEventListener("characteristicvaluechanged", onValue);
    char = null;
  };

  const connect = async () => {
    const server = await device.gatt.connect();
    const service = await server.getPrimaryService("heart_rate");
    const next = await service.getCharacteristic("heart_rate_measurement");
    unsubscribe();
    char = next;
    char.addEventListener("characteristicvaluechanged", onValue);
    await char.startNotifications();
    attempt = 0;
    onStatus(`Heart rate from ${name}.`);
  };

  const retry = () => {
    if (stopped || timer) return;
    const wait = reconnectDelay(attempt);
    attempt += 1;
    onStatus(`Lost ${name}. Trying again in ${Math.round(wait / 1000)} s.`);
    timer = setTimeout(async () => {
      timer = null;
      if (stopped) return;
      try {
        await connect();
      } catch {
        retry();
      }
    }, wait);
  };

  const onDisconnect = () => {
    unsubscribe();
    retry();
  };

  device.addEventListener("gattserverdisconnected", onDisconnect);
  try {
    await connect();
  } catch (err) {
    device.removeEventListener("gattserverdisconnected", onDisconnect);
    throw err;
  }

  return {
    name,
    label,
    id: device.id,
    disconnect() {
      stopped = true;
      clearTimeout(timer);
      device.removeEventListener("gattserverdisconnected", onDisconnect);
      unsubscribe();
      if (device.gatt.connected) device.gatt.disconnect();
    },
  };
}
