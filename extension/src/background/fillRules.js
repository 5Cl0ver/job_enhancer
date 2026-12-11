// The shared rule map, held by this browser (072 D1). PURE (no chrome.* of
// its own: fetch and storage are handed in): unit-tested in
// test/fill-rules-072.spec.js.
//
// - Asked for every 6 hours (an alarm), when the browser starts, and when the
//   autofill bundle (checked about once a minute) says the map changed: its
//   ETag is not the one held. The ETag is sent back (If-None-Match), so an
//   unchanged map costs a 304.
// - A map that fails the checks (rulesSchema.js) never replaces the last good
//   one. A newer schema than this Job Catcher knows is ignored the same way.
// - Turned off by the owner (`enabled: false`, in the map or the bundle):
//   nothing held fills — not even the map shipped inside Job Catcher.
// - Never fetched yet (first run, offline): the map shipped inside Job
//   Catcher (backend/app/services/fill_rules/rules.json at build time).

import { validateRuleMap } from "../autofill/rulesSchema.js";

/** Where the held map lives (chrome.storage.local). */
export const RULES_KEY = "je_fill_rules";
/** The timer that asks again. */
export const RULES_ALARM = "je-fill-rules";
export const RULES_EVERY_MIN = 360;

/**
 * @param {{api: string, fetch: typeof fetch, storage: {get: Function, set: Function}, defaults?: object|null, now?: () => number}} deps
 */
export function createFillRules({ api, fetch, storage, defaults = null, now = () => Date.now() }) {
  let inFlight = null;
  const shipped = (() => {
    const v = defaults ? validateRuleMap(defaults) : { ok: false };
    return v.ok && v.map.enabled ? v.map : null;
  })();

  const held = async () => (await storage.get(RULES_KEY))?.[RULES_KEY] || null;
  const keep = (value) => storage.set({ [RULES_KEY]: value });

  /** Ask the app for the map (an unchanged one answers 304). Returns what happened. */
  function refresh() {
    if (inFlight) return inFlight;
    inFlight = (async () => {
      const had = await held();
      const headers = had?.etag ? { "If-None-Match": had.etag } : {};
      let res;
      try {
        // no-store: never the browser's own copy (a switched-off map shows at
        // once); the ETag held here still makes an unchanged map a 304.
        res = await fetch(`${api}/v1/fill-rules`, { headers, cache: "no-store" });
      } catch {
        return "offline";
      }
      if (res.status === 304 && had) {
        await keep({ ...had, fetched_at: now() });
        return "unchanged";
      }
      if (!res.ok) return "error";
      const body = await res.json().catch(() => null);
      const etag = res.headers?.get?.("ETag") || "";
      if (body && body.enabled === false) {
        // Off: forget the rules, keep the ETag (the next ask is a 304).
        await keep({ etag, fetched_at: now(), off: true, map: null });
        return "off";
      }
      const v = validateRuleMap(body);
      if (!v.ok) return "invalid"; // the last good map stays
      await keep({ etag, fetched_at: now(), off: false, map: v.map });
      return "fresh";
    })().finally(() => {
      inFlight = null;
    });
    return inFlight;
  }

  /**
   * The bundle's word on the map ({etag, enabled}): off forgets it at once;
   * a different ETag asks again.
   */
  async function onBundle(part) {
    if (!part || typeof part !== "object") return "none";
    const had = await held();
    if (part.enabled === false) {
      if (!had?.off) await keep({ etag: typeof part.etag === "string" ? part.etag : "", fetched_at: now(), off: true, map: null });
      return "off";
    }
    // A weak ETag (W/"…", a compressing proxy) is the same map.
    const strong = (e) => String(e || "").replace(/^W\//, "");
    if (typeof part.etag === "string" && part.etag && strong(part.etag) !== strong(had?.etag)) return refresh();
    return "same";
  }

  /** The map a fill uses now: the held one, else the one shipped; null when off. */
  async function current() {
    const had = await held();
    if (had?.off) return null;
    if (had?.map) return had.map;
    return shipped;
  }

  return { refresh, onBundle, current };
}
