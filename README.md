# 🦃 UncleProof

**The weird-uncle agent for Fly.io Hacksgiving 2026.**

Every family has one: the uncle who reads the receipt before he reads the
menu, who asks your date what they do for a living, and who has checked
the same story three times before dessert. UncleProof is that uncle, as
an agent.

Hand UncleProof a **claim** — a freelancer's delivery note, a marketplace
listing, an expense claim, another agent's self-report — and it
cross-examines it the way the weird uncle cross-examines a nephew's new
business partner:

1. **Deterministic checks** (no model involved): does the arithmetic hold
   up, are the dates real and not from the future, did it arrive on time,
   is evidence attached and pinned, is the claimant named, and has this
   exact story already been served at this table (duplicate detection
   against the ledger)?
2. **An LLM smell test** via Ollama: a model reads the claimant's story
   alongside the check results and scores how much it reeks.
3. **A verdict receipt** — `VERIFIED`, `SUSPICIOUS`, or `TURKEY` — with a
   score, every finding spelled out, one in-persona line from the uncle,
   and a place in an append-only, hash-chained ledger that nobody can
   quietly edit afterwards.

## Quick start

Zero runtime dependencies. Node ≥ 20.

```bash
npm test                                   # 8 tests, all mock mode
npm run demo                               # clean claim, a turkey, and a double-dip
node src/cli.js examine examples/clean-claim.json
node src/cli.js verify                     # check the ledger chain
```

## Use a real model (Ollama)

```bash
ollama serve &                  # or point at any Ollama server
ollama pull llama3.2:1b
UNCLEPROOF_LLM=ollama UNCLEPROOF_MODEL=llama3.2:1b \
  node src/cli.js examine examples/turkey-claim.json
```

If the model is unreachable, UncleProof falls back to the deterministic
mock smell test and **says so on the receipt** — an uncle does not
pretend he read something he didn't.

On a Fly.io Sprite, the same code runs against the **Ollama connector**:
Fly holds the Ollama API key outside the Sprite and adds it at the
gateway, so the agent never touches a credential. See
[DEPLOY.md](DEPLOY.md).

## The claim format

```json
{
  "claim_id": "job-2026-1042",
  "type": "delivery",
  "claimant": { "name": "Dana P.", "handle": "@danawrites" },
  "item": "Indonesian translation of a launch announcement",
  "quantity": 1,
  "unit_price": 80,
  "amount": 80,
  "currency": "USD",
  "promised_date": "2026-11-26",
  "delivered_date": "2026-11-26",
  "evidence": [{ "kind": "file", "ref": "deliverable-id.md", "sha256": "…" }],
  "notes": "Free-text story the claimant tells about the claim."
}
```

## Layout

- `src/checks.js` — the deterministic cross-examination
- `src/llm.js` — the smell-test interface (mock + Ollama implementations)
- `src/uncle.js` — the examiner: blends checks + smell into a verdict
- `src/ledger.js` — the append-only, hash-chained receipt ledger
- `src/cli.js` — `examine` / `demo` / `verify`
- `test/uncleproof.test.js` — the mock-mode test suite
- `examples/` — one clean claim, one turkey

## Hacksgiving checklist

- Runs on a Fly.io Sprite — deployment plan in [DEPLOY.md](DEPLOY.md)
- Uses a Sprites connector — **Ollama**
- Rules as verified from the official page — [RULES.md](RULES.md)
