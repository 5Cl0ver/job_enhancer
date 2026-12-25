// The copy of the user's details autofill fills from (spec 015, R1). Kept in
// chrome.storage.local so a press NEVER waits on the server (a free server
// sleeps): it's refreshed with a cheap version check at most once a minute, on
// sign-in, and when the side panel opens. Wiped on sign-out.
//
// Holds: profile, email, remembered answers (GET /v1/autofill/bundle), and the
// résumé file (GET /v1/ai/resumes/active/file, fetched again only when the
// résumé changes). A résumé tailored in Write is the job's own résumé (spec
// 041): chosen like any other, never kept here.
// The cover letter chosen for a job (spec 031) is fetched fresh for each fill.

import { withoutSecrets } from "../autofill/classify/secrets.js";

const COPY = "je_autofill";
const RESUME = "je_resume_bytes";
// What a tailored résumé staged in Write used to be kept as (before 041): wiped.
const STAGED = "je_staged_bytes";
// The résumé picked for one application (spec 020): its file and its details.
const CHOSEN = "je_chosen_resume";
const CHOSEN_MS = 10 * 60_000;

/** The server percent-encodes a file's name so any name travels (RFC 6266). */
export function fileNameOf(res, fallback = "resume.pdf") {
  const raw = res.headers.get("X-Resume-Filename");
  if (!raw) return fallback;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}
const REFRESH_MS = 60_000;
/** 091 FR-107: a held copy this old is checked before a press fills from it… */
export const FRESH_MS = 10_000;
/** …and the press waits this long at most for that check. */
export const FRESH_WAIT_MS = 1_500;
// The answer matcher's part of the bundle (084) when it says none: today's path.
const OFF = Object.freeze({ mode: "off", index_etag: null, ai: "off" });
const MODES = new Set(["off", "shadow", "on"]);
const isObject = (x) => !!x && typeof x === "object" && !Array.isArray(x);

/** The bundle's `matcher` part, read safely: anything unknown is `off`. */
export function matcherOf(b) {
  const m = b?.matcher;
  if (!isObject(m) || !MODES.has(m.mode)) return OFF;
  return { mode: m.mode, index_etag: typeof m.index_etag === "string" ? m.index_etag : null, ai: m.ai === "on" ? "on" : "off" };
}

// Work experience (spec 085 part C) when the bundle says none: today's path.
const WORK_OFF = Object.freeze({ mode: "off", follow_ups: {} });
const FOLLOW_UP_KINDS = new Set(["reason_leaving", "supervisor", "supervisor_phone", "may_contact"]);

/**
 * The bundle's `work` part, read safely: `{mode, follow_ups}` with the
 * answers kept per past job by job key; anything unknown is `off`, and off
 * carries no answers.
 */
export function workOf(b) {
  const w = b?.work;
  if (!isObject(w) || w.mode !== "on") return WORK_OFF;
  const follow_ups = {};
  for (const row of Array.isArray(w.follow_ups) ? w.follow_ups : []) {
    if (typeof row?.job_key !== "string" || !row.job_key || !isObject(row.answers)) continue;
    const kept = Object.entries(row.answers).filter(([k, v]) => FOLLOW_UP_KINDS.has(k) && typeof v === "string" && v.trim());
    if (kept.length) follow_ups[row.job_key] = Object.fromEntries(kept);
  }
  return { mode: "on", follow_ups };
}

/** This browser's own date, YYYY-MM-DD (never the UTC day). */
export function localDay(d) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
const TEXT_RETRY_MS = 10 * 60_000; // a résumé's text that couldn't be read: asked again after this

/**
 * `onRules` hears the bundle's word on the shared rule map (072 D1) every
 * time; `rules` gives the map a fill uses (null: none). `onWipe`: the
 * account's other copies go with this one (084: the match index and the
 * resolve cache).
 * @param {{api: string, token: () => Promise<string|null>, wakeFetch: Function, toB64: (buf: ArrayBuffer) => string, onFresh?: (copy: object) => Promise<void>, onRules?: (part: object) => Promise<unknown>, rules?: () => Promise<object|null>, knowHow?: () => Promise<object[]>, onWipe?: () => Promise<void>}} deps
 */
export function createAutofillCopy({ api, token, wakeFetch, toB64, onFresh, onRules, rules, knowHow, onWipe }) {
  let inFlight = null;
  // Bumped by wipe(): a refresh that started before a sign-out (or another
  // account's sign-in) must never write the old account's data back.
  let generation = 0;
  // Cover-letter fetches under way (spec 031): never kept after they land.
  const lettersInFlight = new Map();
  // Résumés asked to be read into work history this browser session (090 FR-503).
  const readAsked = new Set();

  /**
   * The bundle says the usual résumé isn't read into work history yet
   * (`history_pending`): ask the app to read it now (once a session), so
   * Add Position / Add Education rows have something to fill next press.
   */
  async function readPending(headers, b) {
    const id = b?.history_pending === true && b?.resume?.id ? String(b.resume.id) : "";
    if (!id || readAsked.has(id)) return false;
    readAsked.add(id);
    const res = await wakeFetch(`${api}/v1/autofill/resumes/${encodeURIComponent(id)}/read`, { method: "POST", headers }).catch(() => null);
    if (!res?.ok) readAsked.delete(id);
    return !!res?.ok;
  }

  async function fetchResume(headers, meta, gen) {
    const { [RESUME]: cached } = await chrome.storage.local.get(RESUME);
    const stamp = `${meta.id}|${meta.updated_at}`;
    if (cached?.stamp === stamp) {
      // The file is held; its text (spec 040) is asked for again only after
      // a while when it couldn't be read: never the file again.
      if (typeof cached.text === "string" || Date.now() - (cached.textAt || 0) < TEXT_RETRY_MS || !meta.id) return;
      const text = await resumeText(headers, meta.id);
      if (gen !== generation) return;
      await chrome.storage.local.set({ [RESUME]: { ...cached, text: text ?? null, textAt: Date.now() } });
      return;
    }
    const res = await wakeFetch(`${api}/v1/ai/resumes/active/file`, { headers });
    if (!res.ok || gen !== generation) return;
    const b64 = toB64(await res.arrayBuffer());
    // Its text too, for a "paste your résumé" box (spec 040); null = not read.
    const text = meta.id ? await resumeText(headers, meta.id) : undefined;
    if (gen !== generation) return;
    await chrome.storage.local.set({
      [RESUME]: {
        stamp,
        b64,
        filename: fileNameOf(res, meta.filename || "resume.pdf"),
        mime: res.headers.get("Content-Type") || meta.mime || "application/pdf",
        text: text ?? null,
        textAt: Date.now(),
      },
    });
  }

  /** The résumé's text; undefined when it couldn't be read (asked again next time). */
  async function resumeText(headers, resumeId) {
    const res = await wakeFetch(`${api}/v1/autofill/resumes/${encodeURIComponent(resumeId)}/details`, { headers }).catch(() => null);
    if (!res?.ok) return undefined;
    const body = await res.json().catch(() => null);
    return typeof body?.text === "string" ? body.text : undefined;
  }

  /** Ask the server what changed (cheap when nothing did). */
  async function refresh() {
    if (inFlight) return inFlight;
    const gen = generation;
    const run = (async () => {
      const t = await token();
      if (!t) return false;
      const headers = { Authorization: `Bearer ${t}` };
      const { [COPY]: held } = await chrome.storage.local.get(COPY);
      // A copy kept before it carried the years (spec 052) is fetched whole, once.
      const version = held?.version && "years_experience" in held ? `version=${encodeURIComponent(held.version)}&` : "";
      // This browser's own day (084): the server reads it only with the
      // matcher on, for a derived age and the bundle's version.
      const res = await wakeFetch(`${api}/v1/autofill/bundle?${version}today=${localDay(new Date())}`, { headers });
      if (!res.ok) return false;
      const b = await res.json();
      if (gen !== generation) return false; // signed out meanwhile
      await readPending(headers, b).catch(() => {});
      // Is the app's free AI writing on (spec 041)? Said every time.
      const aiWriting = b.ai_writing === true;
      // Is this person's Smart boost on (spec 060 B)? Quick-card suggestions are asked for only then.
      const smartBoost = b.smart_boost === true;
      // The shared rule map changed, or was turned off (072 D1): said every time.
      if (onRules && b.rules) onRules(b.rules).catch(() => {});
      if (b.changed === false) {
        await chrome.storage.local.set({ [COPY]: { ...held, fetched_at: Date.now(), ai_writing: aiWriting, smart_boost: smartBoost, matcher: matcherOf(b), work: workOf(b), carry_091: b.carry_091 !== false } });
        // A résumé that failed to download last time: try again.
        if (held?.resume) await fetchResume(headers, held.resume, gen).catch(() => {});
        return true;
      }
      if (gen !== generation) return false;
      await chrome.storage.local.set({
        [COPY]: {
          version: b.version,
          fetched_at: Date.now(),
          email: b.email || "",
          profile: b.profile || {},
          // Never a code or password the app still holds from an older version (spec 055).
          answers: withoutSecrets(b.answers),
          taught: b.taught || [],
          history: b.history || null,
          // Years of work from the résumé's dated jobs (spec 052); null when unknown.
          years_experience: Number.isFinite(b.years_experience) ? b.years_experience : null,
          resume: b.resume || null,
          promoted: !!b.promoted,
          ai_writing: aiWriting,
          smart_boost: smartBoost,
          // The answer matcher (084): which path a fill takes, said every
          // time; with it on, the career profile's answers by catalog field,
          // the job-scoped ones, and the sensitive fields still to confirm
          // (keys only).
          matcher: matcherOf(b),
          // 091 FR-1005: the 0.99.0 carry cards and fills, unless admin turned them off.
          carry_091: b.carry_091 !== false,
          fields: isObject(b.fields) ? b.fields : {},
          job_fields: Array.isArray(b.job_fields) ? b.job_fields : [],
          needs_confirm: Array.isArray(b.needs_confirm) ? b.needs_confirm.filter((k) => typeof k === "string") : [],
          // Work experience (085 C): the switch, and with it on the answers kept per past job.
          work: workOf(b),
        },
      });
      if (b.resume) await fetchResume(headers, b.resume, gen).catch(() => {});
      else await chrome.storage.local.remove(RESUME);
      if (onFresh && gen === generation) {
        const { [COPY]: fresh } = await chrome.storage.local.get(COPY);
        if (fresh) await onFresh(fresh).catch(() => {});
      }
      return true;
    })()
      .catch(() => false)
      .finally(() => {
        if (inFlight === run) inFlight = null;
      });
    inFlight = run;
    return run;
  }

  /**
   * A chosen résumé's file and details (cached by résumé and account for a
   * few minutes). Null when either can't be loaded — the caller says so.
   */
  async function chosenResume(t, resumeId, email) {
    const gen = generation;
    const { [CHOSEN]: cached } = await chrome.storage.local.get(CHOSEN);
    if (cached?.id === resumeId && cached.email === email && Date.now() - (cached.at || 0) < CHOSEN_MS) return cached;
    const headers = { Authorization: `Bearer ${t}` };
    const id = encodeURIComponent(resumeId);
    const [fileRes, detailsRes] = await Promise.all([
      wakeFetch(`${api}/v1/autofill/resumes/${id}/file`, { headers }).catch(() => null),
      wakeFetch(`${api}/v1/autofill/resumes/${id}/details`, { headers }).catch(() => null),
    ]);
    if (!fileRes?.ok || !detailsRes?.ok) return null;
    let details = await detailsRes.json().catch(() => null);
    if (!details) return null;
    // Never read yet: read it now, so its sections come from IT (spec 020).
    if (!details.read) {
      const readRes = await wakeFetch(`${api}/v1/autofill/resumes/${id}/read`, { method: "POST", headers }).catch(() => null);
      if (readRes?.ok) details = (await readRes.json().catch(() => null)) || details;
    }
    const out = {
      id: resumeId,
      email,
      at: Date.now(),
      b64: toB64(await fileRes.arrayBuffer()),
      filename: fileNameOf(fileRes),
      mime: fileRes.headers.get("Content-Type") || "application/pdf",
      text: typeof details?.text === "string" ? details.text : "",
      history: details?.read
        ? { work: details.work || [], education: details.education || [], skills: details.skills || [], certifications: details.certifications || [], websites: details.websites || [] }
        : null,
    };
    // Signed out (or another account) meanwhile: never cache the old one's.
    if (gen !== generation) return null;
    await chrome.storage.local.set({ [CHOSEN]: out });
    return out;
  }

  /**
   * A cover letter's text and PDF, fetched fresh for every fill: Claude may
   * save it again under the same id, or the user may edit it in the app, so a
   * kept copy could be the old text. Frames asking at the same moment share
   * one fetch. Null when it can't be loaded.
   */
  function coverLetter(t, letterId) {
    const k = `${generation}|${letterId}`;
    if (!lettersInFlight.has(k)) {
      lettersInFlight.set(
        k,
        fetchLetter(t, letterId).finally(() => lettersInFlight.delete(k)),
      );
    }
    return lettersInFlight.get(k);
  }

  async function fetchLetter(t, letterId) {
    const gen = generation;
    const res = await wakeFetch(`${api}/v1/autofill/cover-letters/${encodeURIComponent(letterId)}`, {
      headers: { Authorization: `Bearer ${t}` },
    }).catch(() => null);
    if (!res?.ok) return null;
    const body = await res.json().catch(() => null);
    if (!body || typeof body.text !== "string") return null;
    if (gen !== generation) return null; // signed out meanwhile
    return {
      id: letterId,
      b64: typeof body.pdf_base64 === "string" ? body.pdf_base64 : "",
      filename: body.filename || "Cover letter.pdf",
      // A drawn PDF, or the user's own uploaded file as it is (spec 042).
      mime: typeof body.mime === "string" && body.mime ? body.mime : "application/pdf",
      text: body.text,
    };
  }

  /** Can the chosen résumé be loaded? (The panel checks before using it.) */
  async function canLoad(resumeId) {
    const t = await token();
    if (!t) return false;
    const { [COPY]: held } = await chrome.storage.local.get(COPY);
    return !!(await chosenResume(t, resumeId, held?.email || "").catch(() => null));
  }

  /**
   * What autofill fills from, right now. Never waits on the server when a copy
   * is held (it refreshes in the background); the very first time it must.
   * @returns {Promise<{signedIn: boolean, copy?: object, resume?: object|null, coverLetter?: object|null, waited?: boolean}>}
   */
  async function get({ resumeId = null, coverLetterId = null } = {}) {
    const t = await token();
    if (!t) return { signedIn: false };
    let { [COPY]: held } = await chrome.storage.local.get(COPY);
    let waited = false;
    if (!held) {
      waited = true;
      await refresh();
      ({ [COPY]: held } = await chrome.storage.local.get(COPY));
      if (!held) return { signedIn: true, copy: null, resume: null, waited, error: "unreachable" };
    } else if (Date.now() - (held.fetched_at || 0) > FRESH_MS) {
      // 091 FR-107: a copy older than a few seconds is checked before this
      // press writes from it (a link the user just removed from their
      // profile was still filled for up to a minute). The check is cheap
      // and is waited for only briefly: a sleeping server never holds the
      // press, it goes on with what's held and the check ends by itself.
      const checked = refresh().catch(() => false);
      await Promise.race([checked, new Promise((r) => setTimeout(r, FRESH_WAIT_MS))]);
      ({ [COPY]: held } = await chrome.storage.local.get(COPY));
      if (!held) return { signedIn: true, copy: null, resume: null, waited, error: "unreachable" };
    }
    // The résumé picked for this application (spec 020) wins — for the file
    // AND the jobs, schools and skills filled — then the usual one. Sections
    // only ever come from the résumé uploaded: a chosen one with no details
    // leaves them for the user.
    const chosen = resumeId ? await chosenResume(t, resumeId, held.email || "").catch(() => null) : null;
    const { [RESUME]: usual } = await chrome.storage.local.get(RESUME);
    const r = chosen || usual || null;
    const history = chosen ? chosen.history : held.history;
    const letter = coverLetterId ? await coverLetter(t, coverLetterId).catch(() => null) : null;
    // The shared rule map (072 D1): the page works out which of its rules are this site's.
    const ruleMap = rules ? await rules().catch(() => null) : null;
    // Shared know-how (085-D, background/fillKnowHow.js): [] when off or never fetched.
    const hints = knowHow ? await knowHow().catch(() => []) : [];
    return {
      signedIn: true,
      waited,
      resumeId: chosen ? resumeId : null,
      // The résumé this fill uses, for the AI pass (071 C): the chosen one,
      // else the usual one when it is the file sent; never one not sent.
      aiResumeId: chosen ? resumeId : r && r === usual ? held.resume?.id || null : null,
      // Is this person's Smart boost on (071 C): the AI pass runs only then.
      smartBoost: held.smart_boost === true,
      copy: {
        profile: held.profile,
        email: held.email,
        answers: withoutSecrets(held.answers),
        taught: held.taught || [],
        history,
        years_experience: held.years_experience ?? null,
        rules: ruleMap,
        knowHow: hints,
        // The answer matcher's part (084): `off` unless the bundle says otherwise.
        matcher: held.matcher || OFF,
        fields: held.fields || {},
        job_fields: held.job_fields || [],
        needs_confirm: held.needs_confirm || [],
        // Work experience (085 C): `off` unless the bundle says otherwise.
        work: held.work || WORK_OFF,
      },
      resume: r ? { b64: r.b64, filename: r.filename, mime: r.mime, text: r.text || "" } : null,
      // The job's cover letter (spec 031), or none: its box is left.
      coverLetter: letter ? { b64: letter.b64, filename: letter.filename, mime: letter.mime, text: letter.text } : null,
      // The chosen résumé couldn't be loaded: this fill used the usual one.
      ...(resumeId && !chosen ? { chosenFailed: true } : {}),
    };
  }

  /**
   * A past job's follow-up just kept in the app (085 C): the held copy has it
   * at once, so the next step fills it without waiting for a refresh. Only
   * while the switch is on, and never into another account's copy.
   */
  async function keepFollowUp(jobKey, kind, answer) {
    const gen = generation;
    const { [COPY]: held } = await chrome.storage.local.get(COPY);
    if (gen !== generation || held?.work?.mode !== "on" || !FOLLOW_UP_KINDS.has(kind)) return;
    const ups = held.work.follow_ups || {};
    await chrome.storage.local.set({ [COPY]: { ...held, work: { ...held.work, follow_ups: { ...ups, [jobKey]: { ...(ups[jobKey] || {}), [kind]: answer } } } } });
  }

  /** Signed out (or another account signed in): forget everything. */
  async function wipe() {
    generation++;
    inFlight = null; // the next refresh starts fresh, with the new account
    // The saved-jobs list the background matches pages against belonged to
    // that account too (spec 020 review).
    await chrome.storage.local.remove([COPY, RESUME, STAGED, CHOSEN, "je_saved_cache", "je_staged_resume"]);
    if (onWipe) await onWipe().catch(() => {});
    // Every tab's résumé choice belonged to the account that signed out.
    const all = await chrome.storage.session.get(null).catch(() => ({}));
    const choices = Object.keys(all).filter((k) => k.startsWith("je_resume_choice:"));
    if (choices.length) await chrome.storage.session.remove(choices);
  }

  return { get, refresh, wipe, canLoad, keepFollowUp };
}
