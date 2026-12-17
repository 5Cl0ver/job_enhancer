// Fill records on their way to the app (spec 060, US2). Each fill's record
// is kept here from the moment the page's re-check is done, updated while
// its step is still on show (a box the user changes becomes "changed by
// you"), and sent ONCE when the step is left — so one request says what
// really happened, with no later correction to send. Offline, signed out or
// with the server asleep it waits in chrome.storage.local and goes later.
//
// Why "send when the step is left" and not "send, then correct": one request
// per record means the server never holds a half-true record, a retry can
// never apply a correction twice, and there is no second endpoint to keep
// safe. A record whose step is never seen to end (the tab crashed) is sent
// as it last was after HOLD_MS.
//
// Records hold ids and counts only (autofill/fillRecord.js). The storage and
// the sender are passed in, so this is unit-tested without Chrome
// (test/fill-record-060.spec.js).
import { cleanRecord, withInstall } from "../autofill/fillRecord.js";

export const QUEUE_KEY = "je_fill_records";
/** At most this many wait; the oldest go first. */
export const QUEUE_MAX = 50;
/** A record never said to be done is sent as it last was after this long. */
export const HOLD_MS = 20 * 60_000;

/**
 * @param {{
 *   store: {get: () => Promise<object[]>, set: (list: object[]) => Promise<void>},
 *   post: (body: object) => Promise<"sent"|"refused"|"later">,
 *   install: () => Promise<{install_id: string, version: string}>,
 *   jobFor?: (tabId: number) => Promise<{saved_job_id: string|null, job_confidence: string}|null>,
 *   owner?: () => Promise<string>,
 *   sharing?: () => Promise<boolean>,
 *   steps?: {get: (tabId: number) => Promise<object|null>, set: (tabId: number, v: object) => Promise<void>, remove: (tabId: number) => Promise<void>},
 *   now?: () => number,
 * }} deps
 *   steps: where each tab's step count is kept (chrome.storage.session, so
 *   it survives the worker sleeping); in memory when not given (tests).
 *   owner: the account signed in now ("" when none). A record is only ever
 *   sent under the account that made it: another account's waits for its own.
 *   sharing: whether the user shares now (Settings, "Help others fill
 *   faster": the switch shared meaning votes obey). Asked when a record is
 *   made and again when it goes: the record says `shared: true` only when
 *   both said yes, and only such records ever feed what everyone learns
 *   (085-D shared know-how). Not given, or failing: false.
 *   post: "sent" (kept by the server, or already there), "refused" (it will
 *   never take this one: dropped) or "later" (offline, asleep, signed out).
 */
export function createFillRecords({ store, post, install, jobFor = async () => null, owner = async () => "", sharing = async () => false, steps = memorySteps(), now = Date.now }) {
  const shares = async () => (await sharing().catch(() => false)) === true;
  // One change at a time: frames reporting together never lose each other's record.
  let chain = Promise.resolve();
  const queued = (fn) => (chain = chain.catch(() => {}).then(fn));
  /** Records already sent or refused (while the worker lives): a late copy is never sent again. The server keeps one per id anyway. */
  const done = new Set();

  /**
   * The step the tab's page (its top frame) is on, said by that frame when
   * it loads and each time its step changes: every frame's record of that
   * step counts as the one step.
   */
  function topStep(tabId, { load = "", seq = 0 } = {}) {
    return queued(async () => {
      const at = (await steps.get(tabId)) || {};
      await steps.set(tabId, { ...at, top: `${load}:${Number(seq) || 0}` });
    });
  }

  /**
   * Which step of the application a record is: 0 for the first step filled
   * on a site in this tab, one more for each later step. A step is the
   * page's own (the top frame's), so a form in a frame and the page around
   * it are one step, and a second press on a step keeps its number. A frame
   * whose page never said its step counts by its own.
   */
  async function stepIndex(tabId, host, own) {
    const at = (await steps.get(tabId)) || {};
    const key = at.top || own;
    let index = 0;
    if (at.host === host && at.key !== undefined) index = at.key === key ? at.index : Math.min(at.index + 1, 200);
    await steps.set(tabId, { ...at, host, key, index });
    return index;
  }

  /**
   * A frame's record: new, or the same one with what changed since. `final`:
   * its step was left, so it's sent now.
   */
  function keep(tabId, frameId, { record, final = false, load = "", seq = 0 }) {
    return queued(async () => {
      const clean = cleanRecord(record);
      if (!clean || done.has(clean.client_record_id)) return false;
      const list = await store.get();
      const had = list.find((r) => r.id === clean.client_record_id);
      if (had?.final) return false; // done is done: a late copy changes nothing
      const mine = had ? null : await install().catch(() => null);
      const job = had ? null : await jobFor(tabId).catch(() => null);
      const made = had ? null : withInstall({ ...clean, step_index: await stepIndex(tabId, clean.host, `${load}:${Number(seq) || 0}`) }, { ...(mine || {}), ...(job || {}) });
      // Shared when made (085-D)? Kept from the first time: a later copy never turns it on.
      const body = had ? { ...had.body, ...clean, step_index: had.body.step_index } : made && { ...made, shared: await shares() };
      if (!body) return false;
      const next = list.filter((r) => r.id !== clean.client_record_id);
      const who = had ? had.who || "" : await owner().catch(() => "");
      next.push({ id: clean.client_record_id, tabId, frameId, at: had?.at || now(), final: !!final, who, body });
      await store.set(next.slice(-QUEUE_MAX));
      return true;
    }).then((kept) => {
      if (kept && final) flush().catch(() => {});
      return kept;
    });
  }

  /** The tab closed (or left for another page): its records are done. */
  function tabDone(tabId) {
    return queued(async () => {
      await steps.remove(tabId);
      const list = await store.get();
      if (!list.some((r) => r.tabId === tabId && !r.final)) return false;
      await store.set(list.map((r) => (r.tabId === tabId ? { ...r, final: true } : r)));
      return true;
    }).then((any) => (any ? flush() : 0));
  }

  /**
   * Send what's ready (done, or held long enough), oldest first. Stops at
   * the first "later": the rest wait for the next try. Returns how many went.
   */
  function flush() {
    return queued(async () => {
      let sent = 0;
      const me = await owner().catch(() => "");
      for (const r of await store.get()) {
        if (!r.final && now() - r.at < HOLD_MS) continue;
        // Made under another account: never sent under this one.
        if ((r.who || "") !== me) continue;
        // Shared when made AND now: turned off meanwhile, it's not (085-D).
        const out = await post({ ...r.body, shared: r.body.shared === true && (await shares()) }).catch(() => "later");
        if (out === "later") {
          // Not now (offline, asleep, a server error): it goes to the back
          // of the line, so one record that keeps failing never holds the
          // others up — and this try ends here.
          const rest = (await store.get()).filter((x) => x.id !== r.id);
          await store.set([...rest, r]);
          break;
        }
        if (out === "sent") sent++;
        done.add(r.id);
        if (done.size > 500) done.clear();
        // Sent or refused for good: off the list (read again: a record may have come in meanwhile).
        await store.set((await store.get()).filter((x) => x.id !== r.id));
      }
      return sent;
    });
  }

  return { keep, topStep, tabDone, flush };
}

/** Step counts kept in memory (tests; the background keeps them in chrome.storage.session). */
function memorySteps() {
  const map = new Map();
  return {
    get: async (tabId) => map.get(tabId) || null,
    set: async (tabId, v) => void map.set(tabId, v),
    remove: async (tabId) => void map.delete(tabId),
  };
}
