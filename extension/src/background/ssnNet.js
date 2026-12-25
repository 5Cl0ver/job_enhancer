// The last lines under every path (spec 092, widened by spec 093): no
// Social Security number leaves Job Catcher for the app, and none stays in
// Job Catcher's own storage. Always on, no switch.
//
// Each path already refuses one by itself (secrets.js: the box that holds
// one is a secret box, an answer that is one is a secret answer). These
// nets are for a path nobody listed:
//
// - guardFetch: every request to the app passes through here. A JSON body
//   is read whole: an answer-like entry that must never be kept is DROPPED
//   (whatever its fields are called: {question_text, answer}, {q, a},
//   {label, value}, a taught box), every other text is scrubbed, nine
//   digits standing alone included. The address is scrubbed too. A form or
//   a list of fields is read field by field. A body of raw bytes (a packed
//   saved page, a picture) cannot be read at all: it goes only to the two
//   places whose senders check it first, and is refused anywhere else;
// - purgeStorage: at every start and update, chrome.storage is read once
//   and any remembered value that is one is removed (an answer kept by an
//   older Job Catcher, a queued save, a review line);
// - guardStorage: the same check on every WRITE, so nothing waits for the
//   next start.
//
// PURE but for what is handed in: unit-tested in test/ssn-092.spec.js and
// test/ssn-093.spec.js.
import { REMOVED, hasSsnShape, isSsnValue, scrubDeep, scrubOut, scrubSsn } from "../autofill/classify/ssn.js";
import { fingerprintWords, namesASecret, neverKeep, neverKeepIn, secretAnswer } from "../autofill/classify/secrets.js";

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const filled = (v) => v != null && v !== "";

// The names an entry's question and its answer go by, on any path.
const ASKED = ["question_text", "question", "q", "wording", "label"];
const GIVEN = ["answer", "value", "a", "now", "shown_value", "val"];

/**
 * An entry on its way to the app that must never arrive: an asked-and-
 * answered pair whose answer is a Social Security number (nine digits count
 * unless the question clearly asks for a phone, a ZIP, pay), or whose
 * question asks for a secret; a taught box whose name says so. Never an
 * entry with no answer in it (a report may quote any question).
 */
function refusedEntry(v) {
  if (!isObj(v)) return false;
  const has = isObj(v.fingerprint);
  // A taught box: EVERY word its fingerprint keeps is read, each by its own
  // rule (the box's own words; its HTML names; its section).
  const fp = fingerprintWords(v.fingerprint);
  const asked = [...ASKED.map((k) => v[k]), ...fp.words, v.question_key].filter((w) => typeof w === "string" && w);
  const given = GIVEN.map((k) => v[k]).filter(filled);
  if (!given.length || (!asked.length && !has)) return false;
  return given.some((g) => neverKeepIn(g, { words: asked, names: fp.names, around: fp.around, hints: fp.hints }));
}

/** A JSON value with every refused entry taken out of its lists (the same value when there is none). */
function dropRefused(value, depth = 0) {
  if (value == null || typeof value !== "object" || depth > 40) return value;
  if (Array.isArray(value)) {
    let changed = false;
    const out = [];
    for (const item of value) {
      if (refusedEntry(item)) {
        changed = true;
        continue;
      }
      const got = dropRefused(item, depth + 1);
      if (got !== item) changed = true;
      out.push(got);
    }
    return changed ? out : value;
  }
  let changed = false;
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    const got = dropRefused(v, depth + 1);
    if (got !== v) changed = true;
    out[k] = got;
  }
  return changed ? out : value;
}

/**
 * A request body (JSON text) without any Social Security number: an
 * answer-like entry that must never be kept is DROPPED from its list (never
 * sent on as "[removed]"), and anywhere else the number is replaced. The
 * same text when there is none.
 */
export function scrubBody(body) {
  if (typeof body !== "string" || !MAYBE_ONE.test(body)) return body;
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    return scrubOut(body);
  }
  const kept = dropRefused(parsed);
  // The body itself is such an entry: its answer goes (the app refuses "[removed]").
  const clean = scrubDeep(kept, REMOVED, 0, true);
  let out = clean;
  if (isObj(out) && refusedEntry(out)) {
    out = { ...out };
    for (const k of GIVEN) if (filled(out[k])) out[k] = REMOVED;
  }
  return kept === parsed && out === parsed ? body : JSON.stringify(out);
}

// Worth parsing: two digits, a mask's marks, or a taught box (whose words
// alone can refuse it: a password box, a card's section) somewhere in the body.
const MAYBE_ONE = /\p{Nd}{2}|[xX*#•●]{3}|"fingerprint"\s*:/u;

/** A form's fields, each checked (a file is left as it is). The same form when nothing changed. */
function scrubForm(form, Form) {
  let changed = false;
  const out = new Form();
  for (const [name, value] of form.entries()) {
    if (typeof value !== "string") {
      out.append(name, value);
      continue;
    }
    const clean = neverKeep(value, name) ? "" : scrubOut(value);
    if (clean !== value) changed = true;
    out.append(name, clean);
  }
  return changed ? out : form;
}

const CHECKED_BYTES = /^\/v1\/(?:recordings|apply\/requests\/[^/?#]+\/photo|(?:admin\/)?bugs\/(?:report\/)?[^/?#]+\/shots)(?:[?#]|$)/;
const refusal = () => Promise.reject(new TypeError("Job Catcher did not send this: it could not be checked for a Social Security number."));
const isBytes = (b) => (typeof ArrayBuffer !== "undefined" && (b instanceof ArrayBuffer || ArrayBuffer.isView(b))) || (typeof Blob !== "undefined" && b instanceof Blob) || (typeof ReadableStream !== "undefined" && b instanceof ReadableStream);

/**
 * Wrap `scope.fetch` so every request to the app is checked.
 * @param {{fetch: Function}} scope  globalThis in the service worker
 * @param {string} apiBase  only requests to the app are touched (never the sign-in)
 */
export function guardFetch(scope, apiBase) {
  const real = scope.fetch;
  if (typeof real !== "function" || real.__jeNoSsn) return;
  const guarded = function (input, init) {
    try {
      const isRequest = isObj(input) && typeof input.url === "string" && typeof input.clone === "function";
      const url = typeof input === "string" ? input : String(input?.url || input || "");
      if (apiBase && url.startsWith(apiBase)) {
        // The address itself (an answer is never put there; a number never stays there).
        if (!isRequest) {
          const cleanUrl = scrubSsn(url);
          if (cleanUrl !== url) input = cleanUrl;
        }
        // A ready-made Request carries its body inside: read, checked, made again.
        if (isRequest && input.body != null && !(init && "body" in init)) {
          return input
            .clone()
            .text()
            .then((text) => real.call(scope, new scope.Request(input, { body: scrubBody(text), ...(init || {}) })));
        }
        const body = init?.body;
        if (typeof body === "string") {
          const clean = scrubBody(body);
          if (clean !== body) init = { ...init, body: clean };
        } else if (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams) {
          const text = String(body);
          const clean = scrubSsn(text);
          if (clean !== text) init = { ...init, body: clean, headers: { ...(init.headers || {}), "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" } };
        } else if (typeof FormData !== "undefined" && body instanceof FormData) {
          const clean = scrubForm(body, FormData);
          if (clean !== body) init = { ...init, body: clean };
        } else if (body != null && isBytes(body)) {
          // Bytes cannot be read here. They go only where their sender checks
          // them first: a saved page (scrubbed, then packed: recordPage.js)
          // and a page photo (private boxes hidden first: pagePhoto.js).
          if (!CHECKED_BYTES.test(url.slice(apiBase.length))) return refusal();
        }
      }
    } catch {
      // the check never stops a request it could read
    }
    return real.call(scope, input, init);
  };
  guarded.__jeNoSsn = true;
  scope.fetch = guarded;
}

// Sign-in state is never read as an answer.
const NOT_ANSWERS = /token|session|auth|jwt|refresh/i;

// Names Job Catcher gives its own bookkeeping: an id, a count, a time, a
// link. What sits under one is never an answer somebody typed.
const OWN_KEY = /(?:^|[_:.-])(?:id|ids|uuid|url|uri|href|link|src|path|slug|host|count|total|size|bytes|ms|ts|time|timestamp|at|version|ref|hash|token|key|seq|index|load|port|pid|rev|etag)$|[a-z](?:Id|Ids|At|Count|Seq|Index|Time|Ts|Ms|Url|Key|Hash|Version)$/;

/**
 * A plain remembered value that IS one (not longer text that mentions one).
 *
 * By its SHAPE, whatever it is stored under: three-two-four with any marks,
 * a masked one. The nine-plain-digits rule is for what somebody TYPED:
 * - an answer beside its question (`asked`): judged by the question;
 * - text under any other name: nine digits go, unless the name is one of
 *   Job Catcher's own bookkeeping names (OWN_KEY: "external_id", "tabId")
 *   or says a phone or a ZIP.
 * A NUMBER is never one by itself: numbers are Job Catcher's own ids,
 * counts and times. Chrome hands out tab ids up to about two billion, so
 * on many browsers every tab id is nine digits long; one thrown away here
 * lost Apply with Claude its tab (spec 093, second round). A number is
 * judged only as the answer of an asked-and-answered pair.
 * @param {*} v
 * @param {string[]|null} asked  the entry's own question(s) when v is its answer (may be empty: an answer nobody labelled)
 * @param {string} [key]  the name v is stored under (none: an item of a list)
 */
function wholly(v, asked = null, key = undefined) {
  if (asked) {
    if (typeof v === "number") return asked.length > 0 && neverKeep(v, asked);
    return typeof v === "string" && neverKeep(v, asked);
  }
  if (typeof v !== "string") return false;
  const text = v.trim();
  const clean = scrubSsn(text).trim();
  if (clean === REMOVED) return true;
  if (clean !== text) return false;
  // "phone": the shape rules only, never the nine-digit one.
  return isSsnValue(text, key === undefined || OWN_KEY.test(key) ? "phone" : key);
}

// Nine bare digits with no words beside them (a box the user typed in is
// remembered by where it is, not by its label): in what Job Catcher keeps
// about typed boxes, that is forgotten too.
const NINE_BARE = /^\D{0,3}(?:\d\D{0,3}){8}\d\D{0,3}$/;
const ZIP4 = /^\D{0,3}\d{5}[-.]\d{4}\D{0,3}$/;
const TYPED_BOXES = /^je_edits:/;
const nineBare = (v) => typeof v === "string" && NINE_BARE.test(v.trim()) && !ZIP4.test(v.trim());

/** An answer-like object that must never be kept: the whole entry goes. */
function answerLike(v) {
  if (!isObj(v)) return false;
  if (secretAnswer(v)) return true;
  // A review line, a focused box, a pick: {field: {label}, value}, {label, value}.
  const label = isObj(v.field) ? v.field.label || v.field.question : null;
  return typeof label === "string" && [v.value, v.shown_value, v.answer].some((x) => filled(x) && neverKeep(x, label));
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
  if (value == null || typeof value !== "object") return { value, changed: false };
  if (depth > 40) {
    const clean = scrubDeep(value);
    return { value: clean, changed: clean !== value };
  }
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
  // An entry that says what was asked: its answer is judged by that, not by
  // the name of the field it sits in ("answer").
  // (A review line, a focused box, a pick keep it as {field: {label}, value}.)
  const box = isObj(value.field) ? [value.field.label, value.field.question] : [];
  const asked = [...ASKED.map((a) => value[a]), ...box].filter((w) => typeof w === "string" && w);
  for (const [k, v] of Object.entries(value)) {
    // A key that names an ID outright ({ssn: ...}, {tax_id: ...}): its value goes.
    const idKey = named && (typeof v === "string" || typeof v === "number") && namesASecret(k) && /\d{4}/.test(String(v));
    if (hasSsnShape(k) || idKey || isAnswer(v) || wholly(v, GIVEN.includes(k) ? asked : null, named ? k : undefined)) {
      changed = true;
      continue;
    }
    const got = purgeValue(v, depth + 1, isAnswer, named);
    if (got.changed) changed = true;
    out[k] = got.value;
  }
  return { value: changed ? out : value, changed };
}

/** One stored key's value as it may be kept: {gone} when the whole key goes, {value, changed} otherwise. */
function cleanStored(key, value) {
  if (NOT_ANSWERS.test(key)) return { value, changed: false };
  if (wholly(value, null, key)) return { gone: true };
  let got = purgeValue(value);
  if (TYPED_BOXES.test(key) && isObj(got.value?.edits)) {
    const edits = Object.fromEntries(Object.entries(got.value.edits).filter(([, v]) => !nineBare(v)));
    if (Object.keys(edits).length !== Object.keys(got.value.edits).length) got = { value: { ...got.value, edits }, changed: true };
  }
  return got;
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
    const got = cleanStored(key, value);
    if (got.gone) gone.push(key);
    else if (got.changed) set[key] = got.value;
  }
  try {
    const write = area.set.__jeRaw || area.set;
    if (Object.keys(set).length) await write.call(area, set);
    if (gone.length && area.remove) await area.remove(gone);
  } catch {
    return 0;
  }
  return Object.keys(set).length + gone.length;
}

/**
 * Wrap a storage area's `set` so the same check runs on every write (spec
 * 093): a value that is one is not written, an entry that holds one is left
 * out of its list, and text that mentions one is written scrubbed.
 * @param {{set: Function}} area  chrome.storage.local (or .session)
 */
export function guardStorage(area) {
  const real = area?.set;
  if (typeof real !== "function" || real.__jeNoSsn) return;
  const guarded = function (items, ...rest) {
    let clean = items;
    try {
      if (isObj(items)) {
        clean = {};
        for (const [key, value] of Object.entries(items)) {
          const got = cleanStored(key, value);
          if (got.gone) continue;
          clean[key] = got.changed ? got.value : value;
        }
      }
    } catch {
      clean = items; // the check never stops a write it could not read
    }
    return real.call(area, clean, ...rest);
  };
  guarded.__jeNoSsn = true;
  guarded.__jeRaw = real;
  try {
    area.set = guarded;
  } catch {
    /* an area that cannot be wrapped keeps its start-up check */
  }
}
