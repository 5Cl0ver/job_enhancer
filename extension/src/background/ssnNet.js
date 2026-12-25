// The last lines under every path (spec 092): nothing shaped like a Social
// Security number leaves Job Catcher for the app, and none stays in Job
// Catcher's own storage. Always on, no switch.
//
// Each path already refuses one by itself (secrets.js: the box that holds
// one is a secret box, an answer that is one is a secret answer). These two
// nets are for a path nobody listed:
//
// - guardFetch: every JSON body sent to the app passes through the scrub
//   (an answer, a taught box, a report, a page's questions for the AI);
// - purgeStorage: at every start and update, chrome.storage is read once
//   and any remembered value that is one is removed (an answer kept by an
//   older Job Catcher, a queued save, a review line).
//
// PURE but for what is handed in: unit-tested in test/ssn-092.spec.js.
import { REMOVED, hasSsnShape, isSsnValue, scrubSsn } from "../autofill/classify/ssn.js";
import { secretAnswer } from "../autofill/classify/secrets.js";

/**
 * A request body (JSON text) without any Social Security number: an
 * answer-like entry whose answer is one is DROPPED (never sent on as
 * "[removed]", which the app would keep as an answer), and one inside
 * longer text (a report, a page's words) is replaced. The same text when
 * there is none.
 */
export function scrubBody(body) {
  if (typeof body !== "string" || !MAYBE_ONE.test(body)) return body;
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    return scrubSsn(body);
  }
  const got = purgeValue(parsed, 0, ssnAnswer, false);
  return got.changed ? JSON.stringify(got.value) : body;
}

// Worth parsing: three digits, or a mask's marks, somewhere in the body.
const MAYBE_ONE = /\p{Nd}{3}|[xX*#\u2022\u25cf]{3}/u;

/**
 * Wrap `scope.fetch` so every text body sent to the app is scrubbed.
 * @param {{fetch: Function}} scope  globalThis in the service worker
 * @param {string} apiBase  only requests to the app are touched (never the sign-in)
 */
export function guardFetch(scope, apiBase) {
  const real = scope.fetch;
  if (typeof real !== "function" || real.__jeNoSsn) return;
  const guarded = function (input, init) {
    try {
      const url = typeof input === "string" ? input : String(input?.url || input || "");
      if (apiBase && url.startsWith(apiBase) && init && typeof init.body === "string") {
        const clean = scrubBody(init.body);
        if (clean !== init.body) init = { ...init, body: clean };
      }
    } catch {
      // the check never stops a request
    }
    return real.call(scope, input, init);
  };
  guarded.__jeNoSsn = true;
  scope.fetch = guarded;
}

// Sign-in state is never read as an answer.
const NOT_ANSWERS = /token|session|auth|jwt|refresh/i;

/** A plain remembered value that IS one (not longer text that mentions one). */
function wholly(v, key) {
  if (typeof v !== "string" && typeof v !== "number") return false;
  const text = String(v).trim();
  const clean = scrubSsn(text).trim();
  return clean === REMOVED || (clean === text && isSsnValue(v, key));
}

// Nine bare digits with no words beside them (a box the user typed in is
// remembered by where it is, not by its label): in what Job Catcher keeps
// about typed boxes, that is forgotten too.
const NINE_BARE = /^\D{0,3}(?:\d\D{0,3}){8}\d\D{0,3}$/;
const ZIP4 = /^\D{0,3}\d{5}[-.]\d{4}\D{0,3}$/;
const TYPED_BOXES = /^je_edits:/;
const nineBare = (v) => typeof v === "string" && NINE_BARE.test(v.trim()) && !ZIP4.test(v.trim());

/** An answer-like object whose answer is one: the whole entry goes. */
function answerLike(v) {
  return !!v && typeof v === "object" && !Array.isArray(v) && secretAnswer(v);
}

/**
 * An entry on its way to the app whose own answer IS one (by the answer,
 * never by the question's words alone: a report may quote any question).
 */
function ssnAnswer(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const label = v.question_text || v.question || v.wording || v.label || v.fingerprint?.label;
  return [v.answer, v.value].some((a) => wholly(a, label) || wholly(a, v.question_key));
}

/**
 * A stored value without any Social Security number: an answer-like entry
 * that holds one is dropped, a plain remembered value that is one is
 * dropped with its key, and one inside longer text is replaced.
 * @param {(v: *) => boolean} [isAnswer]  which entries go whole
 * @param {boolean} [named]  a key is the value's label (Job Catcher's own
 *   storage); false for a request's field names ("id" is not an ID box)
 * @returns {{value: *, changed: boolean}}
 */
export function purgeValue(value, depth = 0, isAnswer = answerLike, named = true) {
  if (typeof value === "string") {
    const clean = scrubSsn(value);
    return { value: clean, changed: clean !== value };
  }
  if (value == null || typeof value !== "object" || depth > 12) return { value, changed: false };
  let changed = false;
  if (Array.isArray(value)) {
    const out = [];
    for (const item of value) {
      if (isAnswer(item) || wholly(item)) {
        changed = true;
        continue;
      }
      const got = purgeValue(item, depth + 1, isAnswer, named);
      if (got.changed) changed = true;
      out.push(got.value);
    }
    return { value: changed ? out : value, changed };
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (hasSsnShape(k) || isAnswer(v) || wholly(v, named ? k : undefined)) {
      changed = true;
      continue;
    }
    const got = purgeValue(v, depth + 1, isAnswer, named);
    if (got.changed) changed = true;
    out[k] = got.value;
  }
  return { value: changed ? out : value, changed };
}

/**
 * Read one storage area and remove any Social Security number from it.
 * @param {{get: Function, set: Function, remove?: Function}} area  chrome.storage.local (or .session)
 * @returns {Promise<number>} how many keys were changed (never what)
 */
export async function purgeStorage(area) {
  if (!area?.get) return 0;
  let all;
  try {
    all = await area.get(null);
  } catch {
    return 0;
  }
  const set = {};
  const gone = [];
  for (const [key, value] of Object.entries(all || {})) {
    if (NOT_ANSWERS.test(key)) continue;
    if (wholly(value, key)) {
      gone.push(key);
      continue;
    }
    let got = purgeValue(value);
    if (TYPED_BOXES.test(key) && got.value?.edits && typeof got.value.edits === "object") {
      const edits = Object.fromEntries(Object.entries(got.value.edits).filter(([, v]) => !nineBare(v)));
      if (Object.keys(edits).length !== Object.keys(got.value.edits).length) got = { value: { ...got.value, edits }, changed: true };
    }
    if (got.changed) set[key] = got.value;
  }
  try {
    if (Object.keys(set).length) await area.set(set);
    if (gone.length && area.remove) await area.remove(gone);
  } catch {
    return 0;
  }
  return Object.keys(set).length + gone.length;
}
