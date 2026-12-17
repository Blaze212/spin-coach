import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_ROWS, SIGNAL_COLUMNS, hexBytes, sessionId, signalLog } from "../public/signal.js";
import { appendSignal } from "../signal-store.mjs";

const AT = new Date(2026, 11, 16, 18, 31, 5).getTime();
const flush = () => new Promise((r) => setImmediate(r));

test("sessionId names the file by local start time", () => {
  assert.equal(sessionId(AT), "20261216-183105");
});

test("hexBytes keeps the raw packet exactly, from a DataView with an offset", () => {
  const buf = Uint8Array.from([9, 9, 0x06, 0x30, 0x00, 0xff]).buffer;
  assert.equal(hexBytes(new DataView(buf, 2)), "063000ff");
});

test("signalLog sends what piled up, once, under one session", async () => {
  const sent = [];
  const log = signalLog({ post: async (b) => sent.push(b), now: () => AT });
  log.add("advert", { rssi: -60, gear: 12 });
  log.add("watch_start", { why: "quiet" });
  await log.flush();
  await log.flush();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].id, "20261216-183105");
  assert.deepEqual(sent[0].rows, [{ ms: AT, event: "advert", rssi: -60, gear: 12 }, { ms: AT, event: "watch_start", why: "quiet" }]);
});

test("rows survive a failed send and go out next time, in order", async () => {
  const sent = [];
  let fail = true;
  const log = signalLog({ now: () => AT, post: async (b) => { if (fail) throw new Error("down"); sent.push(...b.rows.map((r) => r.event)); } });
  log.add("a");
  await log.flush();
  log.add("b");
  fail = false;
  await log.flush();
  assert.deepEqual(sent, ["a", "b"]);
});

test("a slow send never sends the same rows twice", async () => {
  const sent = [];
  let release;
  const log = signalLog({ now: () => AT, post: (b) => { sent.push(b.rows.map((r) => r.event)); return new Promise((r) => (release = r)); } });
  log.add("a");
  const first = log.flush();
  log.add("b");
  const second = log.flush();
  await flush();
  assert.deepEqual(sent, [["a"]]);
  release();
  await first;
  await second;
  const third = log.flush();
  await flush();
  release();
  await third;
  assert.deepEqual(sent, [["a"], ["b"]]);
});

test("a server that stays down can't grow the log forever", async () => {
  const log = signalLog({ now: () => AT, post: async () => { throw new Error("down"); } });
  for (let i = 0; i < MAX_ROWS + 50; i++) log.add("advert");
  await log.flush();
  assert.equal(log.size(), MAX_ROWS);
});

test("appendSignal writes one CSV per session with a header, and adds to it", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "signal-")), "signal");
  const id = "20261216-183105";
  appendSignal({ id, rows: [{ ms: AT, event: "advert", rssi: -60, bytes: "0630", gear: 12 }] }, { dir });
  const out = appendSignal({ id, rows: [{ ms: AT + 1000, event: "watch_error", note: 'said "no", then\nquit' }] }, { dir });
  assert.deepEqual(out, { file: `${id}.csv`, rows: 1 });
  const lines = readFileSync(join(dir, `${id}.csv`), "utf8").split("\n");
  assert.equal(lines[0], ["time", ...SIGNAL_COLUMNS].join(","));
  assert.match(lines[1], new RegExp(`^${new Date(AT).toISOString()},${AT},advert,,-60,`));
  assert.match(readFileSync(join(dir, `${id}.csv`), "utf8"), /"said ""no"", then quit"/);
  assert.equal(readdirSync(dir).length, 1);
});

test("appendSignal refuses bad names and junk rows", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "signal-")), "signal");
  const row = { ms: AT, event: "advert" };
  for (const id of ["../x", "", "20261216", null, "20261216-183105/../a"]) assert.throws(() => appendSignal({ id, rows: [row] }, { dir }), /signal log/);
  for (const rows of [null, "x", [null], [{ event: "a" }], Array(MAX_ROWS + 1).fill(row)]) assert.throws(() => appendSignal({ id: "20261216-183105", rows }, { dir }), /signal log/);
  assert.equal(existsSync(dir), false);
});
