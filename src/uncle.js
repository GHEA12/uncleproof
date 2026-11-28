// UncleProof's examiner: deterministic checks + the LLM smell test,
// blended into one verdict and written into the hash-chained ledger as a
// receipt nobody can quietly edit afterwards.

import { runChecks } from "./checks.js";

export const VERDICTS = ["VERIFIED", "SUSPICIOUS", "TURKEY"];

const UNCLE_LINES = {
  VERIFIED: [
    "Checked it twice so nobody has to argue about it at the table. This one holds up.",
    "Numbers add up, dates behave, evidence is pinned. The uncle approves, and he never approves.",
    "Clean as the good plates. Serve it.",
  ],
  SUSPICIOUS: [
    "The gravy is fine, but somebody's story about the leftovers keeps changing.",
    "Not a turkey, not a triumph. This one gets watched while it cools.",
    "Half the story checks out. The other half is still telling it.",
  ],
  TURKEY: [
    "This claim is a turkey. And not the kind you carve.",
    "Gobble gobble. The paperwork says one thing, the story says another, and neither brought evidence.",
    "Even the dog wouldn't bury this one in the yard.",
  ],
};

function pickLine(verdict, seedText) {
  const lines = UNCLE_LINES[verdict];
  let seed = 0;
  for (const ch of seedText) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  return lines[seed % lines.length];
}

/**
 * Examine one claim. Falls back to the mock smell checker if the real
 * LLM leg is unreachable, and says so on the receipt — an uncle does not
 * pretend he read something he didn't.
 */
export async function examineClaim(claim, { ledger, smellChecker, fallbackChecker, now = new Date() } = {}) {
  const prior = ledger ? ledger.entries() : [];
  const checks = runChecks(claim, prior, now);

  let smell;
  try {
    smell = await smellChecker.smell(claim, checks.findings);
  } catch (err) {
    if (!fallbackChecker) throw err;
    smell = await fallbackChecker.smell(claim, checks.findings);
    smell = { ...smell, source: `${smell.source} (LLM leg unreachable: ${err.message})` };
  }

  const score = Math.max(0, Math.min(100, Math.round(checks.score - smell.smell * 0.3)));
  let verdict = score >= 80 ? "VERIFIED" : score >= 50 ? "SUSPICIOUS" : "TURKEY";
  if (checks.hardFail) verdict = "TURKEY";

  const entry = {
    claim_id: claim.claim_id,
    claimant: claim.claimant?.name || null,
    item: claim.item || null,
    amount: claim.amount ?? null,
    currency: claim.currency || null,
    verdict,
    score,
    deterministic_score: checks.score,
    smell: smell.smell,
    llm_source: smell.source,
    fingerprint: checks.fingerprint,
    findings: checks.findings.map(({ id, status, detail }) => ({ id, status, detail })),
    uncle_line: pickLine(verdict, String(claim.claim_id || "")),
    smell_line: smell.line,
  };

  return ledger ? ledger.append(entry) : { ...entry, hash: null, receipt_id: "unrecorded" };
}

export function renderReceipt(receipt) {
  const lines = [
    `🦃 UncleProof verdict: ${receipt.verdict} (score ${receipt.score}/100)`,
    `   claim:    ${receipt.claim_id} — ${receipt.item}`,
    `   claimant: ${receipt.claimant} · ${receipt.amount} ${receipt.currency}`,
    `   checks:   deterministic ${receipt.deterministic_score}/100 · smell ${receipt.smell}/100 via ${receipt.llm_source}`,
  ];
  for (const f of receipt.findings) {
    if (f.status !== "pass") lines.push(`   - ${f.id}: ${f.status} — ${f.detail}`);
  }
  lines.push(`   uncle:    "${receipt.uncle_line}"`);
  lines.push(`   receipt:  ${receipt.receipt_id} · hash ${receipt.hash}`);
  return lines.join("\n");
}
