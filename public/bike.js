export const KEISER_COMPANY_ID = 0x0102;
const MIN_LENGTH = 19;
const STALE_MS = 3000;

function isRealtime(dataType) {
  return dataType === 0 || (dataType >= 128 && dataType <= 227);
}

export function parseKeiser(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length < MIN_LENGTH || b[0] !== 0x02 || b[1] !== 0x01) return null;
  if (!isRealtime(b[4])) return null;
  const u16 = (i) => b[i] | (b[i + 1] << 8);
  const distanceRaw = u16(16);
  const heartRate = u16(8) / 10;
  return {
    version: `${b[2].toString(16)}.${b[3].toString(16)}`,
    equipmentId: b[5],
    cadence: Math.round(u16(6) / 10),
    heartRate: heartRate > 0 ? Math.round(heartRate) : null,
    power: u16(10),
    calories: u16(12),
    durationSec: b[14] * 60 + b[15],
    distance: (distanceRaw & 0x7fff) / 10,
    distanceUnit: distanceRaw & 0x8000 ? "km" : "mi",
    gear: b[18] >= 1 && b[18] <= 24 ? b[18] : null,
  };
}

export function withCompanyPrefix(dataView) {
  const payload = new Uint8Array(dataView.buffer, dataView.byteOffset, dataView.byteLength);
  const full = new Uint8Array(payload.length + 2);
  full.set([0x02, 0x01]);
  full.set(payload, 2);
  return full;
}

export function isFresh(reading, now = Date.now()) {
  return Boolean(reading) && now - reading.at < STALE_MS;
}

export const HOLD_MS = 10000;

export function isShowable(reading, now = Date.now()) {
  return Boolean(reading) && now - reading.at < HOLD_MS;
}

export const REWATCH_MS = 4000;

export function needsRewatch({ watching, lastAt, startedAt, now }) {
  if (!watching) return true;
  return now - Math.max(lastAt ?? 0, startedAt) > REWATCH_MS;
}

function assertWatchSupport() {
  if (!window.BluetoothDevice?.prototype.watchAdvertisements) {
    throw new Error(
      "Chrome needs one setting to read the bike: open chrome://flags, turn on 'Experimental Web Platform features', and relaunch Chrome.",
    );
  }
}

export async function pickKeiser() {
  if (!navigator.bluetooth?.requestDevice) {
    throw new Error("This browser can't use Bluetooth. Use Chrome on a laptop.");
  }
  assertWatchSupport();
  return navigator.bluetooth.requestDevice({
    filters: [{ name: "M3" }, { manufacturerData: [{ companyIdentifier: KEISER_COMPANY_ID }] }],
    optionalManufacturerData: [KEISER_COMPANY_ID],
  });
}

export function findDevice(devices, id) {
  if (!id) return null;
  return devices.find((d) => d.id === id) ?? null;
}

export async function savedKeiser(id) {
  if (!id || !navigator.bluetooth?.getDevices) return null;
  return findDevice(await navigator.bluetooth.getDevices(), id);
}

export async function watchKeiser(device, { onReading, onStatus }) {
  assertWatchSupport();
  const name = device.name ?? "Keiser M3";
  let abort = null;
  let lastAt = null;
  let startedAt = 0;
  let busy = false;
  let restarts = 0;

  const onAdvert = (event) => {
    const data = event.manufacturerData.get(KEISER_COMPANY_ID);
    if (!data) return;
    const reading = parseKeiser(withCompanyPrefix(data));
    if (!reading) return;
    lastAt = Date.now();
    onReading({ ...reading, at: lastAt });
  };

  const watch = async () => {
    abort?.abort();
    abort = new AbortController();
    startedAt = Date.now();
    await device.watchAdvertisements({ signal: abort.signal });
  };

  const rewatch = async () => {
    if (busy) return;
    busy = true;
    try {
      await watch();
      restarts += 1;
      onStatus(`Listening to ${name}. Signal picked back up ${restarts}×.`);
    } catch {
      onStatus("Lost the bike signal. Click anywhere on this page to pick it back up.");
    } finally {
      busy = false;
    }
  };

  const check = () => {
    if (document.hidden) return;
    if (needsRewatch({ watching: device.watchingAdvertisements, lastAt, startedAt, now: Date.now() })) rewatch();
  };

  device.addEventListener("advertisementreceived", onAdvert);
  await watch();
  onStatus(`Listening to ${name}. Pedal to wake the console. Keep this Chrome window in front.`);
  const timer = setInterval(check, 1000);
  window.addEventListener("focus", rewatch);
  document.addEventListener("click", check);

  return {
    name,
    id: device.id,
    disconnect() {
      clearInterval(timer);
      window.removeEventListener("focus", rewatch);
      document.removeEventListener("click", check);
      abort?.abort();
      device.removeEventListener("advertisementreceived", onAdvert);
    },
  };
}

export function simulatedBike({ getTarget, onReading, intervalMs = 500 }) {
  const started = Date.now();
  const timer = setInterval(() => {
    const target = getTarget();
    if (!target) return;
    const [cLo, cHi] = target.cadence;
    const [gLo] = target.gear;
    const settling = target.positionMs < 15_000;
    const wobble = Math.round((Math.random() - 0.5) * 6);
    const gear = settling ? Math.max(1, gLo - 2) : gLo;
    const cadence = Math.round((cLo + cHi) / 2) + wobble;
    onReading({
      version: "sim",
      equipmentId: 0,
      cadence,
      heartRate: 110 + gear * 2,
      power: Math.round(cadence * gear * 0.25),
      calories: 0,
      durationSec: Math.floor((Date.now() - started) / 1000),
      distance: 0,
      distanceUnit: "mi",
      gear,
      at: Date.now(),
    });
  }, intervalMs);
  return { name: "Simulated bike", disconnect: () => clearInterval(timer) };
}
