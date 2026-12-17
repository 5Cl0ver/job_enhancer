// "What the AI saw" (071 C): the one sealed AI pass of a fill, as it went
// out — the page's questions and their choices, the résumé chosen for this
// job, the job posting, the few profile answers each question needed (085 A:
// the message's "KNOWN" lines), and the exact message sent. The background keeps it
// per tab in chrome.storage.session (`je_ai_seen:<tabId>`); the panel only
// reads it. PURE (no React, no chrome.*): unit-tested in
// test/cards-learn-071.spec.js.

export const aiSeenKey = (tabId: number) => `je_ai_seen:${tabId}`;

export interface AiSeenQuestion {
  text: string;
  options: string[];
}

export interface AiSeenData {
  /** When it went out (ms). */
  at: number | null;
  questions: AiSeenQuestion[];
  /** The résumé chosen for this job, or null: none was sent. */
  resume: { id: string | null; filename: string } | null;
  /** Where the posting came from: the saved job, the page itself, or none sent. */
  posting: { source: "saved_job" | "page" | "none"; title: string };
  /** The exact message sent (after personal details were taken out). */
  prompt: string;
  tokens: number | null;
  /** The profile answers that went (085 A), read from the message itself: "Label: value". */
  facts: string[];
}

/** The message's "KNOWN Label: value" lines, each once, in order. */
export function factsIn(prompt: string): string[] {
  const out: string[] = [];
  for (const m of prompt.matchAll(/^\s*KNOWN (.+)$/gm)) {
    const line = m[1].trim().slice(0, 300);
    if (line && !out.includes(line)) out.push(line);
  }
  return out;
}

const str = (v: unknown, n = 2000) => (typeof v === "string" ? v.slice(0, n) : "");

/** What the background stored, checked: null when there's nothing to show. */
export function readSeen(raw: unknown): AiSeenData | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const prompt = str(r.prompt, 40_000);
  const questions: AiSeenQuestion[] = (Array.isArray(r.questions) ? r.questions : [])
    .map((q) => {
      const o = (q || {}) as Record<string, unknown>;
      const options = Array.isArray(o.options) ? o.options.map((x) => (typeof x === "string" ? x : str((x as Record<string, unknown>)?.label, 200))).filter(Boolean) : [];
      return { text: str(o.text, 400), options };
    })
    .filter((q) => q.text);
  if (!prompt && !questions.length) return null;
  const res = (r.resume || null) as Record<string, unknown> | null;
  const post = (r.posting || null) as Record<string, unknown> | null;
  const source = post?.source === "saved_job" || post?.source === "page" ? post.source : "none";
  return {
    at: typeof r.at === "number" ? r.at : null,
    questions,
    resume: res && (res.filename || res.id) ? { id: str(res.id, 80) || null, filename: str(res.filename, 200) || "Your résumé" } : null,
    posting: { source, title: source === "none" ? "" : str(post?.title, 300) },
    prompt,
    tokens: typeof r.tokens_est === "number" && Number.isFinite(r.tokens_est) ? Math.round(r.tokens_est) : null,
    facts: factsIn(prompt),
  };
}

/** Where the posting came from, in plain words. */
export function postingLine(p: AiSeenData["posting"]): string {
  if (p.source === "saved_job") return p.title ? `Your saved job “${p.title}”` : "Your saved job";
  if (p.source === "page") return p.title ? `This page's posting “${p.title}”` : "This page's posting";
  return "No job posting was sent";
}

/**
 * "What the AI saw" for one step of an application's review (086 C): the
 * reading kept with that page of the review log (background/reviewLog.js),
 * so a guess on page 1 still opens what was sent for page 1 at the end.
 */
export function seenForPage(page: { ai_seen?: unknown } | null | undefined): AiSeenData | null {
  return page ? readSeen(page.ai_seen) : null;
}
