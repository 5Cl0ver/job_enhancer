// Spec 084 (contracts/extension-messages.md section 5, contracts/api.md
// section 5, research D42): shadow mode measures the new matcher without
// changing anything. After today's fill is done and its result said, the
// boxes it saw are matched the new way (the local match, then ONE
// `resolveQuestions` with the AI off) and compared with what today's path
// read; one `matcherShadow` report per page goes to the background.
// Nothing is filled, saved or shown, and a failure is only logged.
// PURE (no chrome.*: the message to the background is handed in as `send`):
// unit-tested in test/profile-shadow-084.spec.js with a fake background.
//
// SECURITY: the report never holds a value. A box's wording (cleaned) is in
// it only where the two paths disagree, and never for a sensitive field on
// either side, a personal question (self-ID, legal, health, pay, a code, an
// agreement...) or one whose words or choices the app never sends
// (background/suggest.js `looksPersonal`, the app's `never_sent`). The
// legacy side is named by a profile key or meaning only, never the words of
// a kept answer's question.
import { looksPersonal } from "../../background/suggest.js";
import { personalQuestion } from "../session.js";
import { cleanQuestion } from "./clean.js";
import { fieldOf, readIndex } from "./matchIndex.js";
import { createResolveClient, recordKey } from "./resolveClient.js";

/** The most boxes a report holds (the server cuts to the same). */
export const SHADOW_MAX = 200;
const ID = /^[a-z][a-z0-9_]{0,59}$/;
/** The decisions a report names (data-model 1.1); the server's `unknown` reads as `fallback`. */
const DECISIONS = new Set(["fill", "check", "ask", "never", "fallback"]);
/** The new matcher leaves the box with these (no field it would fill). */
const LEAVES = new Set(["ask", "never", "fallback"]);

/**
 * Today's reading of a box as a report may name it (data-model 1.1): a
 * profile key or meaning id, `@m:<meaning>` (without the question's own
 * number), `site` for a company's kept answer, `taught`, `learned` for a
 * kept answer found by its question, or null when today's path left it.
 */
export function legacyWord(key) {
  if (key == null || key === "") return null;
  const k = String(key);
  if (k === "taught") return "taught";
  if (ID.test(k)) return k;
  if (k.startsWith("@") && ID.test(k.slice(1))) return k.slice(1);
  const m = /^@m:([a-z][a-z0-9_]{0,57})/.exec(k);
  if (m) return `@m:${m[1]}`;
  if (k.startsWith("site|")) return "site";
  return "learned";
}

/** May this box's cleaned wording be in a report at all (before agreement is looked at)? */
export function mayShare(field) {
  const q = String(field?.question || "");
  if (!q.trim()) return false;
  try {
    const options = (field.options || []).map((o) => (typeof o === "string" ? o : String(o?.label ?? "")));
    return !personalQuestion(field) && !looksPersonal(q, options);
  } catch {
    return false; // when unsure: never
  }
}

/** Does a cleaned wording hold a word (3+ letters) of the company's name? */
function namesCompany(cleaned, company) {
  const words = new Set(cleaned.split(" "));
  const name = String(company || "").toLowerCase().split(/[^a-z0-9]+/);
  return name.some((w) => w.length >= 3 && (words.has(w) || words.has(cleanQuestion(w))));
}

/**
 * One report row per box (data-model 1.1): no value, the wording only on a
 * disagreement about a field nobody counts as sensitive.
 * @param {{field: object, legacy: string|null}} seen  a box today's fill saw, and its reading
 * @param {{field_key?: string|null, decision: string, layer?: string|null, score?: number}} m  the new matcher's word
 * @param {ReturnType<typeof readIndex>} ready  the index, ready (null: none)
 * @param {Map<string, string>} byLegacy  legacy key → catalog field
 */
export function rowOf(seen, m, ready, byLegacy, company = null) {
  const legacy = legacyWord(seen.legacy);
  const key = typeof m.field_key === "string" && m.field_key ? m.field_key : null;
  const decision = DECISIONS.has(m.decision) ? m.decision : "fallback";
  const info = key && ready ? fieldOf(ready, key) : null;
  // Every legacy key of the field (contracts section 5 step 3): "Confirm
  // email" (`email_confirm`) and a start date's month agree too. An index
  // from before `legacy_keys` names only the first and the `not_` key.
  const keys = Array.isArray(info?.legacy_keys) && info.legacy_keys.length ? info.legacy_keys : [info?.legacy_key, info?.legacy_not_key].filter(Boolean);
  const leftNew = LEAVES.has(decision) || !key;
  const agree = legacy == null ? leftNew : !leftNew && keys.includes(legacy);
  // Either side's field sensitive (the legacy side by its catalog field): never the words.
  const legacyField = legacy && ready && byLegacy.has(legacy) ? fieldOf(ready, byLegacy.get(legacy)) : null;
  const sensitive = !!info?.sensitive || !!legacyField?.sensitive;
  let cleaned = !agree && !sensitive && mayShare(seen.field) ? cleanQuestion(seen.field.question) || null : null;
  // Never the page's company: a wording naming it is dropped whole (the
  // server keeps only its matcher's own words besides).
  if (cleaned && namesCompany(cleaned, company)) cleaned = null;
  return {
    kind: String(seen.field?.kind || "text").slice(0, 20),
    legacy,
    field_key: recordKey(key),
    decision,
    layer: typeof m.layer === "string" ? m.layer : null,
    score: Math.round((Number.isFinite(m.score) ? m.score : decision === "fallback" ? 0 : 1) * 100) / 100,
    agree,
    cleaned,
  };
}

/**
 * Shadow mode for one frame (contracts section 5), after today's fill.
 * @param {{
 *   seen: Array<{field: object, legacy: string|null}>,
 *   index: unknown, send: (msg: object) => Promise<any>,
 *   system?: string, host?: string, version?: string, company?: string|null,
 *   timeoutMs?: number, log?: (e: unknown) => void,
 * }} deps
 * @returns {Promise<object|null>} the report sent, or null (nothing to say, or a failure)
 */
export async function runShadow({ seen, index, send, system = "", host = "", version = "", company = null, timeoutMs, log = () => {} }) {
  try {
    const boxes = (seen || []).filter((s) => s?.field?.id && s.field.kind !== "file");
    if (!boxes.length) return null;
    // The same client as the new path, with the AI off: it fills nothing here.
    const client = createResolveClient({ send, index, site: host, system, company, ai: false, ...(timeoutMs ? { timeoutMs } : {}) });
    client.start(boxes.map((s) => s.field));
    await client.wait();
    const ready = readIndex(index);
    const byLegacy = new Map();
    for (const [key, f] of Object.entries(ready?.fields || {})) {
      if (f?.legacy_key && !byLegacy.has(f.legacy_key)) byLegacy.set(f.legacy_key, key);
      if (f?.legacy_not_key && !byLegacy.has(f.legacy_not_key)) byLegacy.set(f.legacy_not_key, key);
    }
    const rows = [];
    for (const s of boxes) {
      const got = client.matchOf(s.field.id);
      // A box the server didn't answer (a failed or late call) can't be compared: left out.
      if (!got?.match) continue;
      rows.push(rowOf(s, got.match, ready, byLegacy, company));
    }
    if (!rows.length) return null;
    const report = { system: String(system || "").slice(0, 24), host: "", extension_version: String(version || "").slice(0, 16), boxes: rows.slice(0, SHADOW_MAX) };
    await send({ type: "matcherShadow", report });
    return report;
  } catch (e) {
    log(e);
    return null;
  }
}
