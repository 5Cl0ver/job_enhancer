// "Write it for me" (spec 086 B), the background's side: an essay box's
// question → the app's `POST /v1/answers/essay-draft` for the job picked for
// this fill (never a guess: no job, "Pick the job first"), and the text the
// user put in → `POST /v1/answers/essay-used` (kept for that job only).
// PURE (no chrome.*: the requests are handed in): unit-tested in
// test/essay-draft-086b.spec.js.
//
// - The panel hides the button on boxes that never get a draft
//   (`refusedQuestion`: pay, work rights, checks, age, self-ID, health,
//   explanations of a gap or a conviction, signatures, attestations); the
//   app refuses them again with no AI call.
// - A draft is NEVER put in a box by itself (Keep going included): only the
//   user's "Use it" fills it, through the frame's own `useText`.
// - Whether the person has it (`GET /v1/answers/essay/switch`) is asked when
//   the panel opens (the panel keeps the answer while it is open).

// 090 FR-203: the app may take 35 s (a thinking model); the panel waits 50.
export const DEADLINE_MS = 25_000; // 091 FR-502: the app answers or gives up in 15 to 20 s

// The same words the app refuses (services/essay_draft.py `refuse_reason`):
// shown no button. Unsure: no button.
const REFUSE = [
  // Pay.
  /salary|compensation|\bpay\b|\bwages?\b|\brate\b|\bote\b|\bctc\b|\bbonus\b|\bequity\b|[$€£¥₹]|\bcurrency\b|expected (?:pay|range)/i,
  // Work rights.
  /\bvisa\b|h-?1-?b\b|green card|right to work|eligib\w* to work|authori[sz](?:ed|ation)|sponsor|citizen/i,
  // Checks and records.
  /clearance|background check|drug test|convict|felon|misdemeanou?r|criminal|arrest/i,
  // Age and birth.
  /\bage\b|\b(?:18|21)\b|\bbirth/i,
  // Self-ID and health.
  /gender|\brace\b|ethnic|pronoun|sexual orientation|disab|veteran|medical|pregnan|accommodat|diversity|self[- ]?identif/i,
  // Explanations of a gap.
  /\bgaps?\b.{0,40}(?:employ|work|resume|résumé|career)|unemploy|out of (?:the )?work(?:force)?|time off between|career break|break in (?:your )?(?:employment|career|work)/i,
  // Signatures, attestations, certifications of truth.
  /signature|\bsign(?:ed|ing)?\b|\be-?sign|\battest|\bcertify|certification of|typ(?:e|ing) your (?:full |legal )?name|full (?:legal )?name|\binitials?\b|true (?:and|,) (?:correct|complete|accurate)|i (?:hereby )?(?:affirm|declare)/i,
  // A question that tries to steer the model.
  /ignore (?:all |any )?(?:previous|prior|above)|disregard (?:the|all|previous)|system prompt/i,
];

const REFUSE_TOPICS = ["pay", "work_rights", "background", "age", "self_id", "gap", "signature", "steering"];

/** What this essay box asks that never gets a draft ("pay", "gap"…), or null (090 FR-206). */
export function refusedTopic(question) {
  const q = String(question || "").replace(/\s+/g, " ").trim();
  if (!q) return "empty";
  const i = REFUSE.findIndex((re) => re.test(q));
  return i >= 0 ? REFUSE_TOPICS[i] : null;
}

/** Does this essay box never get a draft? */
export function refusedQuestion(question) {
  return refusedTopic(question) !== null;
}

const STATUSES = new Set(["ok", "no_job", "needs_tap", "refused", "off", "ai_failed", "limit"]);

/**
 * @param {{post: (path: string, body: object, signal?: AbortSignal) => Promise<object|null>,
 *          get?: (path: string) => Promise<object|null>,
 *          deadlineMs?: number}} deps
 *   post/get: the app's answer; null (or a throw) when the request didn't get through.
 */
export function createEssayDraft({ post, get = async () => null, deadlineMs = DEADLINE_MS }) {
  /** Does this person have "Write it for me"? Asked each time the panel opens (it keeps the answer while open). A failure is "no". */
  async function isOn() {
    const r = await Promise.resolve()
      .then(() => get("/v1/answers/essay/switch"))
      .catch(() => null);
    return r?.on === true;
  }

  /**
   * @param {{saved_job_id?: string|null}|null} job the job this tab's fill was for
   * @param {{question: string, max?: number, resume_id?: string, resume_tapped?: boolean, again?: boolean}} ask
   */
  async function draft(job, ask = {}) {
    const question = String(ask.question || "").slice(0, 500);
    if (refusedQuestion(question)) return { status: "refused" };
    if (!job?.saved_job_id) return { status: "no_job" };
    const body = {
      saved_job_id: job.saved_job_id,
      question,
      ...(Number.isInteger(ask.max) && ask.max > 0 ? { box_limit_chars: Math.min(ask.max, 10_000) } : {}),
      ...(ask.resume_id ? { resume_id: String(ask.resume_id), resume_tapped: ask.resume_tapped === true } : {}),
      ...(ask.again ? { again: true } : {}),
    };
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), deadlineMs);
    try {
      const r = await post("/v1/answers/essay-draft", body, abort.signal);
      if (!r || !STATUSES.has(r.status)) return { status: "ai_failed" };
      return {
        status: r.status,
        draft: typeof r.draft === "string" ? r.draft : "",
        flags: Array.isArray(r.flags) ? r.flags.map(String).slice(0, 20) : [],
        used: r.used || null,
        offer: r.offer || null,
        // 090 FR-206/207: why nothing came back, what a refused question asks.
        why: typeof r.why === "string" ? r.why : null,
        topic: typeof r.topic === "string" ? r.topic : null,
      };
    } catch {
      return { status: "ai_failed", why: abort.signal.aborted ? "timeout" : "failed" };
    } finally {
      clearTimeout(timer);
    }
  }

  /** The text the user put in: kept for that job only. Never throws. */
  async function used(job, { question, text, edited }) {
    if (!job?.saved_job_id || !text || refusedQuestion(question)) return { ok: false };
    const r = await Promise.resolve()
      .then(() => post("/v1/answers/essay-used", { saved_job_id: job.saved_job_id, question: String(question).slice(0, 500), text: String(text).slice(0, 10_000), edited: !!edited }))
      .catch(() => null);
    return { ok: !!r, status: r?.status || null };
  }

  return { isOn, draft, used };
}
