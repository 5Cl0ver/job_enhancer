// The application's review log (spec 086 C, "review with sources"): every
// box filled on every page of one application, what it shows now and where
// its answer came from, so the panel can list it all before the user presses
// Submit themselves. Nothing here ever presses anything.
//
// Local only: chrome.storage.session under `je_review:<key>` (no server
// copy), the tab's pointer under `je_review_tab:<tabId>`. The key is the
// saved job picked for the fill (a Workday application hopping from
// myworkdayjobs.com to myworkday.com stays one record), else the page's host.
// A new saved job, a new host with no job, or 2 hours idle starts afresh.
// Secrets and password boxes are kept as "••••"; self-ID, health and
// criminal answers as "(your saved answer)", never the value.
//
// PURE (storage and clock handed in): unit-tested in test/review-log-086c.spec.js.
import { neverKeep } from "../autofill/classify/secrets.js";
import { cleanOrigin, originOf } from "../../panel/src/lib/sources.ts";
import { postingKey, siteKey } from "../autofill/hosts.js";

export const REVIEW_PREFIX = "je_review:";
export const REVIEW_TAB_PREFIX = "je_review_tab:";
export const IDLE_MS = 2 * 60 * 60 * 1000;
export const MAX_PAGES = 40;
export const MAX_BOXES = 150;
export const VALUE_MAX = 300;
export const SECRET_MASK = "••••";
export const SENSITIVE_MASK = "(your saved answer)";

export const reviewKey = (key) => `${REVIEW_PREFIX}${key}`;
export const reviewTabKey = (tabId) => `${REVIEW_TAB_PREFIX}${tabId}`;

// A second look, whatever the page said: a box whose question asks for a
// secret, or a self-ID / health / criminal answer, never keeps its value.
const SECRET_WORDS = /\bpassword\b|\bpasscode\b|\bpin\b|social security|\bssn\b|\bsin\b|tax id|\btin\b|national (id|insurance)|passport (number|no)|driver'?s licen[cs]e (number|no)|bank|routing|account number|card number|\bcvv\b|\bcvc\b|date of birth|birth ?date|birthday|when were you born|\bdob\b|verification code|one-time code/i;
const SENSITIVE_WORDS = /gender|\bsex\b|\brace\b|ethnic|hispanic|latin[oax]|veteran|military status|disabilit|pronoun|sexual orientation|transgender|medical|health|pregnan|accommodation|convicted|conviction|felony|misdemeanor|criminal|arrest|background check|drug test/i;

const str = (v, n = 300) => (typeof v === "string" ? v : v == null ? "" : String(v)).replace(/\s+/g, " ").trim().slice(0, n);

/** The host as the key knows it: lowercase, no "www.". "" for no address. */
export function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

/**
 * 091 FR-701: the site an address belongs to, with the company on hosts that
 * serve many (job-boards.greenhouse.io/chime is not …/gusto). "" for none.
 */
export function siteOf(url) {
  return String(siteKey(url) || "").toLowerCase().replace(/^www\./, "");
}

/**
 * The one posting an address surely names (a system's own id), else the job
 * id any address carries (091 Prove: two companies' jobs on a payroll
 * system's shared host no rule knows, …/Jobs/Apply/4692142 and
 * …/jobs/Apply/4693125, shared one review): a whole path part of five or
 * more digits, a random id, or a job's id in the query. Else "".
 */
export function postingOf(url) {
  const k = postingKey(url);
  return k?.sure ? k.key : looseJobId(url);
}

const JOB_PARAMS = new Set(["job", "jobid", "job_id", "jid", "req", "reqid", "requisitionid", "postingid", "jobreqid"]);
const RANDOM_ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
function looseJobId(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return "";
  }
  if (!/^https?:$/.test(u.protocol)) return "";
  let id = RANDOM_ID.exec(u.pathname)?.[0] || /(?:^|\/)(\d{5,})(?=\/|$)/.exec(u.pathname)?.[1] || "";
  if (!id) {
    for (const [name, value] of u.searchParams) {
      if (JOB_PARAMS.has(name.toLowerCase()) && /^[\w-]{3,80}$/.test(value) && /\d/.test(value)) {
        id = value;
        break;
      }
    }
  }
  return id ? `${hostOf(url)}:${id.toLowerCase()}` : "";
}

/**
 * The record's key: the saved job picked for this fill, else the site and
 * its posting (091 FR-701: two companies on one shared host, or two postings
 * of one company, are two applications).
 */
export function keyFor({ savedJobId, url }) {
  if (typeof savedJobId === "string" && savedJobId) return `job:${savedJobId.slice(0, 80)}`;
  const site = siteOf(url) || hostOf(url);
  if (!site) return "";
  const posting = postingOf(url);
  return `host:${site}${posting ? `#${posting}` : ""}`.slice(0, 300);
}

/**
 * Is this record another application than the page at `url`? Another
 * posting (both named surely), or, with no saved job behind it, another site.
 * A Workday application hopping hosts under one saved job stays one record.
 */
export function anotherApplication(rec, url) {
  if (!rec || !url) return false;
  const posting = postingOf(url);
  if (rec.posting && posting && rec.posting !== posting) return true;
  const byJob = String(rec.key || "").startsWith("job:");
  const site = siteOf(url);
  return !byJob && !!rec.site && !!site && rec.site !== site;
}

/**
 * One page of the application: its address (no hash: a refresh is the same
 * page; Taleo's steps differ in the query) and its step's name (Workday's
 * steps share one address).
 */
export function pageIdOf(url, step) {
  let base = "";
  try {
    const u = new URL(url);
    base = `${u.origin}${u.pathname}${u.search}`;
  } catch {
    base = str(url, 300);
  }
  return `${base}|${str(step, 120).toLowerCase()}`;
}

/** How a box's value is kept: masked for a secret or a sensitive answer. */
export function maskedValue(box) {
  const value = str(box.value, VALUE_MAX);
  if (!value) return "";
  const q = str(box.question, 300);
  // Spec 093: the one rule too (every word for a secret, a value that is a
  // Social Security number), whatever the page's reader said.
  if (box.mask === "secret" || box.inputType === "password" || SECRET_WORDS.test(q) || neverKeep(value, q)) return SECRET_MASK;
  if (box.mask === "sensitive" || SENSITIVE_WORDS.test(q)) return SENSITIVE_MASK;
  return value;
}

/**
 * One box as the log keeps it, or null when there's nothing to list (an
 * empty box the page doesn't require). `frame`: the frame it was seen in.
 */
export function logBox(raw, frame) {
  if (!raw || typeof raw !== "object") return null;
  const id = str(raw.id, 120);
  const question = str(raw.question, 200);
  if (!id) return null;
  const shown = maskedValue(raw);
  const empty = !shown;
  const required = raw.required === true;
  const filled = typeof raw.source === "string" && raw.source ? raw.source : null;
  const origin = originOf({
    origin: cleanOrigin(raw.origin),
    source: filled,
    layer: typeof raw.layer === "string" ? raw.layer : null,
    kind: str(raw.kind, 40),
    question,
    changed: raw.changed === true,
    empty,
    required,
  });
  if (!origin) return null;
  const sure = origin.kind === "you_typed" || origin.kind === "left_for_you" ? true : raw.unsure !== true && raw.flag !== true;
  const out = { id, frame: Number.isInteger(frame) ? frame : 0, question: question || "(a box with no question)", shown_value: shown, origin, sure, required, empty };
  // 087 PR 4 (T406): the pair a reused answer came from (its field and the
  // past wording, never a value), the box's fingerprint and its source.
  const pair = cleanPair(raw.pair);
  if (pair) out.pair = pair;
  if (typeof raw.profile_key === "string" && PROFILE_KEY.test(raw.profile_key)) out.profile_key = raw.profile_key;
  out.fp = fingerprint(question, raw.kind);
  if (filled) out.source = str(filled, 40);
  // 090 FR-605: why a box is to check.
  if (!sure && typeof raw.check_note === "string" && raw.check_note) out.why = str(raw.check_note, 160);
  return out;
}

const FIELD_KEY = /^[a-z][a-z0-9_]{0,39}(\.[a-z0-9_]{1,39}){1,2}$/;
const PROFILE_KEY = /^[a-z][a-z0-9_]{0,39}$/;

/** A pair as the log keeps it: the field and the past wording, else null. */
export function cleanPair(raw) {
  if (!raw || typeof raw !== "object" || !FIELD_KEY.test(String(raw.field_key || ""))) return null;
  const wording = typeof raw.wording === "string" ? str(raw.wording, 300) : "";
  return { field_key: raw.field_key, ...(wording ? { wording } : {}) };
}

/** A box's fingerprint: its question and kind, hashed (FNV-1a, 8 hex). */
export function fingerprint(question, kind) {
  const text = `${str(question, 300).toLowerCase()}|${str(kind, 40).toLowerCase()}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/**
 * "Right" / "Not the same question" on a review row, as the user's word on
 * its pair for the app (background/learnQueue.js `verdict`), or null when
 * the row has no pair to speak of.
 */
export function serverVerdict(box, said, site) {
  const pair = cleanPair(box?.pair);
  if (!pair || (said !== "right" && said !== "not_same")) return null;
  return {
    type: "verdict",
    question: str(box.question, 500),
    field_key: pair.field_key,
    verdict: said === "right" ? "same" : "different",
    by: "you",
    ...(site ? { site: str(site, 255) } : {}),
    ...(pair.wording ? { past_wording: pair.wording } : {}),
  };
}

/** A fresh record, with the site and posting it is for (091 FR-701). */
const fresh = (key, at, url = "") => ({ key, started_at: at, updated_at: at, site: siteOf(url), posting: postingOf(url), pages: [] });

/**
 * Put one frame's boxes of one page into the record (returns a new record).
 * A page seen again (a refresh, a step drawn again) is the same page: that
 * frame's boxes are replaced, the other frames' kept. `hiddenFrames` (the top
 * frame's count of big frames it can't look into, iCIMS' form): while none of
 * them said anything, the page is only partly seen.
 */
export function mergePage(rec, { url, title, step, frame = 0, boxes, hiddenFrames = 0, aiSeen = null }, at) {
  const id = pageIdOf(url, step);
  const pages = rec.pages.map((p) => ({ ...p }));
  let page = pages.find((p) => p.id === id);
  if (!page) {
    page = { id, url: str(url, 500), title: str(title, 200), step: str(step, 120), boxes: [] };
    pages.push(page);
  }
  const mine = (Array.isArray(boxes) ? boxes : []).map((b) => logBox(b, frame)).filter(Boolean);
  // The AI's reading of this step, for its rows' "What the AI saw" (aiSeen.ts).
  if (aiSeen && typeof aiSeen === "object") page.ai_seen = aiSeen;
  const seenRef = page.ai_seen ? pages.indexOf(page) : null;
  page.boxes = [...page.boxes.filter((b) => b.frame !== frame), ...mine.map((b) => (seenRef != null && (b.origin.kind === "ai_guess" || b.origin.kind === "ai_draft" || b.origin.kind === "ai_draft_edited") ? { ...b, ai_seen_ref: seenRef } : b))].slice(0, MAX_BOXES);
  // A verdict the user gave on a row stays with that row.
  const before = rec.pages.find((p) => p.id === id);
  if (before) for (const b of page.boxes) {
    const was = before.boxes.find((x) => x.id === b.id && x.frame === b.frame);
    if (was?.verdict) b.verdict = was.verdict;
  }
  if (title && !page.title) page.title = str(title, 200);
  // Partly seen: the top frame counts frames it can't read into (a form on
  // another site's frame); none of them said anything about this page.
  if (frame === 0) page.hidden_frames = Math.max(0, Math.min(20, Number(hiddenFrames) || 0));
  if (page.hidden_frames > 0 && !page.boxes.some((b) => b.frame !== 0)) page.partly_seen = true;
  else delete page.partly_seen;
  // `current`: the page the tab shows now (a row's Fix works only there).
  return { ...rec, updated_at: at, current: id, pages: pages.slice(-MAX_PAGES) };
}

/**
 * @param {{storage: {get: Function, set: Function, remove: Function}, now?: () => number}} deps
 *   storage: chrome.storage.session's get/set/remove.
 */
export function createReviewLog({ storage, now = () => Date.now() }) {
  const read = async (key) => (await storage.get(key).catch(() => ({})))?.[key] || null;

  /**
   * The tab's record now, or null (none, or idle too long). With `url` (the
   * page the tab shows, 091 FR-701): null too when the record is another
   * application's, so one company's questions never list under another's.
   */
  async function forTab(tabId, url = "") {
    if (tabId == null) return null;
    const ptr = await read(reviewTabKey(tabId));
    if (!ptr?.key) return null;
    const rec = await read(reviewKey(ptr.key));
    if (!rec || now() - (rec.updated_at || 0) > IDLE_MS) return null;
    if (url && anotherApplication(rec, url)) return null;
    return rec;
  }

  /**
   * One frame's boxes of the page on a tab. `savedJobId`: the job picked
   * for this fill (else the host keys the record).
   */
  async function note(tabId, { savedJobId = null, url, title = "", step = "", frame = 0, boxes = [], hiddenFrames = 0, aiSeen = null }) {
    if (tabId == null) return null;
    const key = keyFor({ savedJobId, url });
    if (!key) return null;
    const at = now();
    const ptr = await read(reviewTabKey(tabId));
    let rec = await read(reviewKey(key));
    // A new job (or a new host with no job) on this tab: the old record goes.
    if (ptr?.key && ptr.key !== key) await storage.remove(reviewKey(ptr.key)).catch(() => {});
    // 091 FR-701: the same saved job picked on another posting (Chime after
    // Anthropic) is another application too: its review starts empty.
    if (!rec || at - (rec.updated_at || 0) > IDLE_MS || (ptr?.key && ptr.key !== key) || anotherApplication(rec, url)) rec = fresh(key, at, url);
    if (!rec.site) rec.site = siteOf(url);
    if (!rec.posting) rec.posting = postingOf(url);
    rec = mergePage(rec, { url, title, step, frame, boxes, hiddenFrames, aiSeen }, at);
    await storage.set({ [reviewKey(key)]: rec, [reviewTabKey(tabId)]: { key, at } });
    return rec;
  }

  /** The user's "Right" / "Not the same question" on a row: kept on the row. */
  async function verdict(tabId, { page, id, frame = 0 }, said) {
    const ptr = await read(reviewTabKey(tabId));
    const rec = ptr?.key ? await read(reviewKey(ptr.key)) : null;
    if (!rec || (said !== "right" && said !== "not_same")) return null;
    const p = rec.pages[page - 1];
    const box = p?.boxes.find((b) => b.id === id && b.frame === frame);
    if (!box || box.origin?.kind !== "your_answer") return null;
    box.verdict = said;
    await storage.set({ [reviewKey(ptr.key)]: rec });
    return box;
  }

  /** The tab closed: its pointer goes (the record stays while its job may open in another tab, until idle). */
  async function forget(tabId) {
    await storage.remove(reviewTabKey(tabId)).catch(() => {});
  }

  /** Signed out, or another account: every record goes. */
  async function clearAll() {
    const all = await storage.get(null).catch(() => ({}));
    const keys = Object.keys(all || {}).filter((k) => k.startsWith(REVIEW_PREFIX) || k.startsWith(REVIEW_TAB_PREFIX));
    if (keys.length) await storage.remove(keys).catch(() => {});
  }

  // One change at a time: every change reads the record, then writes it
  // whole, so two frames of a page saying their boxes at the same moment (or
  // a verdict given meanwhile) must not write over each other.
  let chain = Promise.resolve();
  const inTurn =
    (fn) =>
    (...args) => {
      const run = chain.then(() => fn(...args));
      chain = run.catch(() => {});
      return run;
    };

  return { note: inTurn(note), forTab, verdict: inTurn(verdict), forget: inTurn(forget), clearAll: inTurn(clearAll) };
}
