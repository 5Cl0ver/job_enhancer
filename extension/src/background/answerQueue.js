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
// One entry per question (its key): a newer answer replaces an older one,
// and a newer answer the app took (saved straight away) drops the older
// waiting one (`settle`), so an old answer never beats a newer one.
//
// Whose it is (`owner`): the account's email when it was given with an
// account on this browser (signed in, or only offline / its sign-in expired),
// null when given signed out. An account's answers fill and are sent only
// for that account. Answers given signed out ("ownerless") fill only while
// signed out, and are never sent by themselves: after a sign-in the panel
// asks once whether to add them to that account (`adopt`) or not (`drop`).
// Signing out drops the account's waiting answers and the ownerless ones.
//
// A profile answer (074 C: the LinkedIn, the website typed signed out) waits
// here too, under "profile:<key>" with its value: it fills the profile's box
// on the next application, and on "Add" goes to the profile (`saveProfile`),
// never to the answers.
//
// The career profile's own saves (084 contracts 3.4) wait here too, by key:
// "field:<field_key>" (an answer for a named field: PUT
// /v1/profile/fields/{key}), "wording:<cleaned>" (a kept fill's wording to
// link: POST /v1/profile/wordings) and "form:<cleaned>" (a question no field
// covers: batched into POST /v1/profile/form-answers, 50 a call). They are
// never merged into the answers a fill uses (they aren't the old answers),
// and one the app refuses for good (SECRET, JUNK, BAD_VALUE, ...) is dropped,
// never tried again.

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
/** New questions per POST /v1/profile/form-answers (the app's own limit, 084). */
export const FORM_BATCH = 50;
/** The app's own limit on a question's key. */
export const KEY_MAX = 255;

/** The fields of an answer the app keeps (anything else is dropped). The last five are the career profile's (084). */
const MORE = ["options", "widget", "host", "field_key", "linked_by", "kind", "company_key", "saved_job_id"];
/** A profile answer's key: "profile:linkedin_url" (074 C). */
export const PROFILE_PREFIX = "profile:";

const keyOf = (k) => String(k).slice(0, KEY_MAX);
/** The career profile's saves (084 contracts 3.4). */
export const FIELD_PREFIX = "field:";
export const WORDING_PREFIX = "wording:";
export const FORM_PREFIX = "form:";
/** Which of the career profile's saves an entry (or a key) is: "field", "wording", "form", or "" (an answer, a profile answer). */
export function saveKindOf(e) {
  const k = String(typeof e === "string" ? e : e?.question_key || "");
  if (k.startsWith(FIELD_PREFIX)) return "field";
  if (k.startsWith(WORDING_PREFIX)) return "wording";
  if (k.startsWith(FORM_PREFIX)) return "form";
  return "";
}
/** A value the career profile keeps (text, a number, yes/no, a list, a pay or a place), at most 4,000 characters of it. */
function keptValue(v) {
  if (v == null || v === "") return undefined;
  if (!["string", "number", "boolean", "object"].includes(typeof v)) return undefined;
  try {
    const json = JSON.stringify(v);
    return json && json.length <= 4000 ? JSON.parse(json) : undefined;
  } catch {
    return undefined;
  }
}
/** A value's words, for the panel's list of answers given signed out. */
const textOf = (v) => (Array.isArray(v) ? v.join(", ") : v && typeof v === "object" ? String(v.text ?? v.amount ?? v.value ?? "") : String(v ?? ""));

/** The profile field a waiting entry is for, or "" for an answer. */
export const profileKeyOf = (e) => (String(e?.question_key || "").startsWith(PROFILE_PREFIX) ? e.question_key.slice(PROFILE_PREFIX.length) : "");
/** A profile entry's value as the profile takes it (a yes/no is true/false, pay a number). */
const profileValueOf = (e) => (e.value !== undefined ? e.value : e.answer);

/** One queued answer, cleaned: the fields the app takes, plus whose and when. */
function entryOf(a, owner, at) {
  const kind = saveKindOf(a);
  const value = kind === "field" || kind === "form" ? keptValue(a.value) : undefined;
  const out = {
    question_key: keyOf(a.question_key),
    question_text: String(a.question_text || a.question_key).slice(0, 500),
    answer: String(kind === "wording" ? "" : value !== undefined && a.answer == null ? textOf(value) : a.answer).slice(0, 4000),
    owner: owner || null,
    at,
  };
  for (const k of MORE) if (a[k] != null && a[k] !== "") out[k] = a[k];
  // A career profile save keeps its value as the profile takes it (084).
  if (value !== undefined) out.value = value;
  // A profile answer keeps its value as the profile takes it (true, 85000).
  if (profileKeyOf(out) && ["string", "number", "boolean"].includes(typeof a.value)) out.value = a.value;
  return out;
}

/** What the app is sent for an entry (never `owner` / `at`). */
export function toSave(e) {
  const out = { question_key: e.question_key, question_text: e.question_text, answer: e.answer };
  for (const k of MORE) if (e[k] != null) out[k] = e[k];
  return out;
}

/**
 * May this be filled from / sent for this account? Signed in (or with a
 * last-known account): only that account's own. Signed out: only the
 * answers given signed out.
 */
export const visibleTo = (e, owner) => (owner ? e.owner === owner : e.owner == null);

/** The newest entry per question among those this account may use. */
function newestOf(entries, owner) {
  const newest = new Map();
  for (const e of (entries || []).filter((x) => visibleTo(x, owner))) {
    const had = newest.get(e.question_key);
    if (!had || (e.at || 0) >= (had.at || 0)) newest.set(e.question_key, e);
  }
  return newest;
}

/** When the app's answer was last changed (ms), or 0 when it doesn't say. */
const savedAt = (a) => {
  const t = Date.parse(a?.updated_at || "");
  return Number.isFinite(t) ? t : 0;
};

/**
 * The copy autofill fills from, with the waiting answers on top: a waiting
 * answer is newer than the app's for the same question — unless the app's
 * says it was changed after it (another computer, the app itself). Pure:
 * returns a new copy.
 * @param {object|null} copy  the held copy ({answers, …}) or null
 * @param {object[]} entries  the queue
 * @param {string|null} owner  the account's email, null signed out
 */
export function mergeQueued(copy, entries, owner) {
  const base = copy || {};
  const held = new Map(withoutSecrets(base.answers).map((a) => [a.question_key, a]));
  const newest = [...newestOf(entries, owner).values()];
  // A waiting profile answer fills the profile's box only where the profile has none (074 C).
  const profile = { ...(base.profile || {}) };
  let profiled = 0;
  for (const e of newest) {
    const k = profileKeyOf(e);
    if (k && (profile[k] == null || profile[k] === "")) {
      profile[k] = profileValueOf(e);
      profiled++;
    }
  }
  const mine = newest.filter((e) => !profileKeyOf(e) && !saveKindOf(e) && !(savedAt(held.get(e.question_key)) > (e.at || 0)));
  if (!mine.length && !profiled) return copy;
  const keys = new Set(mine.map((e) => e.question_key));
  const answers = [...withoutSecrets(base.answers).filter((a) => !keys.has(a.question_key)), ...withoutSecrets(mine.map(toSave))];
  return { ...base, answers, ...(profiled ? { profile } : {}) };
}

/**
 * A copy with no account (signed out, or the sign-in expired): only the
 * answers this browser may use for `owner` (null: the ones given signed
 * out), nothing else. Null when there are none (nothing to fill).
 */
export function signedOutCopy(entries, owner = null) {
  const merged = mergeQueued({ profile: {}, email: "", answers: [], taught: [], history: null, years_experience: null }, entries, owner);
  return merged?.answers?.length || Object.keys(merged?.profile || {}).length ? merged : null;
}

/**
 * Whose answers are given now, from what this browser holds: the account's
 * email (lower case) while its session is still here — signed in, or only
 * offline / its token expired with a refresh still held — else null
 * (signed out, or the session was revoked: a dead session never owns
 * anything, so its answers never fill or go to another account).
 * @param {{je_email?: string, je_token?: string, je_refresh?: string}} held  chrome.storage.local's
 */
export function ownerFrom(held) {
  const email = String(held?.je_email || "").toLowerCase();
  return email && (held?.je_token || held?.je_refresh) ? email : null;
}

/** How many answers were given signed out (the panel's "Add them to this account?"). */
export function ownerlessCount(entries) {
  // (A wording to link holds no answer: never counted as one.)
  return new Set((entries || []).filter((e) => e.owner == null && saveKindOf(e) !== "wording").map((e) => e.question_key)).size;
}

/**
 * The answers given signed out, as the panel's card names them (074 C):
 * the newest per question, oldest first — {question_text, answer, profile}.
 * `profile` (079 A): it goes to the profile on "Add" (a LinkedIn, a website).
 */
export function ownerlessList(entries) {
  return [...newestOf(entries, null).values()]
    .filter((e) => saveKindOf(e) !== "wording")
    .sort((a, b) => (a.at || 0) - (b.at || 0))
    .map((e) => ({ question_text: String(e.question_text || e.question_key).slice(0, 200), answer: String(e.answer).slice(0, 200), profile: !!profileKeyOf(e) }));
}

/**
 * @param {{
 *   storage: {get: (key: string) => Promise<object>, set: (items: object) => Promise<void>},
 *   save: (answers: object[]) => Promise<{saved?: number, error?: string, failed?: string[], refused?: string[], partly?: boolean}>,
 *   saveProfile?: (fields: object) => Promise<{ok?: boolean, error?: string}>,
 *   profileSaves?: {
 *     field: (fieldKey: string, body: object) => Promise<{ok?: boolean, refused?: boolean, error?: string}>,
 *     wording: (body: object) => Promise<{ok?: boolean, refused?: boolean, error?: string}>,
 *     forms: (body: object) => Promise<{results?: Array<{n: number, error?: string}>, error?: string}>,
 *   },
 *   now?: () => number,
 *   onChange?: () => void,
 * }} deps  `storage`: chrome.storage.local; `save`: the background's
 *   saveCustomAnswers (its reply shape: `failed` stay for the next try,
 *   `refused` the app will never take); `saveProfile`: the background's
 *   saveProfileFields (074 C: the profile answers); `profileSaves`: the
 *   career profile's three calls (084; `refused`: the app will never take
 *   it); `onChange`: the queue changed.
 */
export function createAnswerQueue({ storage, save, saveProfile = null, profileSaves = null, now = Date.now, onChange = () => {} }) {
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

  /** Remove the entries `hit` says, and say what was taken. */
  const without = (hit) => (list) => {
    const gone = list.filter(hit);
    return { list: list.filter((e) => !hit(e)), changed: gone.length > 0, result: gone };
  };

  /**
   * Keep answers until the app has them. Newest wins per question; never a
   * secret (a code, a password), never an empty answer.
   * @param {object[]} answers  {question_key, question_text, answer, options?, widget?, host?}
   * @param {{owner?: string|null}} [opts]
   * @returns {Promise<number>} how many were queued
   */
  function add(answers, { owner = null } = {}) {
    const good = withoutSecrets(answers).filter((a) => a?.question_key && fit(a));
    if (!good.length) return Promise.resolve(0);
    return change((list) => {
      const at = now();
      const fresh = new Map();
      for (const a of good) fresh.set(keyOf(a.question_key), entryOf(a, owner, at));
      // The same question from the same account (or signed out) is replaced; another account's stays its own.
      const kept = list.filter((e) => !(fresh.has(e.question_key) && (e.owner || null) === (owner || null)));
      return { list: [...kept, ...fresh.values()], changed: true, result: fresh.size };
    });
  }

  /** Worth keeping: an answer with words; a career profile save with its value (or, a wording, its field). */
  function fit(a) {
    const kind = saveKindOf(a);
    if (kind === "wording") return typeof a.field_key === "string" && !!a.field_key && ["rule", "ai", "you"].includes(a.linked_by);
    if (kind === "field" || kind === "form") return keptValue(a.value) !== undefined;
    return a.answer != null && !!String(a.answer).trim();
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
   * The app took newer answers to these questions (saved straight away):
   * any older one still waiting — the account's own, or given signed out —
   * is dropped, so it never fills again nor overwrites them at the next send.
   * @param {string[]} keys
   * @param {string|null} owner
   * @param {number} before  only entries given at or before this time (a newer one stays)
   */
  function settle(keys, owner, before = now()) {
    const ks = new Set((keys || []).map(keyOf));
    if (!ks.size) return Promise.resolve([]);
    return change(without((e) => ks.has(e.question_key) && (e.owner == null || e.owner === owner) && (e.at || 0) <= before));
  }

  /**
   * Take a waiting answer back (a card's Undo): every entry for the
   * question, the account's own and any given signed out — never sent.
   * Waits for a send under way first, so it can't slip out meanwhile.
   * @returns {Promise<object|null>} the newest entry taken out, or null
   */
  async function forget(questionKey, owner = null) {
    await idle();
    const k = keyOf(questionKey);
    const gone = await change(without((e) => e.question_key === k && (e.owner == null || (!!owner && e.owner === owner))));
    return gone.sort((a, b) => (b.at || 0) - (a.at || 0))[0] || null;
  }

  /** Drop one account's waiting answers (it signed out); null: the ones given signed out. */
  async function drop(owner) {
    return (await change(without((e) => (owner ? e.owner === owner : e.owner == null)))).length;
  }

  /** "Add them to this account": the answers given signed out become this account's. */
  function adopt(owner) {
    if (!owner) return Promise.resolve(0);
    return change((list) => {
      let n = 0;
      const next = list.map((e) => (e.owner == null ? (n++, { ...e, owner }) : e));
      // One per question for the account: the newest.
      const newest = newestOf(next, owner);
      const out = next.filter((e) => e.owner !== owner || newest.get(e.question_key) === e);
      return { list: out, changed: n > 0, result: n };
    });
  }

  /** A send under way, if any (resolves at once when none). */
  function idle() {
    return (flushing || Promise.resolve()).catch(() => {});
  }

  /**
   * Send this account's waiting answers (null = signed out: nothing is
   * sent). What the app took leaves the queue — unless a newer answer to
   * that question came in meanwhile; a piece that failed stays for the next
   * try; one the app refuses for good (`refused`: a bad answer) is dropped
   * and counted. `held`: the app's answers this browser holds (with
   * `updated_at`): a waiting answer older than the app's for the same
   * question (changed on another computer since) is never sent over it —
   * dropped instead. One flush at a time.
   * @returns {Promise<{sent: number, left: number, dropped: number, stale: number}>}
   */
  function flush(owner = null, { held = [] } = {}) {
    if (flushing) return flushing;
    flushing = (async () => {
      let mine = await pending(owner);
      if (!owner || !mine.length) return { sent: 0, left: mine.length, dropped: 0, stale: 0 };
      // Older than the app's own answer to the question: dropped, never sent over it.
      const appAt = new Map((held || []).map((a) => [keyOf(a.question_key), savedAt(a)]));
      const older = mine.filter((e) => (appAt.get(e.question_key) || 0) > (e.at || 0));
      if (older.length) {
        const gone = new Set(older);
        await change(without((e) => older.some((o) => o.question_key === e.question_key && o.at === e.at && o.owner === e.owner)));
        mine = mine.filter((e) => !gone.has(e));
        if (!mine.length) return { sent: 0, left: (await pending(owner)).length, dropped: 0, stale: older.length };
      }
      // One per question, the newest (an older one for the same question goes with it).
      const newest = [...newestOf(mine, owner).values()];
      const answers = newest.filter((e) => !profileKeyOf(e) && !saveKindOf(e)).map(toSave);
      const out = answers.length ? await save(answers).catch(() => ({ error: "unreachable" })) : {};
      const refused = new Set(out?.refused || []);
      const failed = out?.error ? new Set(out.failed || answers.map((a) => a.question_key).filter((k) => !refused.has(k))) : new Set();
      // The profile answers (074 C) go to the profile, in one save; one that fails stays.
      const profiled = newest.filter((e) => profileKeyOf(e));
      if (profiled.length) {
        const fields = Object.fromEntries(profiled.map((e) => [profileKeyOf(e), profileValueOf(e)]));
        const got = saveProfile ? await saveProfile(fields).catch(() => ({ error: "unreachable" })) : { error: "no profile save" };
        if (!got?.ok) for (const e of profiled) failed.add(e.question_key);
      }
      // The career profile's saves (084): each one the app took or refused for good goes.
      const saved = await sendProfileSaves(newest.filter((e) => saveKindOf(e)));
      for (const k of saved.failed) failed.add(k);
      for (const k of saved.refused) refused.add(k);
      // Taken or refused: gone from the queue, only as sent (a newer answer given meanwhile stays).
      const taken = new Set(mine.filter((e) => !failed.has(e.question_key)).map((e) => `${e.question_key}\u0001${e.at}\u0001${e.owner || ""}`));
      const left = await change((list) => {
        const rest = list.filter((e) => !taken.has(`${e.question_key}\u0001${e.at}\u0001${e.owner || ""}`));
        return { list: rest, changed: rest.length !== list.length, result: rest.filter((e) => visibleTo(e, owner)).length };
      });
      const sent = [...answers, ...profiled, ...saved.tried].filter((a) => !failed.has(a.question_key) && !refused.has(a.question_key)).length;
      return { sent, left, dropped: refused.size, stale: older.length };
    })().finally(() => {
      flushing = null;
    });
    return flushing;
  }

  /**
   * Send the career profile's saves (084 contracts 3.4): a field's answer
   * and a wording's link one call each, the new questions in batches of 50
   * per site and job. A call that fails stays; an item the app refuses is
   * dropped.
   * @returns {Promise<{tried: object[], failed: string[], refused: string[]}>}
   */
  async function sendProfileSaves(entries) {
    const out = { tried: entries.map((e) => ({ question_key: e.question_key })), failed: [], refused: [] };
    if (!entries.length) return out;
    if (!profileSaves) {
      out.failed = entries.map((e) => e.question_key);
      return out;
    }
    const verdict = (e, got) => {
      if (got?.refused) out.refused.push(e.question_key);
      else if (!got?.ok) out.failed.push(e.question_key);
    };
    for (const e of entries.filter((x) => saveKindOf(x) === "field")) {
      const body = { value: e.value, wording: e.question_text, ...(e.options ? { options: e.options } : {}), ...(e.widget ? { widget: e.widget } : {}), ...(e.host ? { site: e.host } : {}), ...(e.company_key ? { company_key: e.company_key } : {}), ...(e.saved_job_id ? { saved_job_id: e.saved_job_id } : {}) };
      verdict(e, await profileSaves.field(e.question_key.slice(FIELD_PREFIX.length), body).catch(() => ({ error: "unreachable" })));
    }
    for (const e of entries.filter((x) => saveKindOf(x) === "wording")) {
      const body = { text: e.question_text, field_key: e.field_key, linked_by: e.linked_by, ...(e.host ? { site: e.host } : {}) };
      verdict(e, await profileSaves.wording(body).catch(() => ({ error: "unreachable" })));
    }
    // New questions: one batch per site and job, 50 a call.
    const groups = new Map();
    for (const e of entries.filter((x) => saveKindOf(x) === "form")) {
      const k = [e.host || "", e.company_key || "", e.saved_job_id || ""].join("\u0001");
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(e);
    }
    for (const group of groups.values()) {
      for (let i = 0; i < group.length; i += FORM_BATCH) {
        const part = group.slice(i, i + FORM_BATCH);
        const first = part[0];
        const body = {
          site: first.host || null,
          saved_job_id: first.saved_job_id || null,
          company_key: first.company_key || null,
          items: part.map((e) => ({ wording: e.question_text, kind: e.kind || "text", options: e.options || null, value: e.value, field_key: e.field_key || null, widget: e.widget || null })),
        };
        const got = await profileSaves.forms(body).catch(() => ({ error: "unreachable" }));
        if (got?.error || !Array.isArray(got?.results)) {
          for (const e of part) out.failed.push(e.question_key);
          continue;
        }
        // Each item's own answer: an error is the app's word for good (SECRET, JUNK, ...).
        const errs = new Map(got.results.map((r) => [r?.n, r?.error]));
        part.forEach((e, n) => {
          if (errs.get(n)) out.refused.push(e.question_key);
        });
      }
    }
    return out;
  }

  return { add, pending, merged, settle, forget, drop, adopt, idle, flush, read };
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
