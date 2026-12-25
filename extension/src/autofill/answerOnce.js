// Answer once (spec 086 A), the page's side. PURE (no chrome.*, no DOM):
// unit-tested in test/answer-once-086a.spec.js.
//
// The app says, for each open box, `fill`, `card` or `none` with the user's
// own past answer and where and when it was given (`from`). Here:
// - `rowFor(field)`: the box as it is sent (its words, kind and choices
//   only; never a value), with what the page says about it (`ctx`, spec
//   087 T209, boxContext.js) when it says anything.
// - `fitValue(box, d)`: the value only when it fits the box CLOSED-WORLD
//   (classify/optionMatch.js `mapKeptAnswer`: the same label, a decline, or
//   a bare Yes / No; "Yes" never becomes "Yes, with sponsorship"). A group
//   of ticks: every stored item must fit. A plain number into ranges: only
//   inside exactly one range. Free text: 200 characters at most.
// - `decideBox(box, d)`: `fill` only for the app's fill AND a closed fit;
//   anything less is a card (the user taps "Use it"). A row the AI offered
//   (`source: "ai"`) is a card at most, whatever it says (spec 087 FR-14).
// - `cardOf(d)` / `cardText(card)`: "On <site> (<date>) you answered
//   "<past question>": <answer>. Use it here?"
// - `originOf(d)`: where a reused answer came from (`your_answer`).
// - `onceVerdicts(boxes)`: when the user moves on, a meaning fill left as it
//   was is a passive keep (`same` by `ai`: an untrusted link, never an
//   exact one); a changed one is `different` by `ai` (blocks the fill next
//   time, never the card). Only the card's own buttons speak as `you`.
import { mapKeptAnswer } from "./classify/optionMatch.js";
import { boxContext } from "./boxContext.js";
import { siteName } from "./siteName.js";

export const CHOICE_KINDS = new Set(["select", "combobox", "radio", "buttons"]);
export const GROUP_KINDS = new Set(["checkbox_list", "chips"]);
export const TEXT_KINDS = new Set(["text", "textarea", "editable", "date", "month"]);
export const FREE_TEXT_MAX = 200;
export const QUESTION_MAX = 300;
export const BOXES_MAX = 50;
/** How a meaning fill shows in the fill record and on the panel. */
export const LAYER = "meaning";

const squash = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

/** The box as it is sent to the app: words, kind, choices and the page's context only. */
export function rowFor(field, options = [], neighbours = []) {
  const question = squash(field?.question);
  if (!question || question.length > QUESTION_MAX) return null;
  const opts = (options || [])
    .map((o) => squash(typeof o === "string" ? o : o?.label))
    .filter(Boolean)
    .slice(0, 40)
    .map((o) => o.slice(0, 120));
  const row = { id: String(field.id), question, kind: String(field.kind || "text").slice(0, 20), options: opts };
  const ctx = boxContext({ hints: field.hints, options: opts }, { neighbours });
  if (ctx.section || ctx.autocomplete || ctx.dial || ctx.repeatable || ctx.neighbours.length) row.ctx = ctx;
  return row;
}

// "3-5", "3 to 5", "3–5 years" / "5+", "5 or more" / "less than 1", "under 2".
const RANGE = /^\s*(\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?)\b/i;
const ATLEAST = /^\s*(\d+(?:\.\d+)?)\s*(?:\+|or more|and (?:above|up|over)|plus)/i;
const BELOW = /^\s*(?:less than|under|fewer than|<)\s*(\d+(?:\.\d+)?)/i;
const PLAIN_NUMBER = /^\s*(\d+(?:\.\d+)?)\s*$/;

/** The range a choice label spans ([lo, hi), hi Infinity), or null. */
export function rangeOf(label) {
  const t = squash(label);
  let m = RANGE.exec(t);
  if (m) return [Number(m[1]), Number(m[2]), true];
  m = ATLEAST.exec(t);
  if (m) return [Number(m[1]), Infinity, true];
  m = BELOW.exec(t);
  if (m) return [-Infinity, Number(m[1]), false];
  return null;
}

/** A plain number's one range among the choices, or -1 (none, or more than one). */
export function numberInRange(value, labels) {
  const m = PLAIN_NUMBER.exec(String(value ?? ""));
  if (!m) return -1;
  const n = Number(m[1]);
  const hits = [];
  labels.forEach((l, i) => {
    const r = rangeOf(l);
    if (!r) return;
    const [lo, hi, inclusive] = r;
    if (n >= lo && (inclusive ? n <= hi : n < hi)) hits.push(i);
  });
  return hits.length === 1 ? hits[0] : -1;
}

const CLOSED = new Set(["exact", "decline", "yes_no"]);

/** One stored answer → this list's one choice that says it, or null. */
function closedPick(answer, labels, question) {
  const exact = mapKeptAnswer({ answer }, { options: labels, question });
  if (exact && CLOSED.has(exact.tier)) return exact.label;
  const i = numberInRange(answer, labels);
  return i >= 0 ? labels[i] : null;
}

/**
 * The value to write when the stored answer fits this box closed-world.
 * @param {{kind: string, question?: string, options?: string[]}} box
 * @param {{value?: string, values?: string[]|null}} d
 * @returns {{ok: true, value: string} | {ok: false, why: string}}
 */
export function fitValue(box, d) {
  const kind = String(box?.kind || "text");
  const labels = (box?.options || []).map((o) => squash(typeof o === "string" ? o : o?.label)).filter(Boolean);
  const value = squash(d?.value);
  const items = Array.isArray(d?.values) ? d.values.map(squash).filter(Boolean) : null;
  if (!value && !items?.length) return { ok: false, why: "empty" };
  if (GROUP_KINDS.has(kind)) {
    const want = items?.length ? items : value.split(/\s*,\s*/).filter(Boolean);
    if (!labels.length) return { ok: false, why: "no_choices" };
    const picks = want.map((w) => closedPick(w, labels, box.question));
    if (picks.some((p) => !p) || new Set(picks).size !== picks.length) return { ok: false, why: "partial" };
    return { ok: true, value: picks.join(", ") };
  }
  if (items && items.length > 1) return { ok: false, why: "a_list" };
  if (CHOICE_KINDS.has(kind)) {
    if (!labels.length) return { ok: false, why: "no_choices" };
    const pick = closedPick(value, labels, box.question);
    return pick ? { ok: true, value: pick } : { ok: false, why: "no_fit" };
  }
  if (kind === "checkbox") {
    const yn = /^(yes|true|y)$/i.test(value) ? "Yes" : /^(no|false|n)$/i.test(value) ? "No" : null;
    return yn ? { ok: true, value: yn } : { ok: false, why: "no_fit" };
  }
  if (TEXT_KINDS.has(kind)) {
    if (value.length > FREE_TEXT_MAX) return { ok: false, why: "long" };
    return { ok: true, value };
  }
  return { ok: false, why: "kind" };
}

/** What the page does with the app's answer for a box: fill, card or none. */
export function decideBox(box, d) {
  if (!d || (d.decision !== "fill" && d.decision !== "card")) return { action: "none" };
  if (!d.field_key || d.value == null) return { action: "none" };
  if (d.decision === "card") return { action: "card", why: d.why || "card" };
  if (d.source === "ai") return { action: "card", why: "ai" }; // the AI never fills (087)
  const fit = fitValue(box, d);
  return fit.ok ? { action: "fill", value: fit.value } : { action: "card", why: fit.why };
}

/**
 * A time the app sent, as a moment (091): the app keeps its times in UTC and
 * may send one with no zone ("2026-12-25T02:32:12"); read as the computer's
 * own time, an answer given on the evening of the 24th said "Dec 25".
 */
export function instantOf(iso) {
  if (typeof iso === "number") return iso;
  let s = String(iso || "").trim();
  if (/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/.test(s) && !/(?:Z|[+-]\d\d:?\d\d)$/i.test(s)) s = `${s.replace(" ", "T")}Z`;
  return Date.parse(s);
}

/** The day an answer was given, as people write it ("Dec 2, 2026"), or "". */
export function shortDate(iso) {
  const t = instantOf(iso);
  if (!Number.isFinite(t)) return "";
  return new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/** Where a reused answer came from (the panel and the review show it). */
export function originOf(d) {
  return { kind: "your_answer", ...(d?.from?.site ? { site: String(d.from.site) } : {}), ...(d?.from?.answered_at ? { answered_at: String(d.from.answered_at) } : {}) };
}

/** The card's data, kept on the box's row for the panel. `score` and
 * `from_ai` (087 PR 4): a weak link (an AI card, or a likeness under 0.50)
 * fills only after a second "Use it" on another site. */
export function cardOf(d) {
  const score = Number(d?.score);
  return {
    field_key: String(d.field_key),
    value: String(d.value ?? "").slice(0, 2000),
    site: d?.from?.site ? String(d.from.site) : null,
    wording: d?.from?.wording ? String(d.from.wording).slice(0, 300) : null,
    answered_at: d?.from?.answered_at ? String(d.from.answered_at) : null,
    ...(Number.isFinite(score) && score >= 0 && score <= 1 ? { score } : {}),
    from_ai: d?.source === "ai",
  };
}

/**
 * What the card's own buttons say ("Use it" = same, "Not the same question"
 * = different): the user's word on the pair, never a value. The background
 * adds `by: "you"`.
 */
export function onceVerdictBody(card, verdict, question, tabId) {
  // The confirming site is the page's own (the background reads it from the
  // tab), never the past answer's: FR-8's "a second Use it on another site"
  // must count where the user tapped.
  return {
    type: "answerOnceVerdict",
    question: squash(question).slice(0, 500),
    field_key: String(card?.field_key || ""),
    verdict,
    ...(Number.isInteger(tabId) ? { tabId } : {}),
    from_ai: card?.from_ai === true || card?.source === "ai",
    ...(Number.isFinite(card?.score) ? { score: card.score } : {}),
    ...(card?.wording ? { past_wording: String(card.wording).slice(0, 500) } : {}),
  };
}

/** "On <site> (<date>) you answered "<past question>": <answer>. Use it here?" */
export function cardText(card) {
  // 091 FR-402: the site as a person says it ("Chime (Greenhouse)", "Lever"), never a raw host.
  const where = card?.site ? `On ${siteName(card.site, card.company) || card.site}` : "Before";
  const when = shortDate(card?.answered_at);
  const asked = card?.wording ? ` "${card.wording}"` : "";
  return `${where}${when ? ` (${when})` : ""} you answered${asked}: ${card?.value ?? ""}. Use it here?`;
}

/**
 * When the user moves on: what each meaning fill says now.
 * @param {Array<{question: string, field_key: string, filled: string, now: string}>} boxes
 * @returns {Array<{question: string, field_key: string, verdict: "same"|"different", by: "ai"}>}
 */
export function onceVerdicts(boxes) {
  const out = [];
  for (const b of boxes || []) {
    const question = squash(b?.question).slice(0, 500);
    if (!question || !b?.field_key) continue;
    const now = squash(b.now).toLowerCase();
    if (!now) continue; // emptied: says nothing
    const same = now === squash(b.filled).toLowerCase();
    out.push({ question, field_key: String(b.field_key), verdict: same ? "same" : "different", by: "ai" });
  }
  return out;
}
