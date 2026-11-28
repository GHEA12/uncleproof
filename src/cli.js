#!/usr/bin/env node
// UncleProof CLI: examine | demo | verify
//
//   node src/cli.js examine examples/clean-claim.json
//   node src/cli.js demo
//   node src/cli.js verify
//
// Environment:
//   UNCLEPROOF_LLM=ollama        use a real model for the smell test
//   UNCLEPROOF_OLLAMA_URL        Ollama base URL (default http://localhost:11434)
//   UNCLEPROOF_MODEL             model name (default llama3.2:1b)
//   UNCLEPROOF_LEDGER            ledger path (default data/ledger.jsonl)

import { readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Ledger } from "./ledger.js";
import { MockSmellChecker, createSmellChecker } from "./llm.js";
import { examineClaim, renderReceipt } from "./uncle.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const [cmd, ...args] = process.argv.slice(2);

function ledgerFromEnv(path = process.env.UNCLEPROOF_LEDGER) {
  return new Ledger(path || join(ROOT, "data", "ledger.jsonl"));
}

function checkers() {
  return { smellChecker: createSmellChecker(), fallbackChecker: new MockSmellChecker() };
}

async function main() {
  if (cmd === "examine") {
    const file = args[0];
    if (!file) throw new Error("usage: node src/cli.js examine <claim.json>");
    const claim = JSON.parse(readFileSync(file, "utf8"));
    const receipt = await examineClaim(claim, { ledger: ledgerFromEnv(), ...checkers() });
    console.log(renderReceipt(receipt));
    return;
  }

  if (cmd === "demo") {
    // A fresh demo ledger every run, so the demo never trips over its own
    // duplicates from last time.
    const demoPath = join(ROOT, "data", "demo-ledger.jsonl");
    rmSync(demoPath, { force: true });
    const ledger = new Ledger(demoPath);
    const load = (name) => JSON.parse(readFileSync(join(ROOT, "examples", name), "utf8"));

    console.log("== A clean claim arrives at the table ==\n");
    const clean = load("clean-claim.json");
    console.log(renderReceipt(await examineClaim(clean, { ledger, ...checkers() })));

    console.log("\n== A turkey tries its luck ==\n");
    console.log(renderReceipt(await examineClaim(load("turkey-claim.json"), { ledger, ...checkers() })));

    console.log("\n== The clean claim tries to get paid twice ==\n");
    console.log(renderReceipt(await examineClaim(clean, { ledger, ...checkers() })));

    const check = ledger.verify();
    console.log(`\nLedger: ${check.count} receipts, chain ${check.ok ? "intact ✅" : "BROKEN ❌"}`);
    return;
  }

  if (cmd === "verify") {
    const ledger = ledgerFromEnv(args[0]);
    const check = ledger.verify();
    console.log(check.ok ? `Chain intact across ${check.count} receipt(s).` : `CHAIN BROKEN at receipt #${check.brokenAt} (${check.count} receipts).`);
    process.exitCode = check.ok ? 0 : 1;
    return;
  }

  console.log("usage: node src/cli.js <examine <claim.json> | demo | verify [ledger]>");
}

main().catch((err) => {
  console.error(`UncleProof error: ${err.message}`);
  process.exitCode = 1;
});
