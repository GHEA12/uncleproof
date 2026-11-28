// Append-only, hash-chained receipt ledger (JSONL). Every receipt carries
// the hash of the previous one, so quietly editing history breaks the
// chain and `verify()` says where. Same pattern as the ListGuard and
// ScreenReceipt ledgers.

import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

/** Deterministic JSON: object keys sorted at every depth. */
export function canonical(obj) {
  if (obj === null || typeof obj !== "object") return JSON.stringify(obj);
  if (Array.isArray(obj)) return "[" + obj.map(canonical).join(",") + "]";
  return "{" + Object.keys(obj).sort().map((k) => JSON.stringify(k) + ":" + canonical(obj[k])).join(",") + "}";
}

export function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

export class Ledger {
  constructor(path) {
    this.path = path;
  }

  entries() {
    if (!existsSync(this.path)) return [];
    return readFileSync(this.path, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  }

  append(entry) {
    const prior = this.entries();
    const prev = prior.length ? prior[prior.length - 1].hash : "GENESIS";
    const body = { seq: prior.length + 1, ts: new Date().toISOString(), ...entry, prev };
    const hash = sha256(canonical(body));
    const receipt = { ...body, hash, receipt_id: hash.slice(0, 12) };
    mkdirSync(dirname(this.path), { recursive: true });
    appendFileSync(this.path, JSON.stringify(receipt) + "\n");
    return receipt;
  }

  verify() {
    const entries = this.entries();
    let prev = "GENESIS";
    for (const entry of entries) {
      if (entry.prev !== prev) return { ok: false, count: entries.length, brokenAt: entry.seq };
      const { hash, receipt_id, ...rest } = entry;
      if (sha256(canonical(rest)) !== hash) return { ok: false, count: entries.length, brokenAt: entry.seq };
      prev = hash;
    }
    return { ok: true, count: entries.length };
  }
}
