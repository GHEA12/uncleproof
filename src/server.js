// UncleProof HTTP service: the demo face of the examiner.
// Zero-dependency (node:http). The smell test walks an honest chain and
// every receipt names the leg that actually answered:
//   1. the primary checker from the environment — on the Sprite that is
//      Ollama Cloud through the Sprites Ollama connector gateway
//      (UNCLEPROOF_LLM=ollama, UNCLEPROOF_OLLAMA_URL=<gateway>,
//      UNCLEPROOF_MODEL=<cloud model>);
//   2. a local Ollama running on the same machine, when
//      UNCLEPROOF_LOCAL_OLLAMA_URL is set (model UNCLEPROOF_LOCAL_MODEL);
//   3. the mock checker, labeled "mock" — never passed off as a model.
// Every verdict lands in a persistent hash-chained ledger.
//
//   GET  /         what this is and how to use it
//   GET  /demo     examine the two example claims, rendered as text
//   POST /examine  JSON claim in, verdict receipt out (JSON)
//   GET  /ledger   chain verification of the service ledger
//
// Environment: same as src/cli.js, plus PORT (default 8080),
// UNCLEPROOF_LEDGER (default data/service-ledger.jsonl),
// UNCLEPROOF_LOCAL_OLLAMA_URL / UNCLEPROOF_LOCAL_MODEL, and
// UNCLEPROOF_OLLAMA_AUTOSTART=1 to spawn `ollama serve` at boot when the
// local API is not answering (used on the Sprite).

import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Ledger } from "./ledger.js";
import { MockSmellChecker, OllamaSmellChecker, createSmellChecker } from "./llm.js";
import { examineClaim, renderReceipt } from "./uncle.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.PORT || 8080);
const ledger = new Ledger(process.env.UNCLEPROOF_LEDGER || join(ROOT, "data", "service-ledger.jsonl"));

// A fallback that tries the local Ollama first, then the mock. Whichever
// leg answers, its own source string is what lands on the receipt.
function localThenMock() {
  const mock = new MockSmellChecker();
  const localUrl = process.env.UNCLEPROOF_LOCAL_OLLAMA_URL;
  if (!localUrl) return mock;
  const local = new OllamaSmellChecker({ baseUrl: localUrl, model: process.env.UNCLEPROOF_LOCAL_MODEL || "qwen2.5:3b" });
  return {
    async smell(claim, findings) {
      try {
        return await local.smell(claim, findings);
      } catch {
        return mock.smell(claim, findings);
      }
    },
  };
}
const checkers = () => ({ smellChecker: createSmellChecker(), fallbackChecker: localThenMock() });
const loadExample = (name) => JSON.parse(readFileSync(join(ROOT, "examples", name), "utf8"));

// On the Sprite, keep the local Ollama alive across restarts: if its API
// is not answering at boot, start `ollama serve` detached.
async function ensureLocalOllama() {
  const localUrl = process.env.UNCLEPROOF_LOCAL_OLLAMA_URL;
  if (!localUrl || process.env.UNCLEPROOF_OLLAMA_AUTOSTART !== "1") return;
  try {
    const res = await fetch(`${localUrl}/api/version`, { signal: AbortSignal.timeout(2000) });
    if (res.ok) return;
  } catch { /* not up yet — start it below */ }
  const child = spawn("ollama", ["serve"], { detached: true, stdio: "ignore" });
  child.unref();
}

const HOME = `UncleProof — the weird-uncle claim examiner
================================================

Every family has one: the uncle who reads the receipt twice and asks
where the other half of the turkey went. UncleProof is that uncle, as an
agent. It cross-examines a claim (a delivery note, an invoice, a story
about who paid for what) with deterministic checks — arithmetic, dates,
evidence, identity, duplicates — plus an LLM smell test, then writes the
verdict (VERIFIED / SUSPICIOUS / TURKEY) into a hash-chained receipt
ledger nobody can quietly edit afterwards.

Running on a Fly.io Sprite. The smell test tries, in order: Ollama
Cloud through the Sprites Ollama connector, a local Ollama on the
Sprite itself, and a clearly labeled mock. The receipt names the leg
that actually answered; nothing pretends.

Try it:
  GET  /demo     the clean claim and the turkey, examined live
  POST /examine  send a claim JSON, get a verdict receipt
  GET  /ledger   verify the receipt chain

A claim looks like the examples in the repo:
  https://github.com/GHEA12/uncleproof
`;

function send(res, status, body, type = "text/plain; charset=utf-8") {
  res.writeHead(status, { "content-type": type });
  res.end(body);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    if (req.method === "GET" && url.pathname === "/") return send(res, 200, HOME);
    if (req.method === "GET" && url.pathname === "/demo") {
      const scratch = new Ledger(join(mkdtempSync(join(tmpdir(), "uncle-demo-")), "ledger.jsonl"));
      const parts = [];
      parts.push("== A clean claim arrives at the table ==\n");
      parts.push(renderReceipt(await examineClaim(loadExample("clean-claim.json"), { ledger: scratch, ...checkers() })));
      parts.push("\n== A turkey tries its luck ==\n");
      parts.push(renderReceipt(await examineClaim(loadExample("turkey-claim.json"), { ledger: scratch, ...checkers() })));
      const check = scratch.verify();
      parts.push(`\nScratch ledger: ${check.count} receipts, chain ${check.ok ? "intact" : "BROKEN"}`);
      return send(res, 200, parts.join("\n"));
    }
    if (req.method === "POST" && url.pathname === "/examine") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      let claim;
      try {
        claim = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        return send(res, 400, JSON.stringify({ error: "request body must be a claim JSON" }), "application/json");
      }
      const receipt = await examineClaim(claim, { ledger, ...checkers() });
      return send(res, 200, JSON.stringify({ receipt, rendered: renderReceipt(receipt) }, null, 2), "application/json");
    }
    if (req.method === "GET" && url.pathname === "/ledger") {
      const check = ledger.verify();
      return send(res, 200, JSON.stringify(check, null, 2), "application/json");
    }
    return send(res, 404, "not found\n");
  } catch (err) {
    return send(res, 500, JSON.stringify({ error: err.message }), "application/json");
  }
});

ensureLocalOllama().finally(() => server.listen(PORT, () => console.log(`UncleProof listening on :${PORT}`)));
