// The LLM "smell test" leg. Deterministic checks catch arithmetic and
// time travel; this leg reads the claimant's story the way an uncle reads
// a nephew's business pitch: for smell.
//
// One interface, two implementations:
// - MockSmellChecker — deterministic heuristics. Used by the test suite,
//   the demo, and anywhere without a model. No network, no surprises.
// - OllamaSmellChecker — a real model via Ollama. Locally that is a plain
//   Ollama server (UNCLEPROOF_OLLAMA_URL, default http://localhost:11434).
//   On a Fly.io Sprite the same code points at the Sprites **Ollama
//   connector** gateway instead (see DEPLOY.md): Fly holds the Ollama API
//   key outside the Sprite and adds it to the request.
//
// Both return { smell: 0..100, line: string, source: string } where smell
// is suspicion: 0 is a claim that smells like fresh pie, 100 is a turkey.

const SMELL_LINES = {
  clean: [
    "Smells like pie, not baloney.",
    "The story and the paperwork tell the same tale.",
  ],
  whiff: [
    "There's a whiff of something, but it might just be the stuffing.",
    "Mostly clean. The uncle keeps one eyebrow up, out of habit.",
  ],
  ripe: [
    "That story has been sitting out on the counter a while.",
    "The harder someone sells the story, the less the story sells itself.",
  ],
  turkey: [
    "This one gobbles. Loudly.",
    "The story contradicts itself before dessert is even served.",
  ],
};

function bandLine(smell, seed) {
  const band = smell < 25 ? "clean" : smell < 50 ? "whiff" : smell < 75 ? "ripe" : "turkey";
  const lines = SMELL_LINES[band];
  return lines[Math.abs(seed) % lines.length];
}

export class MockSmellChecker {
  async smell(claim) {
    const text = `${claim.item || ""} ${claim.notes || ""}`;
    let smell = 10;
    if (!claim.notes) smell += 15; // won't even tell the story
    if (/trust me/i.test(text)) smell += 25;
    if (/guaranteed|100\s?%|risk[- ]free/i.test(text)) smell += 20;
    if ((text.match(/!/g) || []).length >= 3) smell += 15;
    if ((text.match(/\b[A-Z]{4,}\b/g) || []).length >= 3) smell += 15;
    if (/\b\d{2,}\b/.test(claim.notes || "")) smell -= 10; // specifics are a good sign
    smell = Math.max(0, Math.min(100, smell));
    const seed = (claim.claim_id || "").split("").reduce((a, c) => a + c.charCodeAt(0), 0);
    return { smell, line: bandLine(smell, seed), source: "mock" };
  }
}

export class OllamaSmellChecker {
  constructor({ baseUrl = process.env.UNCLEPROOF_OLLAMA_URL || "http://localhost:11434", model = process.env.UNCLEPROOF_MODEL || "llama3.2:1b", timeoutMs = 180_000 } = {}) {
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.model = model;
    this.timeoutMs = timeoutMs;
  }

  async smell(claim, findings = []) {
    const prompt = [
      "You are the skeptical uncle at Thanksgiving dinner. A claim has been handed to you.",
      "Deterministic checks already found:",
      ...findings.map((f) => `- ${f.id}: ${f.status} — ${f.detail}`),
      "",
      "The claim:",
      JSON.stringify(claim, null, 2),
      "",
      'Reply with ONLY a JSON object: {"smell": <0-100 suspicion score>, "line": "<one short in-persona sentence>"}.',
      "0 means the story smells completely clean, 100 means it reeks.",
    ].join("\n");

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await fetch(`${this.baseUrl}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          model: this.model,
          stream: false,
          messages: [{ role: "user", content: prompt }],
        }),
      });
      if (!res.ok) throw new Error(`Ollama replied ${res.status}`);
      const data = await res.json();
      const text = data?.message?.content || "";
      const match = text.match(/\{[\s\S]*\}/);
      if (!match) throw new Error("Model did not return JSON");
      const parsed = JSON.parse(match[0]);
      const smell = Math.max(0, Math.min(100, Number(parsed.smell) || 0));
      const line = typeof parsed.line === "string" && parsed.line ? parsed.line : bandLine(smell, smell);
      return { smell, line, source: `ollama:${this.model}` };
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Pick the smell checker from the environment. Default: mock. */
export function createSmellChecker(env = process.env) {
  if (env.UNCLEPROOF_LLM === "ollama") return new OllamaSmellChecker();
  return new MockSmellChecker();
}
