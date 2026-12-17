import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { MAX_ROWS, SIGNAL_COLUMNS } from "./public/signal.js";
import { HISTORY_DIR } from "./rides-store.mjs";

const SIGNAL_DIR = join(HISTORY_DIR, "signal");

function csvCell(value) {
  const text = String(value ?? "").replace(/\s+/g, " ");
  return /[",]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

const csvRow = (row) => [new Date(row.ms).toISOString(), ...SIGNAL_COLUMNS.map((c) => row[c])].map(csvCell).join(",") + "\n";

const isRow = (row) => Number.isSafeInteger(row?.ms) && typeof row.event === "string";

export function appendSignal(batch, { dir = SIGNAL_DIR } = {}) {
  const { id, rows } = batch ?? {};
  if (!/^\d{8}-\d{6}$/.test(id ?? "") || !Array.isArray(rows) || rows.length > MAX_ROWS || !rows.every(isRow)) throw new Error("Not a signal log.");
  mkdirSync(dir, { recursive: true });
  const file = `${id}.csv`;
  const header = existsSync(join(dir, file)) ? "" : ["time", ...SIGNAL_COLUMNS].join(",") + "\n";
  appendFileSync(join(dir, file), header + rows.map(csvRow).join(""));
  return { file, rows: rows.length };
}
