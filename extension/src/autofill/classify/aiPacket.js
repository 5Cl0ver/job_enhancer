// One sealed AI pass per page (071 C): which of a fill's open questions may
// go to the app's AI, the packet that carries them, and what is kept of the
// reply. PURE (no chrome.*, no DOM): unit-tested in
// test/fill-assist-071c.spec.js.
//
// The packet (POST /v1/answers/fill-assist, sent by the background only)
// holds the page's open questions and their choices under ids LOCAL to it
// (q1…, o1…: never a page id, a field name, the site or the address), which
// résumé and which saved job (the app reads their text itself, checking they
// are the user's), and the posting text read on the page only when no saved
// job is linked. It has no place for the profile or any kept answer: the app
// adds each question's few need-to-know profile answers itself (085 A).
//
// Never asked (`aiAskable`), whatever the rules left: a personal question
// (self-identification, legal standing, health, pay, IDs, agreements — by the
// session's own check, by the field guards, or by the words of the question
// or its choices: background/suggest.js `looksPersonal`, the app's own
// never-list), a box the profile owns (name, address, phone…: those are the
// user's to add, never an AI's), a lone tick, a file, a long text box (an
// essay), and a list with no real choices or too many to send.
//
// The reply is trusted for nothing (`readReply`, a closed world again — the
// app checks the same): an answer counts only for a question that was asked;
// a choice only as ids from that question's own list, read back as OUR
// labels (exactly one for a single choice); typed text only for a typed
// question, within its length. The labels then go through the page writer's
// strict same-label match.

import { applicantHost } from "../hosts.js";
import { looksPersonal, payLike, pronounLike } from "../../background/suggest.js";
import { isCompanySpecific, isPlaceholderOption } from "./answers.js";
import { isHealthQuestion, isLegalQuestion } from "./learnMeaning.js";
import { isMoneyBox } from "./precedence.js";
import { LEGAL_QUESTION, PRIVATE, fieldGuard, profileKeyFor } from "./profileKeys.js";
import { secretField } from "./secrets.js";

export const PACKET_MAX = 25;
export const OPTIONS_MAX = 40;
export const QUESTION_CHARS = 300;
export const OPTION_CHARS = 80;
export const POSTING_CHARS = 1500;
export const MAX_LEN = 500;
const DEFAULT_LEN = 120;

// The page's kind of box → the packet's kind. Anything else is never asked.
const KIND_OF = {
  select: "choice",
  radio: "choice",
  buttons: "choice",
  combobox: "choice",
  checkbox_list: "multi",
  text: "text",
  date: "date",
};
export const CHOICE_KINDS = new Set(["choice", "multi"]);
// Where an answer was read: the résumé, the posting, or (085 A) one of the
// need-to-know profile answers the app sent with that question.
const BASES = new Set(["resume", "posting", "profile"]);

const clean = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

/** The packet's kind for a box ("number" for a numbers-only text box), or null. */
export function packetKind(field) {
  const kind = KIND_OF[field?.kind];
  if (kind !== "text") return kind || null;
  const h = field.hints || {};
  return h.type === "number" || /^(numeric|decimal)$/i.test(h.inputmode || "") ? "number" : "text";
}

/** A box's real choices: placeholders ("Please select") and repeats out. */
export function realOptions(field) {
  const out = [];
  for (const o of field?.options || []) {
    const label = clean(o?.label ?? o);
    if (label && !isPlaceholderOption(label) && !out.includes(label)) out.push(label);
  }
  return out;
}

// The user's own accounts and links (074): a sign-in name ("Login",
// autocomplete=username) or a social / web address ("Twitter URL") is
// theirs to type, never a guess read off a résumé.
const ACCOUNT_AUTOCOMPLETE = /^(username|email|url|impp|nickname)$/i;
const ACCOUNT_WORDS = /\b(log ?in|user ?(name|id)|twitter|x\.com|facebook|instagram|tiktok|youtube|github|gitlab|linkedin|portfolio|website|web ?site|url)\b/i;
function accountBox(field, q) {
  const h = field.hints || {};
  if (ACCOUNT_AUTOCOMPLETE.test(String(h.autocomplete || "").trim())) return true;
  if (/^(url|email)$/i.test(String(h.type || ""))) return true;
  return ACCOUNT_WORDS.test(q);
}

/**
 * May this open question go to the AI at all? `personal`: the session's own
 * reading (session.js `personalQuestion`), checked first. When unsure: no.
 * @param {object} field a scanned field ({kind, question, options, hints})
 * @param {{personal?: boolean}} [opts]
 */
export function aiAskable(field, { personal = false } = {}) {
  if (!field || personal) return false;
  const kind = packetKind(field);
  const q = clean(field.question);
  if (!kind || !q || q.length > QUESTION_CHARS) return false;
  if (fieldGuard(field) || secretField(field) || profileKeyFor(field) || accountBox(field, q)) return false;
  if (isMoneyBox(field) || PRIVATE.test(q) || LEGAL_QUESTION.test(q) || isLegalQuestion(q, field.kind) || isHealthQuestion(q) || isCompanySpecific(q)) return false;
  const options = realOptions(field);
  if (looksPersonal(q, options)) return false;
  if (CHOICE_KINDS.has(kind)) return options.length > 0 && options.length <= OPTIONS_MAX && options.every((o) => o.length <= OPTION_CHARS);
  // A long text box is an essay: never an AI's.
  const max = Number(field.hints?.maxLength) || 0;
  return !max || max <= MAX_LEN;
}

/**
 * A row as the content script hands it to the background: the field's own
 * reference (kept there, never sent), the question, the packet kind, the
 * real choices, the length. Only for a field `aiAskable` let through.
 */
export function askRow(field) {
  const max = Number(field.hints?.maxLength) || 0;
  return {
    ref: String(field.id),
    question: clean(field.question).slice(0, QUESTION_CHARS),
    kind: packetKind(field),
    options: realOptions(field),
    max_len: Math.min(max || DEFAULT_LEN, MAX_LEN),
  };
}

/** The applicant system's name for the cache ("workday", "greenhouse"…), or "other". */
export function atsOf(url) {
  const name = applicantHost(url)?.name || "";
  return name.toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 20) || "other";
}

// A date as an answer: 2024-05-01, 05/01/2024, 05/2024, May 2024, May 1, 2024.
const MONTH = String.raw`(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?`;
const DATE = new RegExp(String.raw`^(\d{4}-\d{1,2}(-\d{1,2})?|\d{1,2}/\d{1,2}/\d{2,4}|\d{1,2}/\d{4}|${MONTH}\s+\d{1,2},?\s+\d{4}|${MONTH}\s+\d{4}|\d{1,2}\s+${MONTH}\s+\d{4})$`, "i");
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idOrNull = (v) => (ID.test(String(v ?? "")) ? String(v).toLowerCase() : null);

/**
 * The sealed packet, and the map that reads its reply back.
 * @param {Array<{ref: string, question: string, kind: string, options?: string[], max_len?: number}>} rows
 * @param {{ats?: string, resume_id?: string|null, saved_job_id?: string|null, posting_text?: string|null}} [about]
 * @returns {{packet: object, map: Record<string, {ref: string, kind: string, max_len: number, options: Record<string, string>}>}}
 */
export function buildPacket(rows, { ats = "other", resume_id = null, saved_job_id = null, posting_text = null } = {}) {
  const questions = [];
  const map = {};
  const refs = new Set();
  for (const row of rows || []) {
    if (questions.length >= PACKET_MAX) break;
    const text = clean(row?.question).slice(0, QUESTION_CHARS);
    const kind = row?.kind;
    const ref = String(row?.ref ?? "");
    if (!text || !ref || refs.has(ref) || !["choice", "multi", "text", "number", "date"].includes(kind)) continue;
    const labels = [...new Set((row.options || []).map(clean).filter(Boolean))];
    // The app's never-list, once more here: never sent is never sent.
    if (looksPersonal(text, labels)) continue;
    const choice = CHOICE_KINDS.has(kind);
    if (choice ? !labels.length || labels.length > OPTIONS_MAX || labels.some((l) => l.length > OPTION_CHARS) : labels.length) continue;
    refs.add(ref);
    const id = `q${questions.length + 1}`;
    const options = labels.map((label, i) => ({ id: `o${i + 1}`, label }));
    const max_len = Math.max(1, Math.min(Number(row.max_len) || DEFAULT_LEN, MAX_LEN));
    questions.push({ id, text, kind, options, max_len });
    map[id] = { ref, kind, max_len, options: Object.fromEntries(options.map((o) => [o.id, o.label])) };
  }
  const job = idOrNull(saved_job_id);
  const posting = clean(posting_text).slice(0, POSTING_CHARS);
  const packet = {
    v: 1,
    ats: /^[a-z0-9_-]{1,20}$/.test(String(ats)) ? String(ats) : "other",
    resume_id: idOrNull(resume_id),
    saved_job_id: job,
    // The page's posting only when no saved job is linked (the app reads that one).
    posting_text: !job && posting ? posting : null,
    questions,
  };
  return { packet, map };
}

const startsWith = (label, word) => new RegExp(String.raw`^\W*${word}\b`, "i").test(String(label ?? ""));

/** A single choice between a Yes and a No ("Yes, I do" / "No, I don't"). */
function yesNoShaped(q) {
  const labels = Object.values(q.options || {});
  return q.kind === "choice" && labels.length === 2 && labels.some((l) => startsWith(l, "yes")) && labels.some((l) => startsWith(l, "no"));
}

/**
 * What is kept of the app's reply, by the field's reference:
 * `{answers: {[ref]: {labels, text, sure, basis, evidence, cached}}, skipped: {[ref]: why}, reason}`.
 * `labels` are OUR labels for the ids the AI gave. Anything that doesn't fit
 * what was asked is dropped. Never throws.
 */
export function readReply(reply, map) {
  const out = { answers: {}, skipped: {}, reason: null };
  if (!reply || typeof reply !== "object") return { ...out, reason: "unavailable" };
  out.reason = typeof reply.reason === "string" ? reply.reason.slice(0, 20) : null;
  for (const s of Array.isArray(reply.skipped) ? reply.skipped : []) {
    const q = map?.[String(s?.id ?? "")];
    if (q) out.skipped[q.ref] = String(s.why ?? "").slice(0, 20);
  }
  for (const a of Array.isArray(reply.answers) ? reply.answers : []) {
    const q = map?.[String(a?.id ?? "").trim().toLowerCase()];
    if (!q || q.ref in out.answers) continue;
    const ids = [...new Set((Array.isArray(a.option_ids) ? a.option_ids : []).map((i) => String(i).trim().toLowerCase()))];
    const text = typeof a.text === "string" ? clean(a.text) : "";
    let labels = [];
    if (CHOICE_KINDS.has(q.kind)) {
      if (text || !ids.length || ids.some((i) => !(i in q.options))) continue;
      if (q.kind === "choice" && ids.length !== 1) continue;
      labels = ids.map((i) => q.options[i]);
    } else {
      if (ids.length || !text || text.length > q.max_len) continue;
      // Never pay, a pay-looking number or a pronoun as an answer (071 C review),
      // and a date only as a date.
      if (q.kind !== "date" && (payLike(text) || pronounLike(text))) continue;
      if (q.kind === "date" && !DATE.test(text)) continue;
    }
    const basis = BASES.has(a.basis) ? a.basis : "resume";
    // A "No" can't be proven by a quote from a résumé or a posting (the app
    // says so too): never sure. One of the user's own profile answers can
    // (085 A: the app checked the quote is that question's fact and says it).
    const sure = a.sure === true && (basis === "profile" || !(yesNoShaped(q) && !startsWith(labels[0], "yes")));
    out.answers[q.ref] = {
      labels,
      text: CHOICE_KINDS.has(q.kind) ? null : text,
      sure,
      basis,
      evidence: sure ? clean(a.evidence).slice(0, 160) : "",
      cached: a.cached === true,
    };
  }
  return out;
}

/**
 * The posting's own words on this page, when it says them in its job data
 * (schema.org JobPosting, as most applicant systems do), for a page no saved
 * job is linked to: plain text, at most 1500 characters, or "". Never the
 * page's other text.
 * @param {Document} doc
 */
export function postingTextOf(doc) {
  const found = [];
  const walk = (node, depth = 0) => {
    if (!node || typeof node !== "object" || depth > 4 || found.length) return;
    if (Array.isArray(node)) return node.forEach((n) => walk(n, depth + 1));
    const type = [].concat(node["@type"] || []).map(String);
    if (type.includes("JobPosting") && typeof node.description === "string") found.push(node.description);
    else if (node["@graph"]) walk(node["@graph"], depth + 1);
  };
  for (const s of doc?.querySelectorAll?.('script[type="application/ld+json"]') || []) {
    try {
      walk(JSON.parse(s.textContent || ""));
    } catch {
      /* not JSON: skipped */
    }
    if (found.length) break;
  }
  const html = found[0] || "";
  const text = html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
  return clean(text).slice(0, POSTING_CHARS);
}
