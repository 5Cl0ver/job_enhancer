// Spec 084 (contracts/extension-messages.md sections 1 and 2, research D25,
// D51, D52): the new path's decisions for one frame's fill, used only when
// the user's matcher mode is `on`. PURE (no chrome.*: the message to the
// background is handed in as `send`): unit-tested in
// test/profile-resolve-084.spec.js with a fake background.
//
// `createResolveClient(...)` gives the fill (session.js `fillKnown`) one
// object:
// - `start(fields)`: the local match (profile/match.js) for each box, at
//   once; every box it leaves goes in ONE `resolveQuestions` message to the
//   background, which answers within its 8 second limit. Called with the
//   boxes of each look at the page (a box the page shows later gets its own).
// - `decide(field, copy, legacy)`: the decision for a box, in the shape
//   today's `resolve()` gives (`{values, source, key}` or `{skip, key}`), or
//   `PENDING` while the server hasn't answered for it: the fill comes back
//   for it after `wait()`. So the exact hits (name, email, phone) fill as
//   fast as today, and the rest when the server answers.
// - `wait()`: every server answer asked for so far is in (or failed).
//
// Per box (contracts section 2 step 4): `fill` and `check` → the value from
// the career profile (values.js), handed to the kept `gate()` keyed by the
// field's legacy key (D51); `ask` → `unsure_match`, with the two fields to
// choose from; `never` → `never_fill`; `unknown` → `new_question`;
// `fallback`, a failed or timed-out call, a box the server didn't answer,
// or a field this index doesn't describe → today's path (`legacy()`, D52),
// recorded with the layer `legacy`.
//
// Every decision carries `fieldKey` (a catalog key, `custom` for the user's
// own fields, or null) and `matchLayer` for the fill record (data-model
// 1.2). Never a value, a label or the question in either.
import { gate } from "../classify/precedence.js";
import { matchLocal } from "./match.js";
import { CUSTOM_PREFIX, fieldOf, readIndex } from "./matchIndex.js";
import { profileDecision } from "./values.js";

/** The decision a box gets while the server hasn't answered for it yet. */
export const PENDING = Object.freeze({ pending: true });
/** The frame's own guard on a resolve message (the background stops each call at 8 s). */
export const WAIT_MS = 9000;
/** "Filled. Please check" (contracts section 4): a `check` match is filled and listed to check. */
export const CHECK_NOTE = "Filled. Please check";
// The attributes the server reads (contracts 3.2), from the box itself.
const ATTRS = { autocomplete: "autocomplete", type: "type", name: "name", id: "id", automation: "data-automation-id" };

/**
 * Which path a fill takes (contracts section 1): `on` (the new path),
 * `shadow` (today's, then a comparison, T029) or `off` (today's) — anything
 * this Job Catcher doesn't know is `off`.
 */
export function matcherMode(copy) {
  const mode = copy?.matcher?.mode;
  return mode === "on" || mode === "shadow" ? mode : "off";
}

/** The box as the local match and the server read it: its question, kind and choices. */
export function boxOf(field) {
  return {
    question: String(field?.question || ""),
    kind: String(field?.kind || "text"),
    options: (field?.options || []).map((o) => (typeof o === "string" ? o : String(o?.label ?? ""))),
    hints: field?.hints || {},
  };
}

/** The five attributes of a box, as the page has them (the background cuts them). */
export function attrsOf(field) {
  const out = {};
  const el = field?.el;
  for (const [k, attr] of Object.entries(ATTRS)) {
    const v = typeof el?.getAttribute === "function" ? el.getAttribute(attr) : null;
    if (v) out[k] = String(v);
  }
  return out;
}

/** A catalog key as the fill record may name it: the user's own fields are only `custom` (D44). */
export const recordKey = (key) => (!key ? null : String(key).startsWith(CUSTOM_PREFIX) ? "custom" : String(key));

/**
 * The job's own answer for a field (data-model 5): an entry of the bundle's
 * `job_fields` for the saved job open in the tab, else for its company.
 */
export function jobEntry(copy, key) {
  const company = String(copy?.company || "").trim().toLowerCase();
  const list = Array.isArray(copy?.job_fields) ? copy.job_fields : [];
  return (
    list.find((e) => e?.field_key === key && !!copy?.savedJobId && e.saved_job_id === copy.savedJobId) ||
    list.find((e) => e?.field_key === key && !!company && String(e.company_key || "").toLowerCase() === company) ||
    null
  );
}

/**
 * @param {{
 *   send: (msg: object) => Promise<any>,
 *   index: unknown,
 *   site?: string, system?: string, company?: string|null, ai?: boolean,
 *   timeoutMs?: number,
 * }} deps  `send`: the frame's message to the background (null on failure);
 *   `index`: the match index (`getMatchIndex`), or null when it couldn't be had.
 */
export function createResolveClient({ send, index, site = "", system = "", company = null, ai = true, timeoutMs = WAIT_MS }) {
  const ready = readIndex(index);
  /** box id → {match} (local or the server's) or {failed: true} */
  const known = new Map();
  /** box ids asked of the server, not answered yet */
  const asking = new Set();
  /** Boxes the fill asked about that no `start` saw: asked at the next `wait()`. */
  const late = new Map();
  const calls = [];
  // Legacy key → catalog field, to name the field a legacy-layer fill was (D52).
  const byLegacy = new Map();
  for (const [key, f] of Object.entries(ready?.fields || {})) {
    if (f?.legacy_key && !byLegacy.has(f.legacy_key)) byLegacy.set(f.legacy_key, key);
    if (f?.legacy_not_key && !byLegacy.has(f.legacy_not_key)) byLegacy.set(f.legacy_not_key, key);
  }

  function ask(fields) {
    if (!fields.length) return;
    for (const f of fields) asking.add(f.id);
    const questions = fields.map((f) => {
      const b = boxOf(f);
      return { id: f.id, text: b.question, options: b.options, kind: b.kind, attrs: attrsOf(f) };
    });
    let timer;
    const guard = new Promise((r) => {
      timer = setTimeout(() => r({ ok: false, why: "timeout" }), timeoutMs);
    });
    const asked = Promise.resolve(send({ type: "resolveQuestions", ai, system, site, company: company || null, questions })).catch(() => null);
    const call = Promise.race([asked, guard]).then((res) => {
      clearTimeout(timer);
      const got = new Map((res?.ok && Array.isArray(res.matches) ? res.matches : []).map((m) => [m?.id, m]));
      for (const f of fields) {
        // Answered only once: a later answer never replaces what the fill already used.
        if (!asking.has(f.id)) continue;
        asking.delete(f.id);
        const m = got.get(f.id);
        known.set(f.id, m && typeof m.decision === "string" ? { match: m } : { failed: true });
      }
    });
    calls.push(call);
  }

  /** The local match for each box at once; the rest go to the server in one message. */
  function start(fields) {
    const rest = [];
    for (const f of fields || []) {
      if (!f?.id || known.has(f.id) || asking.has(f.id)) continue;
      const m = ready ? matchLocal(boxOf(f), index) : null;
      if (m) known.set(f.id, { match: { ...m, local: true } });
      else rest.push(f);
    }
    ask(rest);
  }

  /** Every answer asked for so far is in (a box the fill met that no start saw is asked now). */
  async function wait() {
    if (late.size) {
      const fields = [...late.values()];
      late.clear();
      ask(fields);
    }
    await Promise.all(calls.slice());
  }

  /** Today's path for this box (D52), recorded as the layer `legacy`. */
  function legacyLayer(legacy) {
    const d = legacy();
    if (!d) return d;
    return { ...d, fieldKey: d.key && byLegacy.has(d.key) ? recordKey(byLegacy.get(d.key)) : null, matchLayer: "legacy" };
  }

  /**
   * The decision for one box.
   * @param {object} field  the scanned box
   * @param {object} copy   the fill's copy (`values` from `profileValues`, `fields`, `job_fields`, `needs_confirm`, `company`, `savedJobId`, `pay`)
   * @param {() => object} legacy  today's `resolve(field, copy)`
   */
  function decide(field, copy, legacy) {
    const k = known.get(field.id);
    if (!k) {
      if (!asking.has(field.id)) late.set(field.id, field);
      return PENDING;
    }
    if (k.failed) return legacyLayer(legacy);
    const m = k.match;
    const key = typeof m.field_key === "string" ? m.field_key : null;
    const info = key && ready ? fieldOf(ready, key) : null;
    const tag = { fieldKey: recordKey(key), matchLayer: m.layer || null };
    switch (m.decision) {
      case "never":
        return { skip: "never_fill", key, ...tag };
      case "unknown":
        return { skip: "new_question", ...tag, fieldKey: null };
      case "ask": {
        const choices = [key, m.runner_up]
          .filter((x, i, all) => typeof x === "string" && x && all.indexOf(x) === i)
          .map((x) => ({ field_key: x, label: String(fieldOf(ready, x)?.label || x).slice(0, 120) }));
        return { skip: "unsure_match", key, choices, ...tag };
      }
      case "fill":
      case "check": {
        // A field this index doesn't describe can't be formatted: today's path.
        if (!info) return legacyLayer(legacy);
        const entry = m.answer || copy?.fields?.[key] || jobEntry(copy, key);
        const pd = profileDecision({ field_key: key, transform: m.transform || null }, info, entry, boxOf(field), copy || {});
        if (pd.skip) return { ...pd, ...tag };
        const d = gate(field, copy || {}, pd);
        if (!d || d.skip) return { ...(d || { skip: "unknown" }), ...tag };
        return { ...d, ...tag, ...(m.decision === "check" ? { check: CHECK_NOTE } : {}) };
      }
      default:
        // `fallback`, and anything this Job Catcher doesn't know: today's path.
        return legacyLayer(legacy);
    }
  }

  return { start, decide, wait, PENDING };
}
