// UncleProof test suite. Runs entirely in mock mode: no network, no model,
// no external service. `npm test`.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runChecks } from "../src/checks.js";
import { Ledger } from "../src/ledger.js";
import { MockSmellChecker } from "../src/llm.js";
import { examineClaim } from "../src/uncle.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const NOW = new Date("2026-11-28T12:00:00Z"); // fixed "today" inside Hacksgiving week
const load = (name) => JSON.parse(readFileSync(join(ROOT, "examples", name), "utf8"));
const tempLedger = () => new Ledger(join(mkdtempSync(join(tmpdir(), "uncle-")), "ledger.jsonl"));
const mock = () => new MockSmellChecker();

test("clean claim is VERIFIED and lands in the ledger", async () => {
  const ledger = tempLedger();
  const receipt = await examineClaim(load("clean-claim.json"), { ledger, smellChecker: mock(), now: NOW });
  assert.equal(receipt.verdict, "VERIFIED");
  assert.ok(receipt.score >= 80, `score was ${receipt.score}`);
  assert.equal(receipt.llm_source, "mock");
  assert.equal(ledger.entries().length, 1);
  assert.equal(ledger.verify().ok, true);
});

test("turkey claim is a TURKEY: bad math, future delivery, no evidence", async () => {
  const ledger = tempLedger();
  const receipt = await examineClaim(load("turkey-claim.json"), { ledger, smellChecker: mock(), now: NOW });
  assert.equal(receipt.verdict, "TURKEY");
  const byId = Object.fromEntries(receipt.findings.map((f) => [f.id, f.status]));
  assert.equal(byId.math, "fail");
  assert.equal(byId.dates, "fail");
  assert.equal(byId.evidence, "fail");
});

test("the same claim twice is a duplicate TURKEY", async () => {
  const ledger = tempLedger();
  const claim = load("clean-claim.json");
  const first = await examineClaim(claim, { ledger, smellChecker: mock(), now: NOW });
  assert.equal(first.verdict, "VERIFIED");
  const second = await examineClaim(claim, { ledger, smellChecker: mock(), now: NOW });
  assert.equal(second.verdict, "TURKEY");
  assert.ok(second.findings.some((f) => f.id === "duplicate" && f.status === "fail"));
});

test("a very late delivery lands in SUSPICIOUS, not VERIFIED", async () => {
  const ledger = tempLedger();
  const claim = { ...load("clean-claim.json"), claim_id: "job-2026-2000", promised_date: "2026-10-20", delivered_date: "2026-11-26" };
  const receipt = await examineClaim(claim, { ledger, smellChecker: mock(), now: NOW });
  assert.equal(receipt.verdict, "SUSPICIOUS");
});

test("math check passes when quantity x unit_price equals the amount", () => {
  const claim = { ...load("clean-claim.json"), quantity: 2, unit_price: 40, amount: 80 };
  const { findings } = runChecks(claim, [], NOW);
  assert.equal(findings.find((f) => f.id === "math").status, "pass");
});

test("editing a receipt breaks the chain and verify() says where", async () => {
  const ledger = tempLedger();
  await examineClaim(load("clean-claim.json"), { ledger, smellChecker: mock(), now: NOW });
  const lines = readFileSync(ledger.path, "utf8").trim().split("\n");
  const tampered = JSON.parse(lines[0]);
  tampered.amount = 8000; // quiet little edit, or so someone hoped
  writeFileSync(ledger.path, JSON.stringify(tampered) + "\n");
  const check = ledger.verify();
  assert.equal(check.ok, false);
  assert.equal(check.brokenAt, 1);
});

test("mock smell checker is deterministic", async () => {
  const checker = mock();
  const claim = load("turkey-claim.json");
  const a = await checker.smell(claim, []);
  const b = await checker.smell(claim, []);
  assert.deepEqual(a, b);
  assert.ok(a.smell >= 60, `turkey story should reek, smelled ${a.smell}`);
});

test("clean story smells clean", async () => {
  const smell = await mock().smell(load("clean-claim.json"), []);
  assert.ok(smell.smell < 25, `clean claim smelled ${smell.smell}`);
});
