// A fill record (spec 060, US2): what happened to every box on one Fill
// press of one step — so the real fill rate can be measured per site and
// per version. PURE (no DOM, no chrome.*): unit-tested in
// test/fill-record-060.spec.js.
//
// SECURITY: a record NEVER holds what was typed, a question's words, a
// label or a choice's text. Every string in it is either one of the fixed
// words below or a short lowercase id from Job Catcher's own vocabulary (a
// profile key, a question kind, a meaning id) — a box nothing names is the
// literal "custom". `cleanRecord` is the last look before anything leaves
// the page: whatever doesn't fit is dropped, never sent.
import { questionKind } from "./classify/kinds.js";
import { meaningKeyFor } from "./classify/learnMeaning.js";
import { profileKeyFor, sensitiveKind } from "./classify/profileKeys.js";
import { applicantHost } from "./hosts.js";

export const OUTCOMES = ["verified", "did_not_stick", "invalid", "left_no_answer", "left_risky", "left_unsure", "changed_by_user"];
// "rule": filled from the shared rule map (072 D1).
// 087 PR 4: "answer_anywhere" (the rules engine), "pair" (the user's own
// "same" link), "ai_map" (a confirmed AI page map).
export const SOURCES = ["profile", "learned", "job_files", "ai", "rule", "answer_anywhere", "pair", "ai_map", "none"];
export const WIDGETS = ["text", "textarea", "select", "combobox", "radio", "checkbox", "file", "date", "chips", "other"];
// Which rung of the write ladder put the answer in (071 A, widgets.js): set
// as a script does, typed like a person, a list's choice clicked again, or
// Chrome's own keys and clicks (071 B, "trusted").
export const METHODS = ["set", "typed", "repicked", "trusted"];
export const STEP_KINDS = ["signup", "contact", "resume", "experience", "questions", "eeo", "review", "other"];
export const MAX_BOXES = 300;
// Which widget driver a list is (072 D2, drivers/index.js): a short id of Job
// Catcher's own ("react_select", "workday_list"), only for a box one knows.
const DRIVER = /^[a-z][a-z0-9_]{0,23}$/;
// The answer matcher's part (084, data-model 1.2): the catalog field a box
// was filled from ("contact.email"), or the word "custom" for the user's own
// fields (never their key), and the layer that matched it.
const FIELD_KEY = /^(custom|[a-z][a-z0-9_]{0,39}(\.[a-z0-9_]{1,39}){1,2})$/;
export const MATCH_LAYERS = ["user_wording", "shared_wording", "catalog_example", "seed_wording", "legacy_key", "attribute", "pattern", "near", "options", "ai", "chosen", "legacy"];

const ID = /^[a-z][a-z0-9_]{0,39}$/;
const CODE = /^[a-z][a-z0-9_]{0,31}$/;
const HOST = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/;
const VERSION = /^\d+(\.\d+){1,3}$/;
const RECORD_ID = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * What a box is for, as an id from Job Catcher's own vocabulary — the
 * profile answer it takes ("phone"), the self-ID question it is
 * ("veteran"), its question kind ("how_heard") or its meaning
 * ("lift_weight") — or "custom". Never made from the question's words.
 */
export function meaningId(field) {
  let id = "";
  // Filled from a shared rule (072 D1): the rule's own profile key.
  if (typeof field?.ruleKey === "string" && ID.test(field.ruleKey)) return field.ruleKey;
  try {
    id = profileKeyFor(field) || sensitiveKind(field) || questionKind(field?.question || "", field?.kind || "");
    if (!id) {
      // "@m:lift_weight#50lb" → "lift_weight": the number in it is the question's, never sent.
      const m = /^@m:([a-z][a-z0-9_]*)/.exec(meaningKeyFor(field?.question || "", field?.kind || "") || "");
      id = m ? m[1] : "";
    }
  } catch {
    id = "";
  }
  return ID.test(id) ? id : "custom";
}

const WIDGET_OF = { text: "text", editable: "textarea", textarea: "textarea", select: "select", combobox: "combobox", radio: "radio", buttons: "radio", checkbox: "checkbox", checkbox_list: "checkbox", file: "file", date: "date", month: "date", spin: "date", chips: "chips" };
/** A box's kind, as the record names it. */
export const widgetOf = (kind) => WIDGET_OF[kind] || "other";

/** Where an answer came from, as the record names it (a file is the job's files). */
export function sourceOf(source, kind = "") {
  if (kind === "file") return "job_files";
  if (source === "history") return "profile"; // worked out from the résumé's job history
  return SOURCES.includes(source) ? source : "none";
}

/**
 * Where an answer given in the panel came from (spec 060 B): a quick card's
 * AI suggestion ("ai"), the user's own earlier answer shown as its hint
 * ("learned"), else nothing of Job Catcher's ("none": the user's own).
 */
export const panelSource = (via) => (via === "ai" ? "ai" : via === "hint" ? "learned" : "none");

// Why a box was left, as an outcome: never Job Catcher's to answer; tried and
// not taken; something there to check; else nothing to put in it.
// (084: a field the user fills, or a sensitive one to confirm first, is risky; "which is this?" unsure.)
const RISKY = new Set(["secret", "sensitive", "pay_range", "consent", "other_person", "never_fill", "confirm_sensitive"]);
const NOT_TAKEN = new Set(["rejected", "didnt_stick"]);
const UNSURE = new Set(["check_entry", "unsure_match"]);
/** The outcome of a box left for the user, from its reason. */
export function leftOutcome(reason) {
  if (RISKY.has(reason)) return "left_risky";
  if (NOT_TAKEN.has(reason)) return "did_not_stick";
  if (UNSURE.has(reason)) return "left_unsure";
  return "left_no_answer";
}

/** The applicant system an address belongs to, as a short id ("workday", "trinet_hire"), else "generic". */
export function systemOf(url) {
  const name = applicantHost(url)?.name || "";
  const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return CODE.test(id) ? id : "generic";
}

/** The site's domain only: never a port, a path or a query. */
export function hostOf(url) {
  try {
    const h = new URL(url).hostname.toLowerCase();
    return HOST.test(h) ? h : "";
  } catch {
    return "";
  }
}

const CONTACT = new Set(["first_name", "last_name", "full_name", "email", "phone", "address_line1", "city", "state", "postal_code", "country"]);
const EEO = new Set(["gender", "hispanic", "race", "veteran", "disability"]);
/**
 * What kind of step this was, from its boxes' meanings alone: a sign-up or
 * review page (the page said so), else the kind most of its boxes are.
 * @param {Array<{meaning: string, widget: string}>} boxes
 * @param {{signup?: boolean, review?: boolean, sections?: boolean}} [flags]
 */
export function stepKindOf(boxes, flags = {}) {
  if (flags.review) return "review";
  if (flags.signup) return "signup";
  const n = { contact: 0, eeo: 0, experience: 0, resume: 0, questions: 0 };
  for (const b of boxes) {
    if (CONTACT.has(b.meaning)) n.contact++;
    else if (EEO.has(b.meaning)) n.eeo++;
    else if (/^(job|edu)_|^(school|degree|field_of_study|graduation_year|current_company|current_title)$/.test(b.meaning)) n.experience++;
    else if (b.widget === "file") n.resume++;
    else n.questions++;
  }
  if (flags.sections) n.experience += 3;
  if (!boxes.length && !flags.sections) return "other";
  // Most boxes win; a tie goes to the more telling kind.
  const order = ["eeo", "contact", "experience", "questions", "resume"];
  return order.reduce((best, k) => (n[k] > n[best] ? k : best), order[0]);
}

/** One box of a record, or null when anything about it isn't a known word or id. */
function cleanBox(b) {
  if (!b || !OUTCOMES.includes(b.outcome) || !WIDGETS.includes(b.widget)) return null;
  const reason = typeof b.reason_code === "string" && CODE.test(b.reason_code) ? b.reason_code : null;
  return {
    meaning: typeof b.meaning === "string" && ID.test(b.meaning) ? b.meaning : "custom",
    widget: b.widget,
    source: SOURCES.includes(b.source) ? b.source : "none",
    outcome: b.outcome,
    reason_code: reason,
    method: METHODS.includes(b.method) ? b.method : null,
    ...(typeof b.driver === "string" && DRIVER.test(b.driver) ? { driver: b.driver } : {}),
    ...(MATCH_LAYERS.includes(b.match_layer) ? { match_layer: b.match_layer } : {}),
    ...(MATCH_LAYERS.includes(b.match_layer) && typeof b.field_key === "string" && b.field_key.length <= 80 && FIELD_KEY.test(b.field_key) ? { field_key: b.field_key } : {}),
    // Typed first because a shared know-how hint said so (085-D): only ever true.
    ...(b.hinted === true ? { hinted: true } : {}),
  };
}

const whole = (n, max) => Math.max(0, Math.min(max, Math.trunc(Number(n)) || 0));

/**
 * The record as it may leave the page: only the known fields, each a fixed
 * word, a short id or a number. Null when it can't be a record (no id, no
 * site). Anything else on `raw` — a value, a label, an address — is never
 * copied.
 */
export function cleanRecord(raw) {
  if (!raw || !RECORD_ID.test(String(raw.client_record_id || "")) || !HOST.test(String(raw.host || ""))) return null;
  const boxes = (Array.isArray(raw.boxes) ? raw.boxes : []).map(cleanBox).filter(Boolean).slice(0, MAX_BOXES);
  return {
    client_record_id: raw.client_record_id,
    system: CODE.test(String(raw.system || "")) ? raw.system : "generic",
    host: raw.host,
    step_index: whole(raw.step_index, 200),
    step_kind: STEP_KINDS.includes(raw.step_kind) ? raw.step_kind : "other",
    trigger: raw.trigger === "next_step" ? "next_step" : "press",
    duration_ms: whole(raw.duration_ms, 3_600_000),
    boxes_seen: Math.max(whole(raw.boxes_seen, 5000), boxes.length),
    boxes,
  };
}

/** What the server needs beside the page's part (added by the background). */
export function withInstall(record, { install_id, version, saved_job_id = null, job_confidence = "none" }) {
  if (!record || !VERSION.test(String(version || "")) || !/^[A-Za-z0-9_-]{8,64}$/.test(String(install_id || ""))) return null;
  const job = typeof saved_job_id === "string" && /^[0-9a-f-]{36}$/i.test(saved_job_id) ? saved_job_id : null;
  return { ...record, install_id, version, saved_job_id: job, job_confidence: job && ["linked", "asked"].includes(job_confidence) ? job_confidence : "none" };
}

/** A new record's own id (random; nothing about the page or the user in it). */
export function newRecordId() {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return `fr_${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}
