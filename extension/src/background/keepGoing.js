// "Keep going" (spec 085 B2), the background's part: the tab's run, kept in
// chrome.storage.session (`je_going:<tabId>`) so it survives the page loads
// of sites that load each step afresh (Taleo, iCIMS). A content script asks
// before it decides (`state`) and claims each press (`press`): each step is
// pressed at most once and at most MAX_STEPS in a run (autofill/keepGoing.js
// claimStep). Nothing is pressed unless the user chose "the whole
// application" (`je_step_mode: "whole"` in chrome.storage.sync, or the old
// `je_keep_going: true`; autofill/stepMode.js), on an Apply for me or Apply
// with Claude run (spec 045: Job Catcher never presses there), when keep
// filling isn't on for this application, or while a press is filling the tab.
// The run holds hashed step keys and counts only: never a page's words.
//
// One page at a time (085, the owner's 2026-12-16 request; the default
// choice, autofill/stepMode.js): the panel's "Next page" is the user's own
// press, so it needs neither the switch nor keep filling. `page` says whether
// the button may show (never on an Apply for me / Apply with Claude run) and
// what the tab's other frames still have for the user. A press is marked for
// the tab (`je_next:<tabId>`, markNext) so a step that loads as a new page
// (Taleo, iCIMS) is filled once it loads (`loaded`), in the same application
// only and within NEXT_MS.
//
// Deps handed in (unit-testable); wired in background.entry.js.
import { claimStep, runState } from "../autofill/keepGoing.js";

const goingKey = (tabId) => `je_going:${tabId}`;
const nextKey = (tabId) => `je_next:${tabId}`;
/** A Next page press's next page must load within this long to be filled by it. */
export const NEXT_MS = 30_000;

/**
 * @param {{
 *   storage: {get: Function, set: Function, remove: Function},  chrome.storage.session
 *   setting: () => Promise<boolean>,          the user chose the whole application (stepMode.js)
 *   inRun: () => Promise<boolean>,            an Apply for me / Apply with Claude run is open
 *   keepFilling: (tab) => Promise<boolean>,   keep filling is on for this tab's application
 *   application: (tab) => Promise<object>,    the tab's application (applicationIn)
 *   sameApplication: (a, b) => boolean,
 *   pressing: (tabId) => boolean,             a Fill press is filling the tab now
 *   frames: (tabId) => Promise<Record<string, object>>, each frame's last session report
 *   now?: () => number,
 * }} deps
 */
export function createKeepGoing(deps) {
  const now = deps.now || Date.now;
  let writes = Promise.resolve();

  /** Why nothing may be pressed in this tab now, or "" when it may. */
  async function blocked(tab) {
    if (!tab || tab.id == null) return "no_tab";
    if (!(await deps.setting().catch(() => false))) return "off";
    if (await deps.inRun().catch(() => true)) return "run";
    if (!(await deps.keepFilling(tab).catch(() => false))) return "keep_off";
    return "";
  }

  /** What the tab's OTHER frames still have for the user (iCIMS: the form in a frame, the page around it). */
  async function otherNeeds(tabId, frameId) {
    const frames = (await deps.frames(tabId).catch(() => null)) || {};
    let n = 0;
    for (const [id, s] of Object.entries(frames)) {
      if (Number(id) === frameId || !s) continue;
      const len = (x) => (Array.isArray(x) ? x.length : 0);
      n += len(s.need_you) + len(s.check) + len(s.suggestions) + (s.typing || 0);
    }
    return n;
  }

  async function read(tab) {
    const key = goingKey(tab.id);
    const { [key]: held = null } = await deps.storage.get(key);
    const here = await deps.application(tab);
    const same = !!held?.app && deps.sameApplication(held.app, here);
    return { key, held, here, same };
  }

  /**
   * One message from a page (`{type: "keepGoing", op, step}`).
   * `state`: may this frame decide (and the run so far); `press`: claim a
   * press on `step`; `reset`: the user's own Autofill press starts a new run.
   */
  async function handle(msg, sender) {
    const tab = sender?.tab;
    const frameId = sender?.frameId ?? 0;
    const step = typeof msg?.step === "string" ? msg.step.slice(0, 40) : "";
    if (msg?.op === "reset") {
      if (tab?.id != null) await deps.storage.remove(goingKey(tab.id)).catch(() => {});
      return { ok: true };
    }
    if (msg?.op === "page") {
      // One page at a time: the user's own press. Only an Apply for me / Claude run stops it.
      if (!tab || tab.id == null) return { ok: false, blocked: "no_tab" };
      if (await deps.inRun().catch(() => true)) return { ok: false, blocked: "run" };
      return { ok: true, otherNeeds: await otherNeeds(tab.id, frameId), pressing: !!deps.pressing(tab.id) };
    }
    if (msg?.op === "loaded") {
      // A page just loaded: was it brought by a Next page press (then it fills, once)?
      if (!tab || tab.id == null) return { ok: false };
      const key = nextKey(tab.id);
      const { [key]: mark = null } = await deps.storage.get(key);
      if (!mark) return { ok: true, next: false };
      await deps.storage.remove(key);
      const fresh = now() - (mark.at || 0) < NEXT_MS;
      const same = fresh && !!mark.app && deps.sameApplication(mark.app, await deps.application(tab));
      return { ok: true, next: same && !(await deps.inRun().catch(() => true)) };
    }
    const why = await blocked(tab);
    if (why) return { ok: false, blocked: why };
    if (msg?.op === "state") {
      const { held, same } = await read(tab);
      const at = runState(held, { same, step, now: now() });
      return { ok: true, ...at, pressing: !!deps.pressing(tab.id), otherNeeds: await otherNeeds(tab.id, frameId) };
    }
    if (msg?.op === "press") {
      if (!step) return { ok: false, stop: "unsure" };
      if (deps.pressing(tab.id)) return { ok: false, stop: "unsure" };
      if ((await otherNeeds(tab.id, frameId)) > 0) return { ok: false, stop: "needs_you" };
      // One claim at a time per worker: two frames never both press.
      const claim = (writes = writes.catch(() => {}).then(async () => {
        const { key, held, here, same } = await read(tab);
        const r = claimStep(held, { same, step, now: now() });
        if (r.ok) await deps.storage.set({ [key]: { ...r.held, app: here } });
        return { ok: r.ok, steps: r.steps, ...(r.stop ? { stop: r.stop } : {}) };
      }));
      return claim;
    }
    return { ok: false };
  }

  /** A Next page press on this tab: the page it may load is filled once (see `loaded`). */
  async function markNext(tab) {
    if (!tab || tab.id == null) return;
    await deps.storage.set({ [nextKey(tab.id)]: { at: now(), app: await deps.application(tab) } });
  }

  /** The press moved the page in place, or didn't move it: nothing waits for a load. */
  async function clearNext(tabId) {
    if (tabId != null) await deps.storage.remove(nextKey(tabId)).catch(() => {});
  }

  return { handle, markNext, clearNext };
}
