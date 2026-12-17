// Questions about ONE past job that a résumé doesn't answer (spec 085 part
// C): "Reason for leaving", "Supervisor", "Supervisor's phone", "May we
// contact?". With the work_experience switch on, each is asked once per job
// of the user's résumé and kept for that job only (the app's
// work_follow_ups, carried in the copy as `work.follow_ups`), so the next
// application fills it into that job's block and no other.
//
// Never a custom answer (those fill any question on any site), never sent to
// an AI, never a tick box or anything that agrees or certifies, and a box
// whose job can't be told for sure is asked, never guessed. PURE apart from
// `followUpPlaces`, which reads where boxes sit in the page (Node.contains).
// Unit-tested in test/work-followups-085c.spec.js.

import { fieldGuard } from "./profileKeys.js";

export const FOLLOW_UP_KINDS = ["reason_leaving", "supervisor", "supervisor_phone", "may_contact"];

const MAX = { reason_leaving: 200, supervisor: 200, supervisor_phone: 40, may_contact: 100 };
// What one of these never is: an agreement, a declaration, a way to reach the user.
const NOT_ONE = /\b(certify|agree|authori[sz]|consent|acknowledge|attest|declare|e-?mail|text message|sms|title|position)\b/i;
const CHOICE = new Set(["radio", "select", "combobox", "buttons"]);
const TYPED = new Set(["text", "textarea", "combobox", "select", "radio"]);

/**
 * Which follow-up a box asks, or "": only the box that asks exactly that, in
 * a few words. Never a tick box.
 * @param {{question?: string, kind?: string}} field
 */
export function followUpKind(field) {
  const q = String(field?.question || "").trim();
  const kind = field?.kind || "";
  if (!q || q.length > 80 || kind === "checkbox" || NOT_ONE.test(q)) return "";
  if (/^(may|can) we contact\b|^(ok(ay)?|permission) to contact\b|^contact (this )?(employer|supervisor)\W*$/i.test(q)) {
    // "May we contact you…" is about the user, not the past job.
    return CHOICE.has(kind) && !/\bcontact you\b/i.test(q) ? "may_contact" : "";
  }
  if (!TYPED.has(kind)) return "";
  if (/^(reasons? (for|of) (leaving|departure|separation|termination|change)|why did you leave)\b/i.test(q)) return "reason_leaving";
  if (/\b(supervisor|manager)('?s)? (phone|telephone|tel|contact number|number)\b/i.test(q)) return kind === "text" ? "supervisor_phone" : "";
  if (/^(name of )?(your )?((immediate|direct) )?(supervisor|manager)('?s)?( (full )?name)?\W*$/i.test(q)) return kind === "text" || kind === "combobox" ? "supervisor" : "";
  return "";
}

const fold = (s) =>
  String(s ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/**
 * One past job's key: its company, title and start year, folded ("quillstone
 * inc|support analyst|2020"). "" when the job names no company. An edited
 * title or start year makes another key: asked again, never matched loosely.
 */
export function workKey(job) {
  const company = fold(job?.company);
  if (!company) return "";
  return `${company}|${fold(job?.title)}|${Number.isFinite(job?.start_year) ? job.start_year : ""}`.slice(0, 255);
}

/** "Support Analyst at Quillstone", shown back on the card and in the app. */
export function jobLabel(job) {
  const title = String(job?.title || "").trim();
  const company = String(job?.company || "").trim();
  return (title && company ? `${title} at ${company}` : company || title).slice(0, 300);
}

/**
 * What is kept for a follow-up: one short line, the user's own words. For
 * "May we contact?" only an answer that IS Yes or No (case, spaces and
 * punctuation aside: "yes", "No.") becomes Yes or No; anything else ("N/A",
 * "Not applicable", "Prefer not to say", "Yes, you may") is kept exactly as
 * chosen, never read as Yes or No ("N/A" once became "No": a wrong fill).
 * "" = nothing to keep.
 */
export function followUpAnswer(kind, value) {
  const s = String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!s || !(kind in MAX) || s.length > MAX[kind]) return "";
  if (kind === "may_contact") {
    const f = fold(s);
    if (f === "yes") return "Yes";
    if (f === "no") return "No";
  }
  return s;
}

const CHOICES = new Set(["radio", "select", "combobox", "buttons"]);
/** Two choices say the same: case, spaces, accents and punctuation aside, nothing else. */
export const sameChoice = (a, b) => !!fold(a) && fold(a) === fold(b);

/**
 * What goes into this box for a kept answer, or "" (left as a card): a typed
 * box takes it as kept; a box with choices only its one option saying
 * exactly that (`sameChoice`), never a near one ("No" never into "N/A" or
 * "Not applicable", "Laid off" never into "Laid off - position eliminated").
 * A typeahead whose list isn't read yet gets the answer, to be picked only
 * as that exact option when it opens (the caller's `field.pick`).
 */
export function followUpChoice(field, answer) {
  const a = String(answer ?? "").trim();
  if (!a || !CHOICES.has(field?.kind)) return a;
  const opts = (field.options || []).map((o) => String(o?.label ?? "")).filter((l) => l.trim());
  if (!opts.length) return field.kind === "combobox" ? a : "";
  const hit = opts.filter((l) => sameChoice(l, a));
  return hit.length === 1 ? hit[0] : "";
}

/** What goes into the box for a kept answer. */
export function followUpValues(kind, answer) {
  const a = followUpAnswer(kind, answer);
  return a ? [a] : [];
}

const SAYS = {
  reason_leaving: "Reason for leaving",
  supervisor: "Supervisor",
  supervisor_phone: "Supervisor's phone",
  may_contact: "May we contact",
};

/** Why the card asks, naming the job when it's known. */
export function followUpNote(kind, job) {
  const label = jobLabel(job);
  return label ? `${SAYS[kind]} at ${label}: answer once, kept for that job only.` : `${SAYS[kind]}: answer it here. Job Catcher can't tell which of your jobs this block is, so it isn't kept.`;
}

/**
 * The follow-up boxes of the page's past-job blocks (Map field id →
 * {kind, block, company}: `company` is the block's company box). `places`: the fill's own Map id → {section, part, block}.
 * A box's block is that of the ONE company box in the smallest part of the
 * page around it that has any: two or more there (one long form with no
 * block of its own) and `block` is null, and the box is asked, never guessed.
 */
export function followUpPlaces(fields, places) {
  const companies = fields.filter((f) => f.el && places.get(f.id)?.section === "job" && places.get(f.id)?.part === "company");
  const out = new Map();
  for (const f of fields) {
    const at = places.get(f.id);
    if (at?.section !== "job" || at.part || !f.el) continue;
    const kind = followUpKind(f);
    if (!kind) continue;
    const guard = fieldGuard(f);
    if (guard && guard !== "essay") continue;
    let block = null;
    let company = null;
    for (let a = f.el.parentElement, up = 0; a && up < 15; a = a.parentElement, up++) {
      const inside = companies.filter((c) => a.contains(c.el));
      if (!inside.length) continue;
      if (inside.length === 1) [company, block] = [inside[0], places.get(inside[0].id).block];
      break;
    }
    out.set(f.id, { kind, block, company });
  }
  return out;
}
