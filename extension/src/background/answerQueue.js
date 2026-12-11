// Answers waiting to reach the app (071 C-2). PURE (no chrome.* of its own:
// the storage and the save are handed in): unit-tested in
// test/answer-queue-071.spec.js.
//
// Learning is always automatic: every answer the user types or picks is kept
// the moment they move on — signed in or not, online or not. One the app
// can't take right now (signed out, offline, the server asleep) waits HERE,
// in chrome.storage.local, so it survives closing the tab and restarting the
// browser (the old per-tab list in chrome.storage.session, capped at 40,
// needed a "Remember" tap and was lost with the tab). Meanwhile it is merged
// into the copy autofill fills from, so the very next box asking the same
// question fills — even for someone with no account yet.
//
// One entry per question (its key): a newer answer replaces an older one.
// Sent on sign-in, when the browser is back online, on a timer, and when the
// panel opens (the background calls flush() at each of those).
//
// An entry remembers whose it is: `owner` is the account's email when it was
// given signed in, null when signed out. A signed-out answer goes to the
// first account that signs in on this browser; one account's waiting answers
// are never filled or sent for another account.

import { withoutSecrets } from "../autofill/classify/secrets.js";

/** Where the queue lives (chrome.storage.local: kept across browser restarts). */
export const QUEUE_KEY = "je_answer_queue";
/** The timer that tries again while answers wait (chrome.alarms). */
export const QUEUE_ALARM = "je-answer-queue";
/** How often the timer tries, in minutes. */
export const QUEUE_EVERY_MIN = 5;
/**
 * Only a guard on storage: one entry per question already keeps the queue
 * small. Far above any one person's distinct questions (never the old 40).
 */
export const QUEUE_MAX = 2000;

/** The fields of an answer the app keeps (anything else is dropped). */
const MORE = ["options", "widget", "host"];

/** One queued answer, cleaned: the fields the app takes, plus whose and when. */
function entryOf(a, owner, at) {
  const out = {
    question_key: String(a.question_key).slice(0, 500),
    question_text: String(a.question_text || a.question_key).slice(0, 500),
    answer: String(a.answer).slice(0, 4000),
    owner: owner || null,
    at,
  };
  for (const k of MORE) if (a[k] != null && a[k] !== "") out[k] = a[k];
  return out;
}

/** What the app is sent for an entry (never `owner` / `at`). */
export function toSave(e) {
  const out = { question_key: e.question_key, question_text: e.question_text, answer: e.answer };
  for (const k of MORE) if (e[k] != null) out[k] = e[k];
  return out;
}

/** May this account fill from / send this entry? Its own, or one given signed out. */
export const visibleTo = (e, owner) => e.owner == null || (!!owner && e.owner === owner);

/**
 * The copy autofill fills from, with the waiting answers on top: a waiting
 * answer is the user's newest, so it wins over the app's older one for the
 * same question. Pure: returns a new copy.
 * @param {object|null} copy  the held copy ({answers, …}) or null
 * @param {object[]} entries  the queue
 * @param {string|null} owner  the signed-in account's email, null signed out
 */
export function mergeQueued(copy, entries, owner) {
  // One per question, the newest (a signed-out answer and the account's own may both wait).
  const newest = new Map();
  for (const e of (entries || []).filter((x) => visibleTo(x, owner))) {
    const had = newest.get(e.question_key);
    if (!had || (e.at || 0) >= (had.at || 0)) newest.set(e.question_key, e);
  }
  const mine = [...newest.values()];
  const base = copy || {};
  if (!mine.length) return copy;
  const keys = new Set(newest.keys());
  const answers = [...withoutSecrets(base.answers).filter((a) => !keys.has(a.question_key)), ...withoutSecrets(mine.map(toSave))];
  return { ...base, answers };
}

/**
 * A copy for someone with no account (or signed out): only the answers they
 * gave on this browser, nothing else. Null when there are none (nothing to fill).
 */
export function signedOutCopy(entries) {
  const merged = mergeQueued({ profile: {}, email: "", answers: [], taught: [], history: null, years_experience: null }, entries, null);
  return merged?.answers?.length ? merged : null;
}

/**
 * @param {{
 *   storage: {get: (key: string) => Promise<object>, set: (items: object) => Promise<void>},
 *   save: (answers: object[]) => Promise<{saved?: number, error?: string, failed?: string[], partly?: boolean}>,
 *   now?: () => number,
 *   onChange?: () => void,
 * }} deps  `storage`: chrome.storage.local; `save`: the background's
 *   saveCustomAnswers (its reply shape); `onChange`: the queue changed (the
 *   panel's lists, the copy refresh).
 */
export function createAnswerQueue({ storage, save, now = Date.now, onChange = () => {} }) {
  // Every read-change-write in order: two answers given at once never lose one.
  let writes = Promise.resolve();
  let flushing = null;

  async function read() {
    const got = await storage.get(QUEUE_KEY).catch(() => ({}));
    const list = got?.[QUEUE_KEY];
    return Array.isArray(list) ? list : [];
  }

  function change(fn) {
    const run = writes
      .catch(() => {})
      .then(async () => {
        const list = await read();
        const out = await fn(list);
        const next = out.list.slice(-QUEUE_MAX);
        if (out.changed) {
          await storage.set({ [QUEUE_KEY]: next });
          try {
            onChange();
          } catch {}
        }
        return out.result;
      });
    writes = run;
    return run;
  }

  /**
   * Keep answers until the app has them. Newest wins per question; never a
   * secret (a code, a password), never an empty answer.
   * @param {object[]} answers  {question_key, question_text, answer, options?, widget?, host?}
   * @param {{owner?: string|null}} [opts]
   * @returns {Promise<number>} how many were queued
   */
  function add(answers, { owner = null } = {}) {
    const good = withoutSecrets(answers).filter((a) => a?.question_key && a.answer != null && String(a.answer).trim());
    if (!good.length) return Promise.resolve(0);
    return change((list) => {
      const at = now();
      const fresh = new Map();
      for (const a of good) fresh.set(String(a.question_key).slice(0, 500), entryOf(a, owner, at));
      // The same question from the same account (or signed out) is replaced; another account's stays its own.
      const kept = list.filter((e) => !(fresh.has(e.question_key) && (e.owner || null) === (owner || null)));
      return { list: [...kept, ...fresh.values()], changed: true, result: fresh.size };
    });
  }

  /** Every waiting answer this account may fill from (signed out: null). */
  async function pending(owner = null) {
    return (await read()).filter((e) => visibleTo(e, owner));
  }

  /** The held copy with the waiting answers merged (what a fill uses). */
  async function merged(copy, owner = null) {
    return mergeQueued(copy, await read(), owner);
  }

  /**
   * Take a waiting answer back (the card's Undo): it is never sent.
   * @returns {Promise<object|null>} the entry taken out, or null
   */
  function forget(questionKey, owner = null) {
    return change((list) => {
      const hit = list.find((e) => e.question_key === questionKey && visibleTo(e, owner));
      return hit ? { list: list.filter((e) => e !== hit), changed: true, result: hit } : { list, changed: false, result: null };
    });
  }

  /** Drop one account's waiting answers (it was removed from this browser). */
  function drop(owner) {
    if (!owner) return Promise.resolve(0);
    return change((list) => {
      const left = list.filter((e) => e.owner !== owner);
      return { list: left, changed: left.length !== list.length, result: list.length - left.length };
    });
  }

  /**
   * Send what waits to the app, for this account (null = signed out:
   * nothing is sent, all stays). What the app took leaves the queue — unless
   * a newer answer to that question came in meanwhile; a piece it refused
   * stays for the next try. One flush at a time.
   * @returns {Promise<{sent: number, left: number}>}
   */
  function flush(owner = null) {
    if (flushing) return flushing;
    flushing = (async () => {
      const mine = await pending(owner);
      if (!owner || !mine.length) return { sent: 0, left: mine.length };
      // One per question, the newest (an older one for the same question goes with it).
      const answers = mergeQueued({ answers: [] }, mine, owner).answers;
      const out = await save(answers).catch(() => ({ error: "unreachable" }));
      const failed = out?.error ? new Set(out.failed || mine.map((e) => e.question_key)) : new Set();
      const sentNow = mine.filter((e) => !failed.has(e.question_key));
      // Taken: gone from the queue, only as sent (a newer answer given meanwhile stays).
      const taken = new Set(sentNow.map((e) => `${e.question_key}\u0001${e.at}\u0001${e.owner || ""}`));
      const left = await change((list) => {
        const rest = list.filter((e) => !taken.has(`${e.question_key}\u0001${e.at}\u0001${e.owner || ""}`));
        return { list: rest, changed: rest.length !== list.length, result: rest.filter((e) => visibleTo(e, owner)).length };
      });
      return { sent: answers.filter((a) => !failed.has(a.question_key)).length, left };
    })().finally(() => {
      flushing = null;
    });
    return flushing;
  }

  return { add, pending, merged, forget, drop, flush, read };
}

/**
 * Keep the retry timer only while answers wait (chrome.alarms handed in).
 * @param {{get: Function, create: Function, clear: Function}|undefined} alarms
 * @param {number} waiting  how many answers wait
 */
export async function keepTimer(alarms, waiting) {
  if (!alarms) return;
  if (waiting > 0) {
    const have = await Promise.resolve(alarms.get(QUEUE_ALARM)).catch(() => null);
    if (!have) await alarms.create(QUEUE_ALARM, { delayInMinutes: QUEUE_EVERY_MIN, periodInMinutes: QUEUE_EVERY_MIN });
  } else await alarms.clear(QUEUE_ALARM);
}
