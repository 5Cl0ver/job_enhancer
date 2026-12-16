// Spec 084 (research D25, contracts/api.md section 3): the match index Job
// Catcher fills exact wordings from at once, made ready to read.
// PURE (no chrome.*, no DOM): unit-tested in test/profile-match.spec.js
// against the server's own index (test/fixtures/match-index.json, kept
// current by backend/tests/test_profile_match_index_copy.py).
//
// The server sends plain JSON (lists, objects). `readIndex` turns the lists
// the local match looks things up in into Sets, once per index, and refuses
// an index it can't read (another version, a part missing): the local match
// then asks the server for every box, which is always safe.

export const INDEX_VERSION = 1;
export const CUSTOM_PREFIX = "custom.";

/** @type {WeakMap<object, object | null>} */
const READY = new WeakMap();

const isObject = (x) => !!x && typeof x === "object" && !Array.isArray(x);
const list = (x) => (Array.isArray(x) ? x : []);

/**
 * The index ready to read, or `null` when it isn't one this Job Catcher
 * knows. Cached per index object, so calling it per box costs nothing.
 * @param {unknown} raw the body of GET /v1/profile/match-index
 */
export function readIndex(raw) {
  if (!isObject(raw)) return null;
  if (READY.has(raw)) return READY.get(raw);
  const ready = build(raw);
  READY.set(raw, ready);
  return ready;
}

function build(raw) {
  const { wordings, fields, type_compat: tc, option_sets: os } = raw;
  if (raw.version !== INDEX_VERSION) return null;
  if (!isObject(wordings) || !isObject(fields) || !isObject(tc) || !isObject(os)) return null;
  const sets = Object.entries(isObject(os.sets) ? os.sets : {}).map(([name, s]) => ({
    name,
    share: Number(s?.share),
    min: Number(s?.min) || 0,
    labels: Array.isArray(s?.labels) ? new Set(s.labels) : null,
    starts: new Set(list(s?.labels_start)),
  }));
  return {
    wordings,
    fields,
    attest: new Set(list(raw.attest)),
    attestExcept: new Set(list(raw.attest_except)),
    types: isObject(tc.types) ? tc.types : {},
    typeFields: isObject(tc.fields) ? tc.fields : {},
    placeholders: new Set(list(os.placeholders)),
    decline: new Set(list(os.decline)),
    sets,
    veto: isObject(os.veto) ? os.veto : {},
    vetoFields: isObject(os.veto_fields) ? os.veto_fields : {},
  };
}

/**
 * The exact hit for a cleaned wording: `[field_key, layer]`, or `null`.
 * The server already put the highest layer on each wording (user, shared,
 * catalog, seed) and left out the links that read their field's opposite.
 */
export function wordingHit(ready, cleaned) {
  if (!cleaned || !Object.hasOwn(ready.wordings, cleaned)) return null;
  const hit = ready.wordings[cleaned];
  return Array.isArray(hit) && typeof hit[0] === "string" && typeof hit[1] === "string" ? hit : null;
}

/** A field's entry (type, reuse, sensitive, label, legacy keys), or `null`. */
export function fieldOf(ready, key) {
  return key && Object.hasOwn(ready.fields, key) && isObject(ready.fields[key]) ? ready.fields[key] : null;
}
