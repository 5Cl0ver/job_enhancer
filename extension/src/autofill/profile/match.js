// Spec 084 (research D25, contracts/extension-messages.md section 2 step 2):
// the local match. Job Catcher fills an exact wording at once, from the match
// index, before the server answers; every other box goes to the server, the
// one authority on matching.
// PURE (no chrome.*, no DOM): unit-tested in test/profile-match.spec.js
// against the server's vectors (backend/tests/data/match_vectors.json): an
// exact layer gives the same field and decision as the Python matcher
// (backend/app/profile/matcher.py, data-model 2.3 steps 0 to 3, 9 and 10),
// and every other case gives `null`.
//
// `null` is always safe: it only means "ask the server". So whenever this
// copy can't be sure it says what the server would (a check box that may be
// a statement, a field the index doesn't list, a custom field the user is
// only offered), it steps aside.
import { cleanQuestion } from "./clean.js";
import { CUSTOM_PREFIX, fieldOf, readIndex, wordingHit } from "./matchIndex.js";

/**
 * Step 1: the known option sets the box's choices make, once placeholders
 * and decline labels are dropped (Python's `matcher.option_sets`).
 * @param {Array<string | {label?: string}>} options
 * @param {ReturnType<typeof readIndex>} ready
 * @returns {string[]}
 */
export function optionSets(options, ready) {
  const cleaned = (options || [])
    .map((o) => cleanQuestion(typeof o === "string" ? o : o?.label))
    .filter((c) => c && !ready.placeholders.has(c) && !ready.decline.has(c));
  if (!cleaned.length) return [];
  const found = [];
  for (const s of ready.sets) {
    if (cleaned.length < s.min) continue;
    const share = s.labels
      ? cleaned.filter((c) => s.labels.has(c)).length / cleaned.length
      : cleaned.filter((c) => s.starts.has(c.split(" ")[0])).length / cleaned.length;
    if (share >= s.share) found.push(s.name);
  }
  return found;
}

/**
 * Step 2: can the field live in this box, with these choices? A `never`
 * field skips the check (it is matched so it is never filled); a custom
 * field always fits.
 */
export function fits(key, kind, sets, ready) {
  const f = fieldOf(ready, key);
  if (key.startsWith(CUSTOM_PREFIX) || f?.reuse === "never") return true;
  if (!f) return false;
  const kinds = Object.hasOwn(ready.typeFields, key) ? ready.typeFields[key] : ready.types[f.type];
  if (!Array.isArray(kinds) || !kinds.includes(kind)) return false;
  const veto = ready.veto[f.type] || [];
  const vetoField = ready.vetoFields[key] || [];
  return !sets.some((s) => veto.includes(s) || vetoField.includes(s));
}

/**
 * The local match for one scanned box.
 * @param {{question?: string, kind?: string, options?: Array<string | {label?: string}>}} box
 * @param {unknown} index the match index (raw from the server, or already read)
 * @returns {{field_key: string, layer: string, decision: "fill" | "never"} | null}
 *   `null`: ask the server.
 */
export function matchLocal(box, index) {
  const ready = readIndex(index);
  if (!ready || !box) return null;
  const kind = String(box.kind || "text");
  const cleaned = cleanQuestion(box.question);
  const hit = wordingHit(ready, cleaned);
  if (!hit) return null; // no exact wording: the later layers are the server's
  const [key, layer] = hit;
  const f = fieldOf(ready, key);
  if (!f) return null; // a field this index doesn't list: the server knows

  // Step 0 (D50): a check box that certifies, confirms or agrees is the
  // user's statement to make. The server decides it (it needs the pattern
  // rules), unless the exact hit is one of the exceptions (text messages).
  if (kind === "checkbox" && cleaned.split(" ").some((w) => ready.attest.has(w)) && !ready.attestExcept.has(key)) {
    return null;
  }
  if (!fits(key, kind, optionSets(box.options, ready), ready)) return null;

  // Steps 9 and 10 for a lone exact candidate (score 0.96 to 1.00): a never
  // field is never filled; an `offer` field is only offered (the server's
  // `ask`); anything else, sensitive ones too (an exact layer is a strong
  // one), fills.
  if (f.reuse === "never") return { field_key: key, layer, decision: "never" };
  if (f.reuse === "offer") return null;
  return { field_key: key, layer, decision: "fill" };
}
