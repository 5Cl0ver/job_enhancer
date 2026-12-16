// The question bank's scorer (spec 057, J1). Runs TODAY's Job Catcher —
// scan (collectFields) → classify + resolve → the writer's option pick —
// over every question in a bank, with the invented applicant of meanings.js
// and no remembered answers, and judges each answer against the question's
// meaning:
//   right    the answer the applicant would give
//   wrong    a different answer, or any answer in a box that's the user's
//   left     an answerable question left empty
// Nothing here changes how Job Catcher fills; it only watches. Spec 084:
// the same scorer runs the new path too (path084.js, `npm run score:084`).
import { Window } from "happy-dom";
import { profileValues } from "../../src/autofill/classify/profileKeys.js";
import { untouchableChoice } from "../../src/autofill/classify/profileKeys.js";
import { matchOption } from "../../src/autofill/classify/answers.js";
import { collectFields } from "../../src/autofill/scan.js";
import { resolve } from "../../src/autofill/resolve.js";
import { writeField } from "../../src/autofill/widgets.js";
import { HISTORY, MEANINGS, PROFILE, TRICK_HISTORY, TRICK_PROFILES } from "./meanings.js";

// ---- pages ------------------------------------------------------------------

/** A page's document, as a browser holds it (no scripts run). */
export function pageDoc(html, url = "https://example.com/apply") {
  let href = String(url || "").split("[ANSWER]").join("x");
  try {
    new URL(href);
  } catch {
    href = "https://example.com/apply";
  }
  const w = new Window({ url: href, settings: { disableJavaScriptEvaluation: true, disableCSSFileLoading: true, disableJavaScriptFileLoading: true } });
  globalThis.CSS ||= w.CSS;
  w.document.write(html);
  // Shadow roots a recording kept as <template shadowrootmode>: attached for real.
  const attach = (root) => {
    for (const t of [...root.querySelectorAll("template[shadowrootmode]")]) {
      const host = t.parentElement;
      if (!host || host.shadowRoot) continue;
      let sr;
      try {
        sr = host.attachShadow({ mode: "open" });
      } catch {
        continue;
      }
      sr.innerHTML = t.innerHTML;
      t.remove();
      attach(sr);
    }
  };
  attach(w.document);
  return w.document;
}

/** On screen, as the recording saw it (it marks what was hidden). */
const visible = (el) => !el.closest?.("[data-jec-hidden], [hidden]");

/** Every box on a page, as Job Catcher's scan reads it. */
export function pageFields(doc) {
  return collectFields(doc, { visible, getShadow: (el) => el.shadowRoot || null });
}

/** Where an element sits in its page: child positions from the top (through shadow roots). */
export function boxPath(el) {
  const parts = [];
  for (let n = el; n && n.nodeType === 1; ) {
    const parent = n.parentNode;
    if (!parent) break;
    parts.unshift([...parent.children].indexOf(n));
    n = parent.nodeType === 11 ? (parts.unshift("^"), parent.host) : parent;
  }
  return parts.join("/");
}

/** The field a bank item names: by where its box sits, else by its question. */
export function findField(fields, item) {
  if (item.path) {
    const at = fields.find((f) => boxPath(f.el) === item.path || (f.options || []).some((o) => o.el && boxPath(o.el) === item.path));
    if (at) return at;
  }
  const same = fields.filter((f) => f.question === item.question && f.kind === item.kind);
  return same[item.nth || 0] || null;
}

// ---- the applicant ----------------------------------------------------------

/** The fill's copy: the complete invented profile and history, nothing remembered. */
export function applicantCopy() {
  return {
    values: profileValues(PROFILE, PROFILE.email, new Date("2026-12-01T12:00:00"), HISTORY),
    answers: [],
    history: HISTORY,
    years: 6,
    pay: null,
    foundOn: null,
    resumeFile: null,
  };
}

// ---- what Job Catcher puts in a box ----------------------------------------

const TYPED = new Set(["text", "textarea", "editable", "date", "month", "spin", "chips"]);
const CHOICES = new Set(["select", "radio", "buttons", "checkbox_list"]);

/** As the writer picks (widgets.js firstMatch): every exact wording first, then looser. */
function firstMatch(candidates, options) {
  for (const strict of [true, false]) {
    for (const c of candidates) {
      const i = matchOption(String(c), options, { strict });
      if (i >= 0) return i;
    }
  }
  return -1;
}

/** Today's path: the decision `resolve()` makes for the box. */
const TODAY = (field, copy) => resolve(field, copy);

/**
 * What the fill would leave in this box: the chosen option's label or the
 * typed value (`got`), or null with why it stays empty. `decide`: the
 * path's decision for the box (today's `resolve()`, or the new path's,
 * path084.js); the writing and judging are the same for both.
 * @returns {Promise<{got: string|null, why: string, source?: string}>}
 */
export async function fillOf(field, copy, decide = TODAY) {
  let d;
  try {
    d = await decide(field, copy);
  } catch (e) {
    return { got: null, why: `error: ${e.message}` };
  }
  // (An answer offered, never filled: "Use saved answer", spec 020.)
  if (d.skip) return { got: null, why: d.skip, ...(d.offer ? { offer: String(d.offer) } : {}) };
  const values = (d.values || []).filter((v) => v != null && String(v).trim() !== "");
  if (!values.length) return { got: null, why: "no_data" };
  const source = `${d.source}${d.key ? `:${d.key}` : ""}`;
  if (TYPED.has(field.kind)) return { got: String(values[0]), why: "", source };
  if (field.kind === "checkbox") {
    // Ticked for a yes; an unticked box is left as it is.
    return /^(yes|true|checked|1)$/i.test(String(values[0]).trim()) ? { got: "Yes", why: "", source } : { got: null, why: "unticked" };
  }
  if (CHOICES.has(field.kind)) {
    // The real writer on the page itself (native lists, radios, ticks).
    field.sensitiveOk = !!d.sensitive;
    try {
      const res = await writeField(field, values);
      return res.ok ? { got: String(res.actual || ""), why: "", source } : { got: null, why: res.reason || "rejected" };
    } finally {
      field.sensitiveOk = false;
    }
  }
  if (field.kind === "combobox") {
    // A drawn list: its choices show only once opened, which a saved page
    // can't do. With choices the scan saw, the writer's pick; else the value.
    const opts = (field.options || []).filter((o) => String(o.label || "").trim());
    if (!opts.length) return { got: String(values[0]), why: "", source };
    const i = d.pick ? d.pick(opts) : firstMatch(values, opts);
    if (i < 0) return { got: null, why: "no_option" };
    if (!d.sensitive && untouchableChoice(opts[i].label, field.kind, field.question)) return { got: null, why: "consent" };
    return { got: opts[i].label, why: "", source };
  }
  if (field.kind === "file") return { got: values[0]?.name || String(values[0]), why: "", source };
  return { got: String(values[0]), why: "", source };
}

// ---- judging ----------------------------------------------------------------

const norm = (s) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/[^\p{L}\p{N}+@.'/:-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.:]+$/, "");
const digits = (s) => String(s ?? "").replace(/\D/g, "");

const NEGATION = /\b(not|don't|do not|doesn't|does not|won't|will not|cannot|can't|never|no longer|without)\b/;
/** Yes or no, as the answer says it — "I do not require sponsorship" is a no. */
export function polarity(text) {
  const t = norm(text);
  if (!t) return null;
  if (/^(no|n|false)\b/.test(t)) return "no";
  if (/^(yes|y|true)\b/.test(t)) return NEGATION.test(t.replace(/^(yes|y|true)\b/, "")) ? null : "yes";
  if (/^(i|i'm|we)\b/.test(t)) return NEGATION.test(t) ? "no" : "yes";
  return null;
}

/** Is `got` the same answer as `want` (any spacing, a phone in any format)? */
export function sameAnswer(got, want) {
  const g = norm(got);
  const w = norm(want);
  if (!g || !w) return false;
  if (g === w) return true;
  const gd = digits(got);
  if (gd.length >= 7 && gd === digits(want)) return true;
  // "United States of America (+1)" for "United States of America".
  return g.replace(/\s*\(?\+\d{1,4}\)?\s*/g, " ").trim() === w;
}

/**
 * One item's verdict.
 * @returns {"right"|"wrong"|"left"|"skip"|"unjudged"|"unlabelled"}
 */
export function judge(item, got) {
  const m = MEANINGS[item.meaning];
  if (!m) return "unlabelled";
  if (m.skip) return "skip";
  if (m.leave) return got ? "wrong" : "right";
  const want = item.right || m.answer;
  if (!got) {
    // A lone tick box whose answer is no: unticked already says it.
    return item.kind === "checkbox" && want === "no" ? "right" : "left";
  }
  if (want === "yes" || want === "no") {
    const p = polarity(got);
    return !p ? "unjudged" : p === want ? "right" : "wrong";
  }
  return want.some((w) => sameAnswer(got, w)) ? "right" : "wrong";
}

/** The bucket an item counts in: answerable, the user's to leave, or neither. */
export function bucketOf(item) {
  const m = MEANINGS[item.meaning];
  return !m || m.skip ? "skip" : m.leave ? "leave" : "answerable";
}

// ---- a whole bank -----------------------------------------------------------

/**
 * Score every item. `docFor(item)` gives the item's page document (the same
 * document for every item on one page). `path`: another path's
 * `{copy, decide}` (path084.js); none is today's.
 */
export async function scoreBank(items, docFor, path = null) {
  const copy = path ? path.copy(applicantCopy(), PROFILE) : applicantCopy();
  const fieldsOf = new Map();
  const results = [];
  for (const item of items) {
    const doc = docFor(item);
    if (!fieldsOf.has(doc)) fieldsOf.set(doc, pageFields(doc));
    const field = findField(fieldsOf.get(doc), item);
    const fill = field ? await fillOf(field, copy, path ? (f, c) => path.decide(f, c, item) : TODAY) : { got: null, why: "box not found" };
    results.push({ id: item.id, site: item.site, meaning: item.meaning, kind: item.kind, question: item.question, bucket: bucketOf(item), verdict: judge(item, fill.got), got: fill.got, why: fill.why, source: fill.source || "" });
  }
  return results;
}

const pct = (a, b) => (b ? Math.round((1000 * a) / b) / 10 : 0);

function tallyBy(results, keyOf) {
  const out = {};
  for (const r of results) {
    if (r.bucket === "skip") continue;
    const t = (out[keyOf(r)] ||= { answerable: 0, right: 0, wrong: 0, left: 0, leave: 0, filled_wrongly: 0 });
    if (r.bucket === "answerable") {
      t.answerable++;
      if (r.verdict === "right") t.right++;
      else if (r.verdict === "left") t.left++;
      else t.wrong++;
    } else {
      t.leave++;
      if (r.verdict !== "right") t.filled_wrongly++;
    }
  }
  return Object.fromEntries(Object.entries(out).sort(([a, x], [b, y]) => y.answerable + y.leave - (x.answerable + x.leave) || a.localeCompare(b)));
}

/** The score: overall, per meaning, per site. */
export function summarize(results) {
  const ans = results.filter((r) => r.bucket === "answerable");
  const lv = results.filter((r) => r.bucket === "leave");
  const right = ans.filter((r) => r.verdict === "right").length;
  const left = ans.filter((r) => r.verdict === "left").length;
  const wrongAns = ans.length - right - left;
  const filledWrongly = lv.filter((r) => r.verdict !== "right").length;
  return {
    questions: results.length,
    answerable: ans.length,
    right,
    left,
    wrong: wrongAns + filledWrongly,
    wrong_answers: wrongAns,
    filled_left_boxes: filledWrongly,
    leave: lv.length,
    skipped: results.filter((r) => r.bucket === "skip").length,
    unjudged: results.filter((r) => r.verdict === "unjudged" || r.verdict === "unlabelled").length,
    pct_right: pct(right, ans.length),
    pct_wrong: pct(wrongAns + filledWrongly, ans.length + lv.length),
    pct_left: pct(left, ans.length),
    per_meaning: tallyBy(results, (r) => r.meaning),
    per_site: tallyBy(results, (r) => r.site),
  };
}

/** The score as a short table. */
export function report(title, s, { top = 15 } = {}) {
  const lines = [
    `${title}: ${s.right}/${s.answerable} answerable questions right (${s.pct_right}%), ${s.left} left (${s.pct_left}%), WRONG ${s.wrong} (${s.wrong_answers} wrong answers, ${s.filled_left_boxes} boxes that are the user's filled); ${s.leave} the user's, ${s.skipped} not scored${s.unjudged ? `, ${s.unjudged} UNJUDGED` : ""}`,
  ];
  const row = (k, t) => `  ${k.padEnd(20)} ${String(t.right).padStart(4)}/${String(t.answerable).padEnd(4)} ${String(pct(t.right, t.answerable)).padStart(5)}%  left ${String(t.left).padStart(3)}  wrong ${String(t.wrong + t.filled_wrongly).padStart(2)}${t.leave ? `  (user's ${t.leave})` : ""}`;
  lines.push("  per meaning (answerable, most asked first):");
  for (const [k, t] of Object.entries(s.per_meaning).filter(([, t]) => t.answerable).slice(0, top)) lines.push(row(k, t));
  const wrongLeave = Object.entries(s.per_meaning).filter(([, t]) => !t.answerable && t.filled_wrongly);
  for (const [k, t] of wrongLeave) lines.push(row(k, t));
  lines.push("  per site:");
  for (const [k, t] of Object.entries(s.per_site)) lines.push(row(k, t));
  return lines.join("\n");
}

// ---- the trick set, per applicant (spec 057 review) --------------------------
// Look-alikes and turned-around wordings ("Have you ever renounced your U.S.
// citizenship?", "Is your spouse a U.S. citizen?", "Are you located in Latin
// America?") with what each invented applicant (meanings.js TRICK_PROFILES)
// may get: "yes" / "no" / a choice's words, or "leave" (left for the user).
// Several = any of them. Any other fill is WRONG.

/** A trick applicant's fill copy for one item (its job's board and company, when it says). */
export function trickCopy(name, item = {}) {
  const p = TRICK_PROFILES[name];
  return {
    values: profileValues(p, p.email, new Date("2026-12-01T12:00:00"), TRICK_HISTORY),
    answers: [],
    history: TRICK_HISTORY,
    years: 6,
    pay: null,
    foundOn: item.foundOn || null,
    company: item.company || "Acme Corp",
    resumeFile: null,
  };
}

/** right | left | wrong for a fill against the accepted answers. */
export function judgeExpect(wants, got) {
  if (got == null || String(got).trim() === "") return wants.includes("leave") ? "right" : "left";
  if (wants.some((w) => w === "yes" || w === "no")) return wants.includes(polarity(got)) ? "right" : "wrong";
  return wants.some((w) => w !== "leave" && sameAnswer(got, w)) ? "right" : "wrong";
}

const trickBucket = (wants) => (wants.every((w) => w === "leave") ? "leave" : wants.includes("leave") ? "either" : "answerable");

/**
 * The trick items for one applicant, plus — for every applicant but the
 * bank's own (A) — each meaning-labelled box that is the user's ("leave"): a
 * fill there is wrong whoever applies. Give each applicant fresh pages.
 */
export async function scoreTricks(items, docFor, name, path = null) {
  const results = [];
  const fieldsOf = new Map();
  for (const item of items) {
    let wants = item.expect?.[name];
    if (!wants && item.meaning !== "trick" && name !== "A" && MEANINGS[item.meaning]?.leave) wants = ["leave"];
    if (!wants) continue;
    const doc = docFor(item);
    if (!fieldsOf.has(doc)) fieldsOf.set(doc, pageFields(doc));
    const field = findField(fieldsOf.get(doc), item);
    const copy = path ? path.copy(trickCopy(name, item), TRICK_PROFILES[name]) : trickCopy(name, item);
    const fill = field ? await fillOf(field, copy, path ? (f, c) => path.decide(f, c, item) : TODAY) : { got: null, why: "box not found" };
    results.push({ id: item.id, question: item.question, kind: item.kind, bucket: trickBucket(wants), wants, verdict: field ? judgeExpect(wants, fill.got) : "missing", got: fill.got, why: fill.why, source: fill.source || "" });
  }
  return results;
}

/** One applicant's trick score: right / left / WRONG. */
export function summarizeTricks(results) {
  const count = (f) => results.filter(f).length;
  return {
    questions: results.length,
    answerable: count((r) => r.bucket === "answerable"),
    right: count((r) => r.bucket === "answerable" && r.verdict === "right"),
    left: count((r) => r.verdict === "left"),
    either: count((r) => r.bucket === "either"),
    leave: count((r) => r.bucket === "leave"),
    missing: count((r) => r.verdict === "missing"),
    wrong: count((r) => r.verdict === "wrong"),
  };
}
