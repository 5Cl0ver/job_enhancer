// "Use AI" on any question (spec 087 US8) and the résumé entry help (US9),
// the background's side: a question row → the app's `POST
// /v1/answers/ai-answer`, and the left boxes of an "enter your résumé" page →
// `POST /v1/answers/history-help`, both for the job this tab's fill was for
// (never a guess: no job, "Pick the job first").
// PURE (no chrome.*: the requests are handed in): unit-tested in
// test/ai-answer-087.spec.js.
//
// - The panel hides "Use AI" on boxes that never get one (`refusedForAi`: all
//   of the essay drafts' refused words, contact details, a personal choice
//   list); this sends none of them either, and the app refuses them again.
// - Nothing is put in a box from here: only the user's "Use it" / "Use" in the
//   panel fills, through the frame's own `useText` (Keep going never does).
// - The outline sent for the résumé help holds each box's handle, label, kind,
//   section, block and limit, and a dropdown's or radio's own choices (the app
//   keeps them to check its values; they never go to the AI). Never what a
//   box holds, never a type-ahead's matches.
import { hasSsnShape, idNumberWords, strongIdWords } from "../autofill/classify/ssn.js";
import { aiNeverTopic } from "./aiNever.js";
import { refusedTopic as essayTopic } from "./essayDraft.js";

// 090 FR-203: the app may take 25 s (a thinking model); the panel waits 50.
export const DEADLINE_MS = 25_000; // 091 FR-502: the app answers or gives up in 15 to 20 s

// Contact details: the profile's, never the AI's to write.
const CONTACT = /e-?mail|phone|mobile|\bcell\b|\baddress\b|\bzip\b|postal|post code|\bcity\b|\bstreet\b|linked\s?in|github|website|portfolio|\burl\b|\bname\b|\bpassport\b|\blicen[cs]e (?:number|no)/i;
// Secrets: never.
const SECRET = /pass\s?word|passwd|\bpin\b|social security|\bssn\b|\bsin\b|tax id|national id|government id|bank|routing|account number|iban|swift|date of birth|\bdob\b/i;
// A choice list that says who you are.
const PERSONAL_CHOICES = /\b(?:male|female|non-?binary|transgender|hispanic|latino|white|black|asian|pacific islander|native american|veteran|disabilit|heterosexual|gay|lesbian|bisexual)\b|[$€£¥₹]/i;

// What a box shows that may hold the person's own values: a file name (a
// dropdown's button text naming the uploaded résumé), an email, a link. Never
// sent to the AI (hard rule; 087 research). The app checks again.
const VALUE_BEARING = /[\w.-]+\.(?:pdf|docx?|rtf|odt|txt|pages|png|jpe?g)\b|[\w.+-]+@[\w-]+\.[\w.-]+|https?:\/\/|www\.|\b[\w-]+\.(?:com|org|net|io|dev|co|edu|gov)\b/i;

// "Rate your Excel skills" is a verb, never pay (a pay rate says "rate" as a noun).
const RATE_VERB = /\brate (?=your(?:self)?\b)/gi;

const CHOICE_TOPICS = new Set(["pay", "self_id", "work_rights", "health", "age", "secret"]);

/**
 * What this box asks that never gets "Use AI" (090 FR-205/206: the app's
 * `ai_never` phrases, then the essay words, contact details, secrets and a
 * box that may hold the person's own values), or null. Unsure: refused.
 */
export function refusedTopic(question, options = []) {
  const q = String(question || "").replace(/\s+/g, " ").trim().replace(RATE_VERB, "assess ");
  const topic = aiNeverTopic(q) || essayTopic(q);
  if (topic) return topic;
  if (CONTACT.test(q)) return "contact";
  if (SECRET.test(q)) return "secret";
  // An SSN, a tax number or an ID number by name, or one typed in the words (spec 092).
  if (strongIdWords(q) || idNumberWords(q) || hasSsnShape(q)) return "secret";
  if (VALUE_BEARING.test(q)) return "private";
  for (const o of options || []) {
    const t = String(o || "").replace(/\s+/g, " ").trim();
    if (!t) continue;
    const hit = aiNeverTopic(t);
    if (hit && CHOICE_TOPICS.has(hit)) return hit;
    if (PERSONAL_CHOICES.test(t)) return /[$€£¥₹]/.test(t) ? "pay" : "self_id";
    if (SECRET.test(t) || hasSsnShape(t)) return "secret";
    if (VALUE_BEARING.test(t)) return "private";
    if (essayTopic(t)) return "private";
  }
  return null;
}

/** Does this box never get "Use AI"? Unsure: yes. */
export function refusedForAi(question, options = []) {
  return refusedTopic(question, options) !== null;
}

const ANSWER_STATUSES = new Set(["ok", "no_job", "needs_tap", "refused", "off", "ai_failed", "limit"]);
const HELP_STATUSES = new Set([...ANSWER_STATUSES, "no_history"]);
const LIST_KINDS = new Set(["select", "radio"]);
const NEVER_KINDS = new Set(["file", "password", "checkbox", "unknown", "unknown_choice", "section"]);

/** One box of the résumé help's outline: never a value. Null: not sent. */
export function outlineBox(need) {
  if (!need?.id || NEVER_KINDS.has(need.kind)) return null;
  const label = String(need.label || "").replace(/\s+/g, " ").trim().slice(0, 300);
  // (Contact words aside: "Company name" and "School name" are what this help places.)
  if (!label || essayTopic(label) || SECRET.test(label) || VALUE_BEARING.test(label)) return null;
  return {
    handle: String(need.id).slice(0, 80),
    label,
    kind: String(need.kind || "text").slice(0, 30),
    ...(need.section === "job" || need.section === "education" ? { section: need.section } : {}),
    ...(Number.isInteger(need.block) && need.block >= 0 ? { block: Math.min(need.block, 50) } : {}),
    ...(LIST_KINDS.has(need.kind) && Array.isArray(need.options) ? { options: need.options.map((o) => String(o).slice(0, 200)).slice(0, 200) } : {}),
    ...(Number.isInteger(need.max) && need.max > 0 ? { max: need.max } : {}),
  };
}

/**
 * @param {{post: (path: string, body: object, signal?: AbortSignal) => Promise<object|null>, deadlineMs?: number}} deps
 *   post: the app's answer; null (or a throw) when the request didn't get through.
 */
export function createAiAnswer({ post, deadlineMs = DEADLINE_MS }) {
  async function call(path, body, statuses) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), deadlineMs);
    try {
      const r = await post(path, body, abort.signal);
      return r && statuses.has(r.status) ? r : { status: "ai_failed", why: "failed" };
    } catch {
      return { status: "ai_failed", why: abort.signal.aborted ? "timeout" : "failed" };
    } finally {
      clearTimeout(timer);
    }
  }

  const tap = (ask) => (ask.resume_id ? { resume_id: String(ask.resume_id), resume_tapped: ask.resume_tapped === true } : {});

  /**
   * @param {{saved_job_id?: string|null}|null} job the job this tab's fill was for
   * @param {{question: string, options?: string[], max?: number, resume_id?: string, resume_tapped?: boolean, again?: boolean}} ask
   */
  async function answer(job, ask = {}) {
    const question = String(ask.question || "").slice(0, 500);
    const options = (Array.isArray(ask.options) ? ask.options : []).map((o) => String(o).slice(0, 200)).slice(0, 200);
    const topic = refusedTopic(question, options);
    if (topic) return { status: "refused", topic };
    if (!job?.saved_job_id) return { status: "no_job" };
    const r = await call(
      "/v1/answers/ai-answer",
      {
        saved_job_id: job.saved_job_id,
        question,
        ...(options.length ? { options } : {}),
        ...(Number.isInteger(ask.max) && ask.max > 0 ? { box_limit_chars: Math.min(ask.max, 100_000) } : {}),
        ...tap(ask),
        ...(ask.again ? { again: true } : {}),
      },
      ANSWER_STATUSES,
    );
    // A pick is one of the box's own choices, said exactly as the page says it.
    const pick = typeof r.pick === "string" ? options.find((o) => o === r.pick) || null : null;
    if (r.status === "ok" && options.length && !pick) return { status: "ai_failed", why: "no_pick" };
    return {
      status: r.status,
      pick,
      text: typeof r.text === "string" ? r.text : "",
      flags: Array.isArray(r.flags) ? r.flags.map(String).slice(0, 20) : [],
      used: r.used || null,
      offer: r.offer || null,
      // 090 FR-206/207: why nothing came back, what a refused question asks.
      why: typeof r.why === "string" ? r.why : null,
      topic: typeof r.topic === "string" ? r.topic : null,
    };
  }

  /**
   * @param {{saved_job_id?: string|null}|null} job
   * @param {{needs: object[], resume_id?: string, resume_tapped?: boolean}} ask
   */
  async function placeHistory(job, ask = {}) {
    if (!job?.saved_job_id) return { status: "no_job", proposals: [] };
    const boxes = (ask.needs || []).map(outlineBox).filter(Boolean).slice(0, 80);
    if (!boxes.length) return { status: "ok", proposals: [] };
    const r = await call("/v1/answers/history-help", { saved_job_id: job.saved_job_id, boxes, ...tap(ask) }, HELP_STATUSES);
    const known = new Set(boxes.map((b) => b.handle));
    const proposals = (Array.isArray(r.proposals) ? r.proposals : [])
      .filter((p) => p && known.has(p.handle) && typeof p.value === "string" && p.value)
      .map((p) => ({ handle: p.handle, value: p.value.slice(0, 10_000), entry: String(p.entry || "").slice(0, 300) }));
    return { status: r.status, proposals, used: r.used || null, offer: r.offer || null };
  }

  return { answer, placeHistory };
}
