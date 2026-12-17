export const SIGNAL_COLUMNS = ["ms", "event", "why", "rssi", "tx", "bytes", "cadence", "power", "gear", "hr", "note"];
export const MAX_ROWS = 5000;
const FLUSH_MS = 5000;

export function sessionId(ms) {
  const d = new Date(ms);
  const two = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
}

export function hexBytes(view) {
  return [...new Uint8Array(view.buffer, view.byteOffset, view.byteLength)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function postSignal(batch) {
  const res = await fetch("/api/signal", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(batch),
    keepalive: batch.rows.length < 300,
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(await res.text());
}

export function signalLog({ post = postSignal, now = Date.now } = {}) {
  const id = sessionId(now());
  let rows = [];
  let sending = null;

  const send = async () => {
    const batch = rows;
    rows = [];
    try {
      await post({ id, rows: batch });
    } catch {
      rows = [...batch, ...rows].slice(-MAX_ROWS);
    }
  };

  return {
    id,
    size: () => rows.length,
    add(event, fields = {}) {
      rows.push({ ms: now(), event, ...fields });
      if (rows.length > MAX_ROWS) rows.shift();
    },
    flush() {
      if (sending) return sending;
      if (!rows.length) return Promise.resolve();
      sending = send().finally(() => (sending = null));
      return sending;
    },
  };
}

export function startSignalLog() {
  const log = signalLog();
  const timer = setInterval(log.flush, FLUSH_MS);
  window.addEventListener("pagehide", log.flush);
  return {
    ...log,
    stop() {
      clearInterval(timer);
      window.removeEventListener("pagehide", log.flush);
      return log.flush();
    },
  };
}
