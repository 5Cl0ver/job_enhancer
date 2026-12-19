// Spec 084 (contracts/extension-messages.md section 3.3, research D33, D40,
// D49, D52): what the new path learns when the user moves on from a page.
// PURE (no chrome.*, no DOM): unit-tested in test/profile-save-084.spec.js.
//
// Two halves, one per side of the `profileAnswersNoticed` message:
// - `noticeFrom(boxes)` (the page): the boxes the matcher decided, as the
//   session saw them, sorted into `kept` (a fill the user left as it was),
//   `typed` (a named field the user typed or changed), `chosen` (picked in
//   "Which is this?") and `unknown` (a question no field covers).
// - `savesFor(msg, held)` (the background): those four lists turned into
//   the answer queue's entries (background/answerQueue.js, contracts 3.4),
//   and the changed answers that wait for the panel's "Update your
//   profile?" tap (D49).
//
// A wording is linked only once a person confirmed it (D33): kept, typed
// into the box the matcher named, or picked. Kept counts only for a sure
// fill the rules made (`fill`, or today's legacy key's): an untouched
// "please check" fill or an AI match was
// never confirmed by anyone, so it is never linked (085-E, W2: such a guess
// was laundered into the user's own wording). One already the user's or
// shared (layers 1 and 2) is never linked again, and each wording at most
// once a day. A field never kept (`reuse: never`: agreements, signatures)
// is never saved, and a box the matcher said `never` teaches nothing. A box
// the page marks `personal` (a private number, a legal or health question,
// an agreement: what today's path never remembers) is never a new question.
import { yesNo } from "../classify/answers.js";
import { KEPT_EMPTY, LEGAL_KEYS } from "../classify/profileKeys.js";
import { cleanQuestion } from "./clean.js";

/** The layers whose wording is already the user's or shared (D33: only counted, never linked again). */
const EXACT_OWN = new Set(["user_wording", "shared_wording"]);
/** The decisions that name no one field for a box: an answer typed there is a new question's. */
const UNNAMED = new Set(["ask", "unknown"]);
/** A kept fill these decisions made is linked: the rules' sure fill, and today's legacy key's (never `check` or the AI's). */
const CONFIRMABLE = new Set(["fill", "legacy"]);
/** Boxes of ticks: their answer is the list of the ticked choices (`picked`). */
const LIST_BOXES = new Set(["checkbox_list", "chips"]);
/** At most this many characters of a wording or an answer leave the page. */
const WORDING_MAX = 500;
const VALUE_MAX = 2000;
const ESSAY_MAX = 4000;
/** Link memory: at most this many wordings a day (a guard on storage only). */
export const LINKS_MAX = 1000;

/** Layers whose kept fill was a guess nobody confirmed: linked `ai` (untrusted), never `rule`. Spec 086 A: a meaning fill (`meaning`) is one. */
const GUESS_LAYERS = new Set(["ai", "meaning"]);

/** How a kept fill's wording is linked (D33): `ai` for the AI's match and a meaning fill (086 A), `rule` for the rules' and the legacy layer's, none for a wording already the user's or shared. */
export function linkedBy(layer) {
  if (!layer || EXACT_OWN.has(layer) || layer === "chosen") return null;
  return GUESS_LAYERS.has(layer) ? "ai" : "rule";
}

const loose = (s) => String(s ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * A typed answer under `negate` (a box that asks its field's opposite, "Are
 * you under 18?" for `age.over_18`): the field's own answer, or null when
 * the box's answer isn't a plain yes or no (then nothing is saved).
 */
export function flipped(value) {
  const yn = yesNo(value);
  return yn === "yes" ? "No" : yn === "no" ? "Yes" : null;
}

/**
 * The page's half: sort the boxes the matcher decided.
 * @param {Array<{
 *   field_key: string|null,       // the full field key (custom ones too), null when none
 *   layer: string|null,           // match_layer
 *   decision: string,             // fill | check | ask | never | unknown | legacy, or the skip that left a named box (no_answer, confirm_sensitive, a gate's)
 *   transform?: string|null,      // "negate" for a box that reads its field's opposite
 *   wording: string,              // the box's question as the page asks it
 *   kind: string, widget?: string, options?: string[],
 *   value: string,                // what the box holds now ("" when empty)
 *   picked?: string[],            // a box of ticks: the ticked choices' labels
 *   kept: boolean,                // Job Catcher filled it and it still holds that, unchanged
 *   typed: boolean,               // the user typed or chose in it (and it isn't what Job Catcher put)
 *   same?: boolean,               // what it holds is what the profile already says
 *   chosen?: boolean,             // the user picked its field in "Which is this?"
 *   essay?: boolean,
 *   personal?: boolean,           // a private, legal or health question no field names: never a new question
 *   legacy_key?: string|null,     // today's profile key for the box (a key the profile keeps empty: never linked)
 * }>} boxes
 */
export function noticeFrom(boxes) {
  const out = { kept: [], typed: [], chosen: [], unknown: [] };
  for (const b of boxes || []) {
    const wording = String(b?.wording || "").trim().slice(0, WORDING_MAX);
    if (!wording || b.decision === "never") continue;
    // A box today's path reads as a key the profile keeps empty ("Name
    // Pronunciation": 085-E round 2) never links its wording to a field, nor
    // saves what is typed there as one: at most a new question of its own.
    const empty = !b.chosen && KEPT_EMPTY.has(String(b.legacy_key || ""));
    const key = typeof b.field_key === "string" && b.field_key && !empty ? b.field_key : null;
    if (b.chosen && key) out.chosen.push({ field_key: key, wording });
    // Spec 086 A: the user said a reused answer's question is this one
    // ("Use it" on its card, "Right" in the review): their own link.
    else if (b.meaning_confirmed && key) (out.meaning_confirmed ||= []).push({ field_key: key, wording });
    // A meaning fill left as it was: only noted, linked untrusted (`ai`), never the user's.
    else if (b.kept && key && b.layer === "meaning") out.kept.push({ field_key: key, wording, layer: "meaning" });
    else if (b.kept && key && CONFIRMABLE.has(b.decision) && b.layer !== "ai" && linkedBy(b.layer)) out.kept.push({ field_key: key, wording, layer: b.layer });
    const value = String(b.value ?? "").trim();
    if (!b.typed || !value || b.same) continue;
    // A group of ticks is kept as the list of what is ticked (085-E: a
    // languages box saved as one string broke every fill), never as text.
    const ticks = LIST_BOXES.has(String(b.kind)) && Array.isArray(b.picked) ? b.picked.map((x) => String(x).trim().slice(0, 120)).filter(Boolean).slice(0, 40) : null;
    if (ticks && !ticks.length) continue;
    const box = { kind: String(b.kind || "text"), ...(b.widget ? { widget: String(b.widget) } : {}), ...(b.options?.length ? { options: b.options.slice(0, 40).map((o) => String(o).slice(0, 120)) } : {}) };
    const max = b.essay ? ESSAY_MAX : VALUE_MAX;
    if (key && (b.chosen || !UNNAMED.has(b.decision))) {
      // Under `negate` the box says the field's opposite: saved the right way round, or not at all.
      const v = ticks || (b.transform === "negate" ? flipped(value) : value);
      if (v != null) out.typed.push({ field_key: key, wording, value: ticks || v.slice(0, max), ...box });
    } else if (!b.personal) {
      out.unknown.push({ wording, value: ticks || value.slice(0, max), ...box });
    }
  }
  return out;
}

/** The answer the profile holds for a field: everywhere, else this job's or this company's. */
export function heldAnswer(copy, key, { savedJobId = null, companyKey = null } = {}) {
  const own = copy?.fields?.[key];
  if (own && own.value != null) return own;
  const company = String(companyKey || "").toLowerCase();
  const list = Array.isArray(copy?.job_fields) ? copy.job_fields : [];
  return (
    list.find((e) => e?.field_key === key && e.value != null && !!savedJobId && e.saved_job_id === savedJobId) ||
    list.find((e) => e?.field_key === key && e.value != null && !!company && String(e.company_key || "").toLowerCase() === company) ||
    null
  );
}

/** The day a link is remembered for: the browser's own date (as the bundle's `today`), never UTC's. */
export function dayOf(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** The link memory for today (another day's is empty). */
export function linksToday(held, today) {
  return held && held.day === today && Array.isArray(held.keys) ? held : { day: today, keys: [] };
}

/**
 * The background's half: the queue entries for one notice, and what waits
 * for the user's tap.
 * @param {{site?: string, companyKey?: string|null, savedJobId?: string|null,
 *   kept?: object[], typed?: object[], chosen?: object[], unknown?: object[]}} msg
 * @param {{copy?: object|null, index?: {fields?: object}|null, links?: {day: string, keys: string[]}, today: string, owner?: string|null}} held
 *   `copy`: the bundle this browser holds for the account (null: not held
 *   yet, so every typed answer waits for a tap); `index`: the match index
 *   (a field's `reuse` and `label`); `links`: the wordings linked today;
 *   `owner`: the account the answers were typed for (each waiting one says
 *   so: only that account's tap ever sends it, `pendingPicked`).
 * @returns {{entries: object[], pending: Record<string, object>, links: {day: string, keys: string[]}}}
 */
export function savesFor(msg, { copy = null, index = null, links = null, today, owner = null }) {
  const host = String(msg?.site || "").split("/")[0].slice(0, 255);
  const companyKey = msg?.companyKey ? String(msg.companyKey).toLowerCase().slice(0, 255) : null;
  const savedJobId = msg?.savedJobId ? String(msg.savedJobId) : null;
  const scope = { ...(companyKey ? { company_key: companyKey } : {}), ...(savedJobId ? { saved_job_id: savedJobId } : {}) };
  const fields = index?.fields && typeof index.fields === "object" ? index.fields : {};
  // Never kept (agreements, signatures): the server would refuse it (NOT_SAVED), so it never goes.
  const never = (key) => fields[key]?.reuse === "never";
  const memory = linksToday(links, today);
  const seen = new Set(memory.keys);
  const entries = [];
  const pending = {};
  const list = (x) => (Array.isArray(x) ? x : []);

  const link = (item, by) => {
    const key = String(item?.field_key || "");
    const cleaned = cleanQuestion(item?.wording);
    if (!key || !cleaned || !by || never(key)) return;
    const id = `${cleaned}\u0001${key}`;
    if (seen.has(id)) return; // once a day per wording
    seen.add(id);
    entries.push({ question_key: `wording:${cleaned}`, question_text: String(item.wording).slice(0, WORDING_MAX), field_key: key, linked_by: by, ...(host ? { host } : {}) });
  };
  for (const k of list(msg?.kept)) link(k, linkedBy(k?.layer));
  for (const c of list(msg?.chosen)) link(c, "you");
  for (const c of list(msg?.meaning_confirmed)) link(c, "you");

  for (const t of list(msg?.typed)) {
    const key = String(t?.field_key || "");
    if (!key || never(key) || t.value == null || !String(t.value).trim()) continue;
    const save = {
      question_key: `field:${key}`,
      question_text: String(t.wording || "").slice(0, WORDING_MAX),
      value: t.value,
      field_key: key,
      ...(t.options?.length ? { options: t.options } : {}),
      ...(t.widget ? { widget: t.widget } : {}),
      ...(host ? { host } : {}),
      ...scope,
    };
    // A first answer is saved at once; a different one waits for the tap (D49).
    // With no copy of the profile at hand, it can't be told: it waits too. So
    // does a sensitive answer waiting for its confirmation (`needs_confirm`):
    // the profile has one, the bundle only leaves it out. A sensitive field
    // (self-ID, health, legal: the index says so) always waits, a first
    // answer too (085-D: sensitive fields still need the tap).
    const waiting = (Array.isArray(copy?.needs_confirm) && copy.needs_confirm.includes(key)) || fields[key]?.sensitive === true;
    const held = !copy || heldAnswer(copy, key, { savedJobId, companyKey });
    if (copy && !waiting && !held) entries.push(save);
    // A first answer (nothing kept yet) waits only for "Save for next time?" (090 FR-108).
    else pending[key] = { ...save, label: String(fields[key]?.label || key).slice(0, 120), owner: owner || null, ...(held ? {} : { first: true }) };
  }

  for (const u of list(msg?.unknown)) {
    const cleaned = cleanQuestion(u?.wording);
    if (!cleaned || u.value == null || !String(u.value).trim()) continue;
    entries.push({
      question_key: `form:${cleaned}`,
      question_text: String(u.wording).slice(0, WORDING_MAX),
      value: u.value,
      kind: String(u.kind || "text"),
      ...(u.options?.length ? { options: u.options } : {}),
      ...(u.widget ? { widget: u.widget } : {}),
      ...(host ? { host } : {}),
      ...scope,
    });
  }
  return { entries, pending, links: { day: memory.day, keys: [...seen].slice(-LINKS_MAX) } };
}

/**
 * The waiting answers the user ticked in "Update your profile?", as queue
 * entries: only those typed for the account signed in now (`owner`), never
 * another account's left on the tab.
 * @param {{fields?: Record<string, object>}|null} held  the tab's `je_pending`
 * @param {string[]} keys  the field keys ticked
 * @param {string|null} owner  the account signed in now
 */
export function pendingPicked(held, keys, owner) {
  if (!owner) return [];
  return (keys || [])
    .map((k) => held?.fields?.[k])
    .filter((e) => e && e.owner === owner)
    .map(({ label, owner: _, ...e }) => e);
}

/**
 * Today's profile answers noticed on a page (background autoSaveProfile):
 * which are saved at once (`fresh`: the profile had none) and which wait for
 * the panel's "Update your profile?" tap (`changed`). A legal fact or the
 * age (work authorization, sponsorship, citizenship, where the user is
 * based, 18 or older) always waits, a first answer too (085-E: the live run
 * saved one without the tap). With no copy of the account's profile at hand
 * (`mine` false), everything waits.
 * @param {Record<string, unknown>} fields  the profile keys and values noticed
 * @param {Record<string, unknown>} profile  the account's profile as this browser holds it
 * @param {boolean} mine  that copy is the signed-in account's
 * @param {(a: unknown, b: unknown) => boolean} same  the profile already says it
 */
export function profileSplit(fields, profile, mine, same) {
  const fresh = {};
  const changed = {};
  for (const [k, v] of Object.entries(fields || {})) {
    if (mine && same(profile?.[k], v)) continue;
    const empty = profile?.[k] == null || profile?.[k] === "";
    if (mine && empty && !TAP_PROFILE.has(k)) fresh[k] = v;
    else changed[k] = v;
  }
  return { fresh, changed };
}

/** Today's profile keys that always wait for the user's tap (085-E). */
export const TAP_PROFILE = new Set([...LEGAL_KEYS, "over_18"]);

/**
 * The waiting answers as the panel's "Update your profile?" shows them: the
 * field's name, the answer, and the page's own question (`asked`, 085-E
 * round 3: "Security clearance" alone hid that the Yes was typed on
 * "eligible to obtain a clearance", not "do you hold one").
 * @param {Record<string, object>|null|undefined} fields  the tab's waiting answers, by field key
 */
export function shownFields(fields) {
  const out = {};
  for (const [k, f] of Object.entries(fields || {})) {
    const value = Array.isArray(f?.value) ? f.value.join(", ") : typeof f?.value === "object" && f.value ? String(f.value.text ?? f.value.amount ?? "") : f?.value ?? "";
    const label = String(f?.label || k);
    const asked = String(f?.question_text || "").replace(/\s+/g, " ").trim().slice(0, 200);
    out[k] = { label, value, ...(asked && asked.toLowerCase() !== label.toLowerCase() ? { asked } : {}), ...(f?.first ? { first: true } : {}) };
  }
  return out;
}
