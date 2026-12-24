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
import { REMOVED, hasSsnShape, isSsnValue, scrubDeep, scrubSsn } from "../autofill/classify/ssn.js";
import { secretAnswer } from "../autofill/classify/secrets.js";

/** A request body (JSON text) with every SSN-shaped value replaced; the same text when there is none. */
export function scrubBody(body) {
  if (typeof body !== "string" || !hasSsnShape(body)) return body;
  try {
    return JSON.stringify(scrubDeep(JSON.parse(body)));
  } catch {
    return scrubSsn(body);
  }
}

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

/** An answer-like object whose answer is one: the whole entry goes. */
const answerLike = (v) => !!v && typeof v === "object" && !Array.isArray(v) && secretAnswer(v);

/**
 * A stored value without any Social Security number: an answer-like entry
 * that holds one is dropped, a plain remembered value that is one is
 * dropped with its key, and one inside longer text is replaced.
 * @returns {{value: *, changed: boolean}}
 */
export function purgeValue(value, depth = 0) {
  if (typeof value === "string") {
    const clean = scrubSsn(value);
    return { value: clean, changed: clean !== value };
  }
  if (value == null || typeof value !== "object" || depth > 12) return { value, changed: false };
  let changed = false;
  if (Array.isArray(value)) {
    const out = [];
    for (const item of value) {
      if (answerLike(item) || wholly(item)) {
        changed = true;
        continue;
      }
      const got = purgeValue(item, depth + 1);
      if (got.changed) changed = true;
      out.push(got.value);
    }
    return { value: changed ? out : value, changed };
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (hasSsnShape(k) || answerLike(v) || wholly(v, k)) {
      changed = true;
      continue;
    }
    const got = purgeValue(v, depth + 1);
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
    const got = purgeValue(value);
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
