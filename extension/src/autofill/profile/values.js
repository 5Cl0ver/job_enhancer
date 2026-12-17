// Spec 084 (research D39, D51, data-model section 7): what the new path puts
// in a box, from the career profile's answer, and the decision it hands the
// kept gate.
// PURE (no chrome.*, no DOM): unit-tested in test/profile-values.spec.js.
//
// - `valueFor(field, entry, box, transform)`: the values for the driver (the
//   same `values` list today's decisions carry: candidates, the first one
//   the box takes wins), or `null` to leave the box. One rule per row and
//   box kind of data-model section 7; anything not in the table is `null`.
// - `profileDecision(match, field, entry, box, copy)`: the decision for
//   `gate()` (precedence.js), keyed by the field's legacy key so every kept
//   check (pay, legal, country, signature) runs as it does today, or a skip
//   with the panel's reason (`no_answer`, `confirm_sensitive`, ...).
//
// The kept helpers (answers.js, optionMatch.js, pay.js, years.js, and
// profileKeys.js's place forms) are only called; none of them changes.
import { isPlaceholderOption, matchOption } from "../classify/answers.js";
import { isDecline, mapKeptAnswer } from "../classify/optionMatch.js";
import { askedUnit, payAmount, payMismatch, PROFILE_CURRENCY } from "../classify/pay.js";
import { countryForms, stateForms } from "../classify/profileKeys.js";
import { yearsOption } from "../classify/years.js";

const TEXT = new Set(["text", "textarea", "editable"]);
const CHOICE = new Set(["select", "combobox", "radio", "buttons"]);
const DATE = new Set(["date", "month"]);

// The app's periods (backend services/bots/config.py PER_YEAR).
const PER_YEAR = { hour: 2080, day: 260, week: 52, month: 12, year: 1 };
// The self-identification lists optionMatch.js reads by meaning.
const SELF_ID_KIND = {
  "selfid.gender": "gender",
  "selfid.race": "race",
  "selfid.hispanic": "hispanic",
  "selfid.veteran": "veteran",
  "selfid.disability": "disability",
};
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_MONTH = /^\d{4}-\d{2}$/;
// "MM/DD/YYYY" in the box's label or placeholder.
const US_ORDER = /\bmm\s*[/.-]\s*dd\s*[/.-]\s*yyyy\b/i;

// An answer that names no choice of its own (085-E, W6): "Other" kept for an
// education list says nothing about another page's list, so it never fills
// a box. The box is left with a card (the concrete level is the user's pick).
const CATCH_ALL = /^(other|others|other \(?please specify\)?|none of the above|not listed|something else|n\/?a|not applicable)$/;
export function isCatchAll(value) {
  if (typeof value !== "string") return false;
  return CATCH_ALL.test(value.replace(/:/g, " ").replace(/\s+/g, " ").trim().replace(/^[\s.]+|[\s.]+$/g, "").toLowerCase());
}

export const SPONSORSHIP_NOTE = "Your answer depends on whether this employer counts sponsorship.";

// ---- small readers ------------------------------------------------------------

const str = (v) => (typeof v === "string" || typeof v === "number" ? String(v).trim() : "");
const strings = (v) => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);
const labelsOf = (box) => (box.options || []).map((o) => (typeof o === "string" ? o : String(o?.label ?? "")));
const choicesOf = (box) => labelsOf(box).filter((l) => l.trim() && !isPlaceholderOption(l));
const opts = (box) => labelsOf(box).map((label) => ({ label }));

/** The page's labels that match `items`, once each, in the items' order. */
function matching(items, box) {
  const options = opts(box);
  const hits = [];
  for (const it of items) {
    const i = matchOption(it, options);
    if (i >= 0 && !hits.includes(options[i].label)) hits.push(options[i].label);
  }
  return hits;
}

/** The first item a choice on the page matches, or null. */
function firstChoice(items, box) {
  if (!choicesOf(box).length) return items.length ? items : null; // drawn when opened: the driver matches
  const [hit] = matching(items, box).slice(0, 1);
  return hit ? [hit] : null;
}

/** A list of items in each box kind (multi_choice, list, languages). */
function many(items, kind, box) {
  if (!items.length) return null;
  if (TEXT.has(kind)) return [items.join(", ")];
  if (CHOICE.has(kind)) return firstChoice(items, box);
  if (kind === "checkbox_list") {
    const hits = matching(items, box);
    return hits.length ? [hits.join(", ")] : null;
  }
  if (kind === "chips") return items;
  return null;
}

/** The yearly amount of a stored pay, in the profile's dollars, or null. */
function yearly(value) {
  const amount = Number(value?.amount);
  const per = PER_YEAR[String(value?.period || "year")];
  if (!Number.isFinite(amount) || amount <= 0 || !per) return null;
  return Math.round(amount * per);
}

/** The pay range a choice says: [low, high], or null ("$80,001 - $100,000", "$100k+", "Under $50k"). */
function payRange(label) {
  const l = String(label || "").toLowerCase();
  const parts = l.split(/\s*(?:-|–|—|\bto\b)\s*/);
  if (parts.length === 2) {
    const [lo, hi] = parts.map(payAmount);
    if (lo && hi) return [lo, hi];
  }
  const n = payAmount(l);
  if (!n) return null;
  if (/\+|\b(and|or) (above|over|more|up)\b|\b(more than|over|above|at least)\b/.test(l)) return [n, Infinity];
  if (/\b(less than|under|below|up to)\b/.test(l)) return [0, n];
  return null;
}

// ---- per type -----------------------------------------------------------------

/** One box's values, or a reason to leave it: `{values}`, `{leave, note?}` or null (no value). */
function fill(field, entry, box, transform) {
  if (!field || !entry || !box) return null;
  const kind = String(box.kind || "text");
  const v = entry.value;
  if (v == null) return null;
  const values = (list) => (list && list.length ? { values: list } : null);
  switch (field.type) {
    case "text":
    case "long_text":
    case "essay": {
      const s = str(v);
      if (!s || !(TEXT.has(kind) || CHOICE.has(kind))) return null;
      // A state or a country as today's path words it ("Oregon" before
      // "OR"), so a box today's path fills holds the same words, and a list
      // finds the place in either form.
      const forms = field.legacy_key === "state" ? stateForms(s) : field.legacy_key === "country" ? countryForms(s) : [s];
      return values(forms.length ? forms : [s]);
    }
    case "yes_no": {
      if (typeof v !== "boolean") return null;
      const yes = transform === "negate" ? !v : v;
      if (TEXT.has(kind) || CHOICE.has(kind)) return values([yes ? "Yes" : "No"]);
      // A lone check box: ticked for yes, left (as it is) for no.
      if (kind === "checkbox") return yes ? values(["Yes"]) : { leave: "quiet" };
      return null;
    }
    case "choice": {
      const s = str(v);
      // A catalog field's catch-all is left (a user's own question keeps its own answer).
      if (!s || (isCatchAll(s) && !String(field.key || "").startsWith("custom."))) return null;
      if (TEXT.has(kind) || CHOICE.has(kind) || kind === "chips") return values([s]);
      if (kind === "checkbox_list") return values(matching([s], box).slice(0, 1));
      return null;
    }
    case "multi_choice":
    case "list":
      return values(many(strings(v), kind, box));
    case "number": {
      const n = typeof v === "number" ? v : typeof v?.value === "number" ? v.value : null;
      if (n == null || !Number.isFinite(n)) return null;
      if (TEXT.has(kind)) return values([String(n)]);
      if (!CHOICE.has(kind)) return null;
      if (!choicesOf(box).length) return values([String(n)]);
      const i = yearsOption(n, opts(box));
      return i >= 0 ? values([labelsOf(box)[i]]) : null;
    }
    case "money": {
      const year = yearly(v);
      if (year == null || !(TEXT.has(kind) || CHOICE.has(kind))) return null;
      const currency = String(v.currency || PROFILE_CURRENCY).toUpperCase();
      if (currency !== PROFILE_CURRENCY) return { leave: "pay", note: `Your saved pay is in ${currency}: yours to fill.` };
      // Asked per hour, day, week or month: the user's, as the gate's pay check.
      if (askedUnit(box.question)) return { leave: "pay", note: payMismatch(String(year), null, box.question)?.note };
      if (TEXT.has(kind)) return values([String(year)]);
      const hits = choicesOf(box).filter((l) => {
        const r = payRange(l);
        return r && year >= r[0] && year <= r[1];
      });
      return hits.length === 1 ? values(hits) : null;
    }
    case "date": {
      const s = str(v);
      if (!s) return null;
      const day = ISO_DAY.exec(s);
      if (TEXT.has(kind)) {
        const shown = [box.question, box.hints?.placeholder].filter(Boolean).join(" ");
        return values([day && US_ORDER.test(shown) ? `${day[2]}/${day[3]}/${day[1]}` : s]);
      }
      if (CHOICE.has(kind)) return values([s]); // split month, day and year lists: the driver
      if (kind === "date") return day ? values([s]) : null;
      if (kind === "month") return day ? values([s.slice(0, 7)]) : ISO_MONTH.test(s) ? values([s]) : null;
      return null;
    }
    case "place": {
      const s = str(v?.text ?? entry.value_text);
      return s && (TEXT.has(kind) || CHOICE.has(kind)) ? values([s]) : null;
    }
    case "self_id": {
      if (typeof v !== "object") return null;
      const on = v.on === true;
      const choices = strings(v.choices);
      const page = { options: labelsOf(box), question: String(box.question || ""), kind: SELF_ID_KIND[field.key] || "" };
      // The strict, closed-world mapper (optionMatch.js): never a loose guess.
      const mapped = () => choices.map((c) => mapKeptAnswer({ answer: c }, page)?.label).filter(Boolean);
      if (kind === "checkbox") return on ? values(["Yes"]) : { leave: "quiet" };
      if (CHOICE.has(kind)) {
        if (!choicesOf(box).length) return null; // drawn when opened: never guessed
        if (on) return values(mapped().slice(0, 1));
        const declines = choicesOf(box).filter((l) => isDecline(l, { sensitive: true }));
        return declines.length === 1 ? values(declines) : null;
      }
      if (kind === "checkbox_list" && on) {
        const hits = [...new Set(mapped())];
        return hits.length ? values([hits.join(", ")]) : null;
      }
      return null;
    }
    case "languages": {
      const names = (Array.isArray(v) ? v : [])
        .map((x) => str(x && typeof x === "object" ? x.language : x))
        .filter((n) => n && n !== "None");
      return values(many(names, kind, box));
    }
    default:
      return null; // file, and any type this Job Catcher doesn't know
  }
}

/**
 * What the driver should put in the box, or `null` (leave it).
 * @param {{type: string, key?: string} | null} field the index's `fields[key]` (with `key` for a self-ID list)
 * @param {{value: unknown, value_text?: string | null} | null} entry the bundle's answer
 * @param {{kind: string, question?: string, options?: Array<string | {label: string}>, hints?: object} | null} box
 * @param {"negate" | null} [transform]
 * @returns {string[] | null}
 */
export function valueFor(field, entry, box, transform = null) {
  return fill(field, entry, box, transform)?.values || null;
}

// ---- the gate's decision ---------------------------------------------------------

const WRITING = new Set(["textarea", "editable"]);
// A short phrase that reads as a picked choice, not something written: no
// sentence end, one line, a few words ("Apply without a cover letter", "Yes").
const CHOICE_LIKE = (s) => s.length <= 80 && !/[.!?]\s*$|\n/.test(s) && s.split(/\s+/).length <= 8;

/**
 * Is this the user's own (custom) answer from a choice, about to go into a
 * box to write in? A custom field of a choice type, or one whose answer
 * reads as a picked choice (an import of a dropdown answer as text, 085 E W1).
 */
export function choiceForWriting(fieldKey, field, entry, box) {
  if (!String(fieldKey || "").startsWith("custom.") || !WRITING.has(String(box?.kind || ""))) return false;
  if (["choice", "multi_choice", "yes_no"].includes(field?.type)) return true;
  const s = str(entry?.value ?? entry?.value_text);
  return !!s && CHOICE_LIKE(s);
}

/**
 * The key the kept gate knows (D51): the field's first legacy key, or its
 * `not_` key under `negate`, else the catalog key. Under `negate` a field
 * with no `not_` key gives the catalog key, never its plain legacy key: the
 * gate's legal pick reads the profile's value for a legacy key, which is the
 * opposite of the flipped answer ("Are you under 18?" for `over_18`).
 */
export function gateKey(match, field) {
  if (match?.transform === "negate") return field?.legacy_not_key || match.field_key;
  return field?.legacy_key || match.field_key;
}

/**
 * The decision for `gate()`: `{values, source: "profile", key, field_key}`,
 * or a skip with the panel's reason and the same keys.
 * @param {{field_key: string, transform?: string | null}} match
 * @param {object | null} field the index's `fields[field_key]`
 * @param {object | null} entry the answer (`copy.fields[key]`, or the page's job answer)
 * @param {object} box the scanned box
 * @param {{fields?: Record<string, {value: unknown}>, needs_confirm?: string[]}} copy the autofill copy
 */
export function profileDecision(match, field, entry, box, copy = {}) {
  const field_key = match.field_key;
  const base = { key: gateKey(match, field), field_key };
  if (!entry || entry.value == null) {
    const waiting = !!field?.sensitive && (copy.needs_confirm || []).includes(field_key);
    return { skip: waiting ? "confirm_sensitive" : "no_answer", ...base };
  }
  // Authorized to work, for someone who needs sponsorship: it depends on
  // whether this employer counts sponsorship, so it's the user's (as today's
  // path leaves it).
  if (field_key === "auth.authorized" && copy.fields?.["auth.sponsorship"]?.value === true) {
    return { skip: "no_answer", ...base, note: SPONSORSHIP_NOTE };
  }
  // A choice the user once picked, as the answer to a box to write in (085 E
  // W1: "Apply without a cover letter" typed into a "Cover Letter" box): no.
  if (choiceForWriting(field_key, field, entry, box)) return { skip: "no_answer", ...base };
  const got = fill({ ...field, key: field_key }, entry, box, match.transform || null);
  if (!got) return { skip: "no_answer", ...base };
  if (got.leave === "quiet") return { skip: "unknown", quiet: true, ...base };
  if (got.leave === "pay") return { skip: "pay_range", ...base, ...(got.note ? { note: got.note } : {}) };
  // A self-ID answer is the user's own: its choices may be picked (the
  // drivers' `sensitiveOk`), as today's path marks its own answers.
  return { values: got.values, source: "profile", ...base, ...(field?.type === "self_id" ? { sensitive: true } : {}) };
}
