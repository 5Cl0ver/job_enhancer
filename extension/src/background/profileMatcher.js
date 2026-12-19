// Spec 084 (contracts/extension-messages.md sections 3.1, 3.2 and 6): the
// background's part of the new path, used only when the user's matcher mode
// is not `off`. PURE (no chrome.* of its own: storage, fetch and the token
// are handed in): unit-tested in test/profile-background-084.spec.js.
//
// - `getMatchIndex()`: the user's match index (GET /v1/profile/match-index),
//   held in `je_match_index` with its ETag. Fetched again only when the
//   bundle's `matcher.index_etag` is not the one held (If-None-Match: an
//   unchanged index costs a 304). One fetch at a time: callers share it. A
//   new index clears `je_resolve_cache`.
// - `resolveQuestions(msg, job)`: the boxes the local match left go to
//   POST /v1/profile/resolve, in calls of 100, each stopped after 8 seconds.
//   What the server said is kept 24 hours in `je_resolve_cache` (at most
//   2,000, oldest dropped first), WITHOUT its answer: a hit is matched again
//   from the copy's `fields`, the same data. Kept per company (the strict
//   rules read it), and a `fallback` only for the AI state it was made
//   under (the bundle's `matcher.ai`): once the AI is on, it is asked again.
// - `sendShadow(report)`: shadow mode's one report per page (contracts 3.5)
//   goes to POST /v1/profile/matcher-shadow, once: no queue, no retry (a lost
//   report doesn't matter), only while the bundle says `shadow`, stopped
//   after 8 seconds. Only the keys of api.md section 5 leave (`shadowOut`).
// - `wipe()`: sign-out and another account: both keys go.
//
// SECURITY: neither key ever holds a profile value. The index holds the
// user's wordings and field keys (no answers, as the server sends it); the
// cache holds field keys, decisions, layers and scores only. Only the five
// attributes of contracts 3.2 are sent, each cut to 200 characters.

import { cleanQuestion } from "../autofill/profile/clean.js";

export const INDEX_KEY = "je_match_index";
export const CACHE_KEY = "je_resolve_cache";
/** A kept server answer is asked again after this. */
export const CACHE_MS = 24 * 3600_000;
export const CACHE_MAX = 2000;
/** The server's own limit on one resolve call. */
export const CALL_MAX = 100;
/** Each call's limit (the server's AI part stops at 5 s, so its answers arrive in time). */
export const RESOLVE_MS = 8000;
/** The only attributes sent, each cut to this. */
export const ATTR_KEYS = ["autocomplete", "type", "name", "id", "automation"];
export const ATTR_MAX = 200;
// What a question may carry (the server's own limits: api.md section 2).
const TEXT_MAX = 1000;
const OPTION_MAX = 200;
const OPTIONS_MAX = 200;
const SYSTEM = /^[a-z0-9_]{1,24}$/;
const KINDS = new Set(["text", "textarea", "editable", "select", "combobox", "radio", "buttons", "checkbox", "checkbox_list", "chips", "date", "month", "spin", "file"]);
// AI states that say the AI didn't get to answer this time: never kept, so it's asked again.
// (`refused`: the key was refused; the breaker closes within the hour.)
const NOT_YET = new Set(["busy", "cap", "timeout", "failed", "refused"]);
// What a kept server match holds (never `answer`).
const KEPT = ["field_key", "decision", "layer", "score", "transform", "runner_up", "ai", "sites_seen"];
/** A shadow report's limit (never awaited by a fill: a lost one doesn't matter). */
export const SHADOW_MS = 8000;
// The keys of a shadow report and of each box (api.md section 5): nothing else leaves.
const SHADOW_KEYS = ["system", "host", "extension_version"];
const SHADOW_BOX_KEYS = ["kind", "legacy", "field_key", "decision", "layer", "score", "agree", "cleaned"];
const SHADOW_MAX = 200;

const isObject = (x) => !!x && typeof x === "object" && !Array.isArray(x);
const cut = (v, n) => (typeof v === "string" ? v.slice(0, n) : null);

/** One question as it may leave this browser: the five attributes only, every string cut. */
export function questionOut(q, { site = null, system = null } = {}) {
  const attrs = {};
  for (const k of ATTR_KEYS) {
    const v = cut(q?.attrs?.[k], ATTR_MAX);
    if (v) attrs[k] = v;
  }
  const options = (Array.isArray(q?.options) ? q.options : [])
    .map((o) => cut(typeof o === "string" ? o : o?.label, OPTION_MAX))
    .filter((o) => o != null)
    .slice(0, OPTIONS_MAX);
  return {
    id: String(q?.id ?? "").slice(0, 80),
    text: String(q?.text ?? "").slice(0, TEXT_MAX),
    options,
    ...(site ? { site: String(site).slice(0, 255) } : {}),
    kind: KINDS.has(q?.kind) ? q.kind : "text",
    attrs,
    ...(system && SYSTEM.test(system) ? { system } : {}),
  };
}

/**
 * A shadow report as it may leave this browser: the listed keys only, each
 * box cut to its listed keys, at most 200 boxes; null when there is nothing
 * to send. (profile/shadow.js builds it so; this is the last check.)
 */
export function shadowOut(report) {
  if (!isObject(report) || !Array.isArray(report.boxes)) return null;
  const boxes = report.boxes
    .filter(isObject)
    .slice(0, SHADOW_MAX)
    .map((b) => Object.fromEntries(SHADOW_BOX_KEYS.map((k) => [k, b[k] ?? null])));
  if (!boxes.length) return null;
  const out = Object.fromEntries(SHADOW_KEYS.map((k) => [k, typeof report[k] === "string" ? report[k] : ""]));
  return { ...out, boxes };
}

/**
 * The cache key of data-model section 6: SHA-1 of the cleaned wording, the
 * kind, the sorted cleaned options, the hiring system and the attributes,
 * and the page's company (lowercased; "" when none): the server's strict
 * rules read it, so another company's page is asked again.
 * @returns {Promise<string>} 40 hex characters
 */
export async function cacheKeyOf(q, company = null) {
  const options = q.options.map((o) => cleanQuestion(o)).sort();
  const attrs = ATTR_KEYS.map((k) => q.attrs[k] || "");
  const firm = String(company || "").replace(/\s+/g, " ").trim().toLowerCase();
  const text = [cleanQuestion(q.text), q.kind, options.join("\u0001"), q.system || "", attrs.join("\u0001"), firm].join("\u0000");
  const bytes = await globalThis.crypto.subtle.digest("SHA-1", new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * @param {{
 *   api: string,
 *   token: () => Promise<string|null>,
 *   fetch: (url: string, opts?: object) => Promise<Response>,
 *   storage: {get: (key: string) => Promise<object>, set: (items: object) => Promise<void>, remove: (keys: string|string[]) => Promise<void>},
 *   matcher: () => Promise<{mode?: string, index_etag?: string|null, ai?: string}|null>,
 *   now?: () => number,
 * }} deps  `fetch`: a plain fetch (resolve has its own 8 s limit; the
 *   index may use the waking fetch); `matcher`: the bundle's `matcher`
 *   part as the held copy says it.
 */
export function createProfileMatcher({ api, token, fetch, storage, matcher, now = () => Date.now() }) {
  let indexing = null;
  // Bumped by wipe(): a fetch that started before a sign-out never writes back.
  let generation = 0;
  // Every read-change-write of the cache in order (two frames at once).
  let cacheWrites = Promise.resolve();

  const read = async (key) => (await storage.get(key).catch(() => ({})))?.[key] ?? null;

  /** The index, as `{ok: true, index}` or `{ok: false, why}`. */
  async function getMatchIndex() {
    const m = await matcher().catch(() => null);
    if (!m || m.mode == null || m.mode === "off") return { ok: false, why: "off" };
    const held = await read(INDEX_KEY);
    if (held?.index && held.etag && held.etag === m.index_etag) return { ok: true, index: held.index };
    if (indexing) return indexing;
    const gen = generation;
    const run = (async () => {
      const t = await token();
      if (!t) return { ok: false, why: "signed_out" };
      const headers = { Authorization: `Bearer ${t}`, ...(held?.etag ? { "If-None-Match": held.etag } : {}) };
      const res = await fetch(`${api}/v1/profile/match-index`, { headers }).catch(() => null);
      if (gen !== generation) return { ok: false, why: "signed_out" };
      if (res?.status === 304 && held?.index) {
        // Unchanged: the held one is current (the bundle may say an older ETag's quotes differently).
        await storage.set({ [INDEX_KEY]: { etag: res.headers?.get?.("ETag") || held.etag, index: held.index } });
        return { ok: true, index: held.index };
      }
      if (!res?.ok) return { ok: false, why: res?.status === 401 ? "signed_out" : "offline" };
      const index = await res.json().catch(() => null);
      if (!isObject(index) || gen !== generation) return { ok: false, why: "offline" };
      const etag = res.headers?.get?.("ETag") || m.index_etag || null;
      await storage.set({ [INDEX_KEY]: { etag, index } });
      // The user's wordings changed: what the server said before may not hold.
      await storage.remove(CACHE_KEY).catch(() => {});
      return { ok: true, index };
    })()
      .catch(() => ({ ok: false, why: "offline" }))
      .finally(() => {
        if (indexing === run) indexing = null;
      });
    indexing = run;
    return run;
  }

  /**
   * The held server answers, for this index only: `{etag, entries}`. Kept
   * with the index ETag they were made under, so a new index (even one not
   * fetched yet) never reads the old answers.
   */
  async function cacheFor(etag) {
    const c = await read(CACHE_KEY);
    if (!isObject(c) || c.etag !== (etag || null) || !isObject(c.entries)) return { etag: etag || null, entries: {} };
    return c;
  }

  /** Keep these answers (no `answer` part), dropping old ones and the oldest past 2,000. */
  function keep(etag, fresh) {
    if (!Object.keys(fresh).length) return Promise.resolve();
    const gen = generation;
    const run = cacheWrites
      .catch(() => {})
      .then(async () => {
        if (gen !== generation) return;
        const c = await cacheFor(etag);
        const t = now();
        const all = { ...c.entries, ...fresh };
        const live = Object.entries(all)
          .filter(([, e]) => t - (e.at || 0) < CACHE_MS)
          .sort((a, b) => (a[1].at || 0) - (b[1].at || 0))
          .slice(-CACHE_MAX);
        await storage.set({ [CACHE_KEY]: { etag: etag || null, entries: Object.fromEntries(live) } });
      });
    cacheWrites = run;
    return run;
  }

  /** One call to the server, stopped after 8 seconds. */
  async function call(t, body) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), RESOLVE_MS);
    try {
      const res = await fetch(`${api}/v1/profile/resolve`, {
        method: "POST",
        headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: ctl.signal,
      });
      if (!res.ok) return { why: "error" };
      const out = await res.json().catch(() => null);
      return Array.isArray(out?.matches) ? { matches: out.matches, ai: typeof out.ai === "string" ? out.ai : "off" } : { why: "error" };
    } catch (e) {
      return { why: ctl.signal.aborted ? "timeout" : "offline" };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * The server's matches for the boxes the local match left.
   * @param {{questions?: object[], ai?: boolean, system?: string, site?: string, company?: string|null}} msg  the frame's message (contracts 3.2)
   * @param {{saved_job_id?: string|null, company_key?: string|null}} [job]  the tab's saved job, as the background knows it
   * @returns {Promise<{ok: true, matches: object[], ai: string, why?: string} | {ok: false, why: string}>}
   *   `why` beside `ok: true`: some calls failed; their boxes are simply missing (the legacy layer takes them).
   */
  async function resolveQuestions(msg, job = {}) {
    const site = typeof msg?.site === "string" ? msg.site : null;
    const system = typeof msg?.system === "string" ? msg.system : null;
    const questions = (Array.isArray(msg?.questions) ? msg.questions : []).map((q) => questionOut(q, { site, system })).filter((q) => q.id);
    if (!questions.length) return { ok: true, matches: [], ai: "off" };
    const m = await matcher().catch(() => null);
    const etag = m?.index_etag || null;
    const aiOn = m?.ai === "on";
    const company = typeof msg?.company === "string" && msg.company.trim() ? msg.company.trim().slice(0, 200) : null;
    const gen = generation;
    const cache = await cacheFor(etag);
    const t0 = now();
    const keys = await Promise.all(questions.map((q) => cacheKeyOf(q, company)));
    const matches = [];
    const misses = [];
    questions.forEach((q, i) => {
      const hit = cache.entries[keys[i]];
      // A `fallback` kept while the AI was off is asked again once it is on (and the other way round).
      const stale = hit?.decision === "fallback" && !!hit.ai_on !== aiOn;
      if (hit && !stale && t0 - (hit.at || 0) < CACHE_MS) {
        const out = { id: q.id, answer: null, cached: true };
        for (const k of KEPT) out[k] = hit[k] ?? null;
        matches.push(out);
      } else misses.push(i);
    });
    if (!misses.length) return { ok: true, matches, ai: "cache" };
    const t = await token();
    if (!t) return matches.length ? { ok: true, matches, ai: "off", why: "offline" } : { ok: false, why: "offline" };
    const ai = msg?.ai !== false;
    const companyKey = typeof job?.company_key === "string" && job.company_key.trim() ? job.company_key.trim().toLowerCase().slice(0, 255) : company ? company.toLowerCase().slice(0, 255) : null;
    const savedJob = typeof job?.saved_job_id === "string" && /^[0-9a-f-]{36}$/i.test(job.saved_job_id) ? job.saved_job_id : null;
    const calls = [];
    for (let i = 0; i < misses.length; i += CALL_MAX) calls.push(misses.slice(i, i + CALL_MAX));
    const got = await Promise.all(
      calls.map((idx) =>
        call(t, {
          questions: idx.map((i) => questions[i]),
          company,
          saved_job_id: savedJob,
          company_key: companyKey,
          ai,
        }).then((out) => ({ idx, out })),
      ),
    );
    if (gen !== generation) return { ok: false, why: "offline" };
    const fresh = {};
    const at = now();
    const ids = new Map(questions.map((q, i) => [q.id, i]));
    let why = "";
    let aiState = "off";
    for (const { idx, out } of got) {
      if (!out.matches) {
        why ||= out.why;
        continue;
      }
      if (out.ai !== "off") aiState = out.ai;
      const asked = new Set(idx);
      for (const mt of out.matches) {
        const i = ids.get(mt?.id);
        if (i == null || !asked.has(i)) continue; // only what this call asked
        matches.push({ ...mt, id: questions[i].id });
        // A box the AI didn't get to this time, or one asked without it (shadow): asked again next time.
        if (NOT_YET.has(mt.ai) || (!ai && mt.decision === "fallback")) continue;
        const e = { at, ...(mt.decision === "fallback" ? { ai_on: aiOn } : {}) };
        for (const k of KEPT) e[k] = mt[k] ?? null;
        fresh[keys[i]] = e;
      }
    }
    await keep(etag, fresh).catch(() => {});
    if (!matches.length && why) return { ok: false, why };
    return { ok: true, matches, ai: aiState, ...(why ? { why } : {}) };
  }

  /**
   * One shadow report to the app (contracts 3.5), only while the user's mode
   * is `shadow`. Posted once: a refusal or a failure is said, never queued or
   * tried again.
   * @returns {Promise<{ok: true, sent: boolean, why?: string}>}
   */
  async function sendShadow(report) {
    const body = shadowOut(report);
    if (!body) return { ok: true, sent: false, why: "empty" };
    const m = await matcher().catch(() => null);
    if (m?.mode !== "shadow") return { ok: true, sent: false, why: "not_shadow" };
    const t = await token();
    if (!t) return { ok: true, sent: false, why: "signed_out" };
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), SHADOW_MS);
    try {
      const res = await fetch(`${api}/v1/profile/matcher-shadow`, {
        method: "POST",
        headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: ctl.signal,
      });
      return res?.ok ? { ok: true, sent: true } : { ok: true, sent: false, why: "error" };
    } catch {
      return { ok: true, sent: false, why: ctl.signal.aborted ? "timeout" : "offline" };
    } finally {
      clearTimeout(timer);
    }
  }

  /** Signed out, or another account: the index and the server's answers go. */
  async function wipe() {
    generation++;
    indexing = null;
    await storage.remove([INDEX_KEY, CACHE_KEY]);
  }

  return { getMatchIndex, resolveQuestions, sendShadow, wipe };
}
