// Deterministic cross-examination of a claim. Pure functions: the only
// outside knowledge a check uses is the list of prior receipts, which the
// caller passes in for duplicate detection.
//
// A claim is a JSON object:
// {
//   "claim_id": "job-2026-1042",
//   "type": "delivery" | "expense" | "listing" | "self-report",
//   "claimant": { "name": "Dana P.", "handle": "@danawrites" },
//   "item": "Indonesian translation of a launch announcement",
//   "quantity": 1, "unit_price": 80, "amount": 80, "currency": "USD",
//   "promised_date": "2026-11-26", "delivered_date": "2026-11-26",
//   "evidence": [{ "kind": "file", "ref": "deliverable.md", "sha256": "…" }],
//   "notes": "Free-text story the claimant tells about the claim."
// }

const REQUIRED = ["claim_id", "type", "claimant", "item", "amount", "currency"];
const DAY_MS = 86_400_000;

function isIsoDate(s) {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
}

/** Stable identity of a claim for duplicate detection. */
export function fingerprint(claim) {
  const c = claim.claimant || {};
  return [c.name || "", c.handle || "", claim.item || "", claim.amount ?? "", claim.delivered_date || ""]
    .join("|")
    .toLowerCase();
}

export function runChecks(claim, priorReceipts = [], now = new Date()) {
  const findings = [];
  const add = (id, status, detail, deduction, hard = false) =>
    findings.push({ id, status, detail, deduction, hard });

  // 1. Schema: the claim has to say the basics out loud.
  const missing = REQUIRED.filter((k) => claim[k] === undefined || claim[k] === null || claim[k] === "");
  if (missing.length) {
    add("schema", "fail", `Missing required fields: ${missing.join(", ")}`, 40, true);
  } else {
    add("schema", "pass", "All required fields present.", 0);
  }

  // 2. Math: quantity x unit_price must equal the amount claimed.
  if (typeof claim.quantity === "number" && typeof claim.unit_price === "number") {
    const expected = Math.round(claim.quantity * claim.unit_price * 100) / 100;
    const diff = Math.abs(expected - claim.amount);
    if (diff > 0.01) {
      add("math", "fail", `${claim.quantity} x ${claim.unit_price} = ${expected}, but the claim asks for ${claim.amount} ${claim.currency || ""}`.trim(), 45, true);
    } else {
      add("math", "pass", `${claim.quantity} x ${claim.unit_price} = ${expected}. The arithmetic holds up.`, 0);
    }
  } else {
    add("math", "warn", "No quantity x unit_price breakdown to check the amount against.", 5);
  }

  // 3. Amount sanity.
  if (typeof claim.amount === "number") {
    if (claim.amount <= 0) add("amount", "fail", "The amount is zero or negative. Nobody invoices for nothing.", 40, true);
    else if (claim.amount > 100_000) add("amount", "warn", `${claim.amount} is a lot of gravy for one claim.`, 10);
    else add("amount", "pass", "Amount is in a sane range.", 0);
  }

  // 4. Dates: no time travel, and lateness costs points.
  const today = Date.parse(now.toISOString().slice(0, 10));
  if (claim.delivered_date !== undefined && !isIsoDate(claim.delivered_date)) {
    add("dates", "fail", `delivered_date "${claim.delivered_date}" is not a real ISO date.`, 30, true);
  } else if (isIsoDate(claim.delivered_date)) {
    const delivered = Date.parse(claim.delivered_date);
    if (delivered > today) {
      add("dates", "fail", `Delivered on ${claim.delivered_date}, which is in the future. The uncle owns a calendar.`, 50, true);
    } else if (isIsoDate(claim.promised_date)) {
      const lateDays = Math.round((delivered - Date.parse(claim.promised_date)) / DAY_MS);
      if (lateDays > 30) add("dates", "warn", `Delivered ${lateDays} days after the promised date.`, 25);
      else if (lateDays > 7) add("dates", "warn", `Delivered ${lateDays} days late.`, 15);
      else add("dates", "pass", lateDays > 0 ? `Delivered ${lateDays} day(s) late; close enough for family.` : "Delivered on or before the promised date.", 0);
    } else {
      add("dates", "pass", "Delivery date is real and not from the future.", 0);
    }
  } else if (claim.type === "delivery") {
    add("dates", "warn", "A delivery claim with no delivered_date.", 10);
  }

  // 5. Evidence: show, don't tell.
  const evidence = Array.isArray(claim.evidence) ? claim.evidence : [];
  if (evidence.length === 0) {
    add("evidence", "fail", "No evidence attached at all. Just a story.", 30);
  } else if (evidence.some((e) => !e.sha256)) {
    add("evidence", "warn", `${evidence.length} evidence item(s), but at least one has no sha256 to pin it down.`, 5);
  } else {
    add("evidence", "pass", `${evidence.length} evidence item(s), each pinned with a sha256.`, 0);
  }

  // 6. Identity: who is telling this story?
  const claimant = claim.claimant || {};
  if (!claimant.name) add("identity", "fail", "The claimant has no name.", 20);
  else if (!claimant.handle) add("identity", "warn", `Claimant "${claimant.name}" gives no handle or account to check against.`, 5);
  else add("identity", "pass", `${claimant.name} (${claimant.handle}) is named and reachable.`, 0);

  // 7. Duplicates: the same story told twice at the same table.
  const fp = fingerprint(claim);
  const sameId = priorReceipts.find((r) => r.claim_id === claim.claim_id);
  const samePrint = priorReceipts.find((r) => r.fingerprint === fp);
  if (sameId) add("duplicate", "fail", `claim_id ${claim.claim_id} was already examined (receipt ${sameId.receipt_id}).`, 60, true);
  else if (samePrint) add("duplicate", "fail", `Same claimant, item, amount and date as receipt ${samePrint.receipt_id}. This story has been served before.`, 60, true);
  else add("duplicate", "pass", "Nothing like this claim in the ledger.", 0);

  const deductions = findings.reduce((sum, f) => sum + f.deduction, 0);
  return {
    findings,
    score: Math.max(0, 100 - deductions),
    hardFail: findings.some((f) => f.hard && f.status === "fail"),
    fingerprint: fp,
  };
}
