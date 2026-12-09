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
 *   now?: () => number,
 * }} deps
 *   owner: the account signed in now ("" when none). A record is only ever
 *   sent under the account that made it: another account's waits for its own.
 *   post: "sent" (kept by the server, or already there), "refused" (it will
 *   never take this one: dropped) or "later" (offline, asleep, signed out).
 */
export function createFillRecords({ store, post, install, jobFor = async () => null, owner = async () => "", now = Date.now }) {
  // One change at a time: frames reporting together never lose each other's record.
  let chain = Promise.resolve();
  const queued = (fn) => (chain = chain.catch(() => {}).then(fn));
  /** tab → {host, load, seq, index}: which step of the application a record is (kept while the worker lives). */
  const steps = new Map();
  /** Records already sent or refused (while the worker lives): a late copy is never sent again. The server keeps one per id anyway. */
  const done = new Set();

  function stepIndex(tabId, host, load, seq) {
    const at = steps.get(tabId);
    const key = `${load}:${seq}`;
    if (!at || at.host !== host) steps.set(tabId, { host, key, index: 0 });
    else if (at.key !== key) Object.assign(at, { key, index: Math.min(at.index + 1, 200) });
    return steps.get(tabId).index;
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
      const body = had
        ? { ...had.body, ...clean, step_index: had.body.step_index }
        : withInstall({ ...clean, step_index: stepIndex(tabId, clean.host, String(load), Number(seq) || 0) }, { ...(mine || {}), ...(job || {}) });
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
    steps.delete(tabId);
    return queued(async () => {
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
        const out = await post(r.body).catch(() => "later");
        if (out === "later") break;
        if (out === "sent") sent++;
        done.add(r.id);
        if (done.size > 500) done.clear();
        // Sent or refused for good: off the list (read again: a record may have come in meanwhile).
        await store.set((await store.get()).filter((x) => x.id !== r.id));
      }
      return sent;
    });
  }

  return { keep, tabDone, flush };
}
