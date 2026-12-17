// Shared know-how, held by this browser (spec 085-D). PURE (no chrome.* of
// its own: fetch and storage are handed in): unit-tested in
// test/know-how-085d.spec.js. Modelled on fillRules.js, kept apart from the
// rule map on purpose: an installed Job Catcher refuses a rule map with any
// key it doesn't know, so the hints never ride in it.
//
// - Asked for with the rule map (the same 6-hour alarm) and when the browser
//   starts; the ETag is sent back, so an unchanged answer costs a 304.
// - An answer that fails the checks (autofill/knowHow.js) never replaces the
//   last good one.
// - Off (the owner's switch, off by default): nothing held, no hint used.
// - Never fetched (first run, offline): no hints, every box starts at rung 1.

import { validateKnowHow } from "../autofill/knowHow.js";

/** Where the held hints live (chrome.storage.local). */
export const KNOW_HOW_KEY = "je_fill_know_how";

/**
 * @param {{api: string, fetch: typeof fetch, storage: {get: Function, set: Function}, now?: () => number}} deps
 */
export function createFillKnowHow({ api, fetch, storage, now = () => Date.now() }) {
  let inFlight = null;
  const held = async () => (await storage.get(KNOW_HOW_KEY))?.[KNOW_HOW_KEY] || null;
  const keep = (value) => storage.set({ [KNOW_HOW_KEY]: value });

  /** Ask the app (an unchanged answer is a 304). Returns what happened. */
  function refresh() {
    if (inFlight) return inFlight;
    inFlight = (async () => {
      const had = await held();
      const headers = had?.etag ? { "If-None-Match": had.etag } : {};
      let res;
      try {
        res = await fetch(`${api}/v1/fill-rules/know-how`, { headers, cache: "no-store" });
      } catch {
        return "offline";
      }
      if (res.status === 304 && had) {
        await keep({ ...had, fetched_at: now() });
        return "unchanged";
      }
      if (!res.ok) return "error";
      const v = validateKnowHow(await res.json().catch(() => null));
      if (!v.ok) return "invalid"; // the last good one stays
      await keep({ etag: res.headers?.get?.("ETag") || "", fetched_at: now(), enabled: v.enabled, hints: v.hints });
      return v.enabled ? "fresh" : "off";
    })().finally(() => {
      inFlight = null;
    });
    return inFlight;
  }

  /** The hints a fill uses now (an empty list when off or never fetched). */
  async function current() {
    const had = await held();
    return had?.enabled ? validateKnowHow({ enabled: true, hints: had.hints || [] }).hints : [];
  }

  return { refresh, current };
}
