// Spec 084 (contracts/extension-messages.md sections 1 and 2, research D25,
// D51, D52): the new path's decisions for one frame's fill, used only when
// the user's matcher mode is `on`. PURE (no chrome.*: the message to the
// background is handed in as `send`): unit-tested in
// test/profile-resolve-084.spec.js with a fake background.
//
// `createResolveClient(...)` gives the fill (session.js `fillKnown`) one
// object:
// - `start(fields)`: the local match (profile/match.js) for each box, at
//   once; every box it leaves goes in ONE `resolveQuestions` message to the
//   background, which answers within its 8 second limit. Called with the
//   boxes of each look at the page (a box the page shows later gets its own).
// - `decide(field, copy, legacy)`: the decision for a box, in the shape
//   today's `resolve()` gives (`{values, source, key}` or `{skip, key}`), or
//   `PENDING` while the server hasn't answered for it: the fill comes back
//   for it after `wait()`. So the exact hits (name, email, phone) fill as
//   fast as today, and the rest when the server answers.
// - `wait()`: every server answer asked for so far is in (or failed).
//
// Per box (contracts section 2 step 4): `fill` and `check` → the value from
// the career profile (values.js), handed to the kept `gate()` keyed by the
// field's legacy key (D51); `ask` → `unsure_match`, with the two fields to
// choose from; `never` → `never_fill`; `unknown` → `new_question`;
// `fallback`, a failed or timed-out call, a box the server didn't answer,
// or a field this index doesn't describe → today's path (`legacy()`, D52),
// recorded with the layer `legacy`; so is a field with no answer in the
// profile that today's path fills on its own (T030).
//
// Every decision carries `fieldKey` (a catalog key, `custom` for the user's
// own fields, or null) and `matchLayer` for the fill record (data-model
// 1.2). Never a value, a label or the question in either. `matchField` (the
// full key) and `transform` stay on the page, for what it learns (save.js).
import { carryOn, gate } from "../classify/precedence.js";
import { KEPT_EMPTY, asksForSeveral, fieldGuard, profileKeyFor } from "../classify/profileKeys.js";
import { isCompoundQuestion } from "../classify/learnMeaning.js";
import { heardCard, isCoverLetterText, isCoverLetterUpload, isResumeText, isResumeUpload } from "../resolve.js";
import { matchLocal } from "./match.js";
import { CUSTOM_PREFIX, fieldOf, readIndex } from "./matchIndex.js";
import { profileDecision, valueFor } from "./values.js";

export { KEPT_EMPTY };
/** Today's name keys: a box read as one of them is another name's only by mistake. */
const NAME_KEYS = new Set(["first_name", "last_name", "middle_name", "full_name", "preferred_name", "preferred_last_name", "name_prefix", "name_suffix", "name_pronunciation"]);

/**
 * Does today's reading of a box (`legacyKey`, profileKeys.js) say the
 * match's field is the wrong one? A key the profile keeps empty, or a name
 * other than the one the match names (a "Name Pronunciation" box linked to
 * the full name). Then today's path decides, never the match.
 * @param {string|null} legacyKey  today's profile key for the box
 * @param {string|null} matchLegacyKey  the match's field's legacy key
 */
export function legacyContradicts(legacyKey, matchLegacyKey) {
  if (!legacyKey) return false;
  if (KEPT_EMPTY.has(legacyKey)) return legacyKey !== matchLegacyKey;
  return NAME_KEYS.has(legacyKey) && !!matchLegacyKey && NAME_KEYS.has(matchLegacyKey) && legacyKey !== matchLegacyKey;
}

/** Today's profile key for a box, or null (never throws: a box mid-redraw has none). */
// 090 FR-101, 091 FR-401: every matcher fill says where its answer came
// from. An answer the user typed on another site: "Your answer on <site>"
// (whatever rule read this box: the answer's own source says whose it is).
// Anything else: the profile, with how it got there ("Profile, from your
// résumé", "Profile, from your old profile"), never the bare word alone.
const OWN_SOURCES = new Set(["you", "form"]);
const PROFILE_SOURCES = new Set(["you", "form", "resume", "import", "account", "claude", "derived", "restore"]);

/**
 * @param {{layer?: string|null, sites_seen?: string[], answer?: {source?: string, updated_at?: string}|null}} m
 * @param {string} here this page's host
 * @returns {{kind: "your_answer", site: string, answered_at?: string} | {kind: "profile", detail: string} | null}
 */
export function matchOrigin(m, here = "") {
  const source = String(m?.answer?.source || "");
  if (!m || !PROFILE_SOURCES.has(source)) return null;
  // A box read by its own autocomplete token (a name, an email) is who the
  // person is: the profile's, wherever it was first typed.
  if (OWN_SOURCES.has(source) && String(m.layer || "") !== "attribute") {
    const host = String(here || "").toLowerCase().replace(/^www\./, "");
    const site = (Array.isArray(m.sites_seen) ? m.sites_seen : []).map((s) => String(s || "").toLowerCase().replace(/^www\./, "")).find((s) => s && s !== host && s.split("/")[0] !== host);
    if (site) return { kind: "your_answer", site: site.slice(0, 120), ...(m.answer?.updated_at ? { answered_at: String(m.answer.updated_at).slice(0, 40) } : {}) };
  }
  return { kind: "profile", detail: source };
}

export function legacyKeyOf(field) {
  try {
    return profileKeyFor(field) || null;
  } catch {
    return null;
  }
}

const HOW_HEARD_FIELD = "app.how_heard";

/** A kept answer's words (its text, else a plain string value), or "". */
function heardText(answer) {
  const v = answer?.value_text ?? answer?.value;
  return typeof v === "string" ? v.trim().slice(0, 200) : "";
}

/** Today's link keys: a profile link, one per site. */
const LINK_KEYS = new Set(["linkedin_url", "github_url", "portfolio_url", "other_url"]);

/** The decision a box gets while the server hasn't answered for it yet. */
export const PENDING = Object.freeze({ pending: true });
/** The frame's own guard on a resolve message (the background stops each call at 8 s). */
export const WAIT_MS = 9000;
/** "Filled. Please check" (contracts section 4): a `check` match is filled and listed to check. */
export const CHECK_NOTE = "Filled. Please check";
// The attributes the server reads (contracts 3.2), from the box itself.
const ATTRS = { autocomplete: "autocomplete", type: "type", name: "name", id: "id", automation: "data-automation-id" };

/**
 * Which path a fill takes (contracts section 1): `on` (the new path),
 * `shadow` (today's, then a comparison, T029) or `off` (today's) — anything
 * this Job Catcher doesn't know is `off`.
 */
export function matcherMode(copy) {
  const mode = copy?.matcher?.mode;
  return mode === "on" || mode === "shadow" ? mode : "off";
}

/** The box as the local match and the server read it: its question, kind and choices. */
export function boxOf(field) {
  return {
    question: String(field?.question || ""),
    kind: String(field?.kind || "text"),
    options: (field?.options || []).map((o) => (typeof o === "string" ? o : String(o?.label ?? ""))),
    hints: field?.hints || {},
  };
}

/** The five attributes of a box, as the page has them (the background cuts them). */
export function attrsOf(field) {
  const out = {};
  const el = field?.el;
  for (const [k, attr] of Object.entries(ATTRS)) {
    const v = typeof el?.getAttribute === "function" ? el.getAttribute(attr) : null;
    if (v) out[k] = String(v);
  }
  return out;
}

/** A catalog key as the fill record may name it: the user's own fields are only `custom` (D44). */
export const recordKey = (key) => (!key ? null : String(key).startsWith(CUSTOM_PREFIX) ? "custom" : String(key));

/**
 * The job's own answer for a field (data-model 5): an entry of the bundle's
 * `job_fields` for the saved job open in the tab, else for its company.
 */
export function jobEntry(copy, key) {
  const company = String(copy?.company || "").trim().toLowerCase();
  const list = Array.isArray(copy?.job_fields) ? copy.job_fields : [];
  return (
    list.find((e) => e?.field_key === key && !!copy?.savedJobId && e.saved_job_id === copy.savedJobId) ||
    list.find((e) => e?.field_key === key && !!company && String(e.company_key || "").toLowerCase() === company) ||
    null
  );
}

/**
 * @param {{
 *   send: (msg: object) => Promise<any>,
 *   index: unknown,
 *   site?: string, system?: string, company?: string|null, ai?: boolean,
 *   timeoutMs?: number,
 * }} deps  `send`: the frame's message to the background (null on failure);
 *   `index`: the match index (`getMatchIndex`), or null when it couldn't be had.
 */
export function createResolveClient({ send, index, site = "", system = "", company = null, ai = true, timeoutMs = WAIT_MS }) {
  const ready = readIndex(index);
  /** box id → {match} (local or the server's) or {failed: true} */
  const known = new Map();
  /** box ids asked of the server, not answered yet */
  const asking = new Set();
  /** Boxes the fill asked about that no `start` saw: asked at the next `wait()`. */
  const late = new Map();
  const calls = [];
  // Legacy key → catalog field, to name the field a legacy-layer fill was
  // (D52); a `not_` key reads that field's opposite (`negate`).
  const byLegacy = new Map();
  for (const [key, f] of Object.entries(ready?.fields || {})) {
    if (f?.legacy_key && !byLegacy.has(f.legacy_key)) byLegacy.set(f.legacy_key, { key, negate: false });
    if (f?.legacy_not_key && !byLegacy.has(f.legacy_not_key)) byLegacy.set(f.legacy_not_key, { key, negate: true });
  }

  function ask(fields) {
    if (!fields.length) return;
    for (const f of fields) asking.add(f.id);
    const questions = fields.map((f) => {
      const b = boxOf(f);
      return { id: f.id, text: b.question, options: b.options, kind: b.kind, attrs: attrsOf(f) };
    });
    let timer;
    const guard = new Promise((r) => {
      timer = setTimeout(() => r({ ok: false, why: "timeout" }), timeoutMs);
    });
    const asked = Promise.resolve(send({ type: "resolveQuestions", ai, system, site, company: company || null, questions })).catch(() => null);
    const call = Promise.race([asked, guard]).then((res) => {
      clearTimeout(timer);
      const got = new Map((res?.ok && Array.isArray(res.matches) ? res.matches : []).map((m) => [m?.id, m]));
      for (const f of fields) {
        // Answered only once: a later answer never replaces what the fill already used.
        if (!asking.has(f.id)) continue;
        asking.delete(f.id);
        const m = got.get(f.id);
        known.set(f.id, m && typeof m.decision === "string" ? { match: m } : { failed: true });
      }
    });
    calls.push(call);
  }

  /** The local match for each box at once; the rest go to the server in one message. */
  function start(fields) {
    const rest = [];
    for (const f of fields || []) {
      if (!f?.id || known.has(f.id) || asking.has(f.id)) continue;
      const m = ready ? matchLocal(boxOf(f), index) : null;
      if (m) known.set(f.id, { match: { ...m, local: true } });
      else rest.push(f);
    }
    ask(rest);
  }

  /** Every answer asked for so far is in (a box the fill met that no start saw is asked now). */
  async function wait() {
    if (late.size) {
      const fields = [...late.values()];
      late.clear();
      ask(fields);
    }
    await Promise.all(calls.slice());
  }

  /**
   * Today's path for this box (D52), recorded as the layer `legacy`. A box
   * it reads by a field's `not_` key ("I will not require sponsorship")
   * says that field's opposite: `negate`, so what the user types there is
   * saved the right way round (save.js).
   */
  function legacyLayer(legacy, copy = null) {
    const d = legacy();
    if (!d) return d;
    const hit = d.key && byLegacy.has(d.key) ? byLegacy.get(d.key) : null;
    // (091 climb 2) A fill from the profile says how the answer got there
    // ("Profile, from your résumé"), as a matched fill does: never the bare word.
    const entry = hit && !d.skip && d.source === "profile" && !d.origin ? copy?.fields?.[hit.key] : null;
    const origin = entry && entry.value != null ? matchOrigin({ layer: "legacy", sites_seen: [], answer: entry }, site) : null;
    return { ...d, fieldKey: recordKey(hit?.key || null), matchField: hit?.key || null, matchLayer: "legacy", transform: hit?.negate ? "negate" : null, ...(origin ? { origin } : {}) };
  }

  /**
   * A box today's guard keeps for the user (resolve.js): an agreement or a
   * signature, a code or a password, a marketing sign-up, an essay, a cover
   * letter or a résumé (to paste or to upload), two questions in
   * one, or a self-ID or private question unless it is the sensitive field
   * the match names (gender for "Gender"). Never filled from a match: today's
   * path says why ("Your name here signs this self-identification form").
   */
  function kept(field, info) {
    const guard = fieldGuard(field);
    if (guard === "consent" || guard === "secret" || guard === "marketing") return true;
    // Page furniture (a site's job search box, 085-E round 2: Hyland's iCIMS
    // "Start your job search here" got an imported answer): today's path leaves it.
    if (guard === "noise") return true;
    // An essay, a cover letter or a résumé to paste, and the cover-letter or
    // résumé upload: today's path only (085 E W1: a Breezy "Cover Letter" box
    // got a saved dropdown phrase from a match). The letter or résumé is the
    // job's, or the user's to write.
    if (guard === "essay" || isCoverLetterText(field) || isResumeText(field)) return true;
    if (field.kind === "file" && (isCoverLetterUpload(field) || isResumeUpload(field))) return true;
    if (guard === "sensitive" && !info?.sensitive) return true;
    return field.kind !== "file" && field.kind !== "checkbox" && isCompoundQuestion(field.question, field.kind);
  }

  /**
   * The decision for one box.
   * @param {object} field  the scanned box
   * @param {object} copy   the fill's copy (`values` from `profileValues`, `fields`, `job_fields`, `needs_confirm`, `company`, `savedJobId`, `pay`)
   * @param {() => object} legacy  today's `resolve(field, copy)`
   */
  function decide(field, copy, legacy) {
    const k = known.get(field.id);
    if (!k) {
      if (!asking.has(field.id)) late.set(field.id, field);
      return PENDING;
    }
    if (k.failed) return legacyLayer(legacy, copy);
    const m = k.match;
    const key = typeof m.field_key === "string" ? m.field_key : null;
    const info = key && ready ? fieldOf(ready, key) : null;
    // `matchField` (the full key, custom ones too) and `transform` stay on the page: what the user then keeps or types teaches that field (profile/save.js).
    const tag = { fieldKey: recordKey(key), matchField: key, matchLayer: m.layer || null, transform: m.transform || null };
    // The AI never fills and never fills to check (spec 087 FR-14): its
    // match is only ever offered ("ask"), whatever the server said. (085-E
    // round 2 had GitLab's "primary programming language" box get the whole
    // skills list as "please check".)
    let decision = m.layer === "ai" && (m.decision === "fill" || m.decision === "check") ? "ask" : m.decision;
    // A profile link (LinkedIn, GitHub, a website) never answers a question
    // that asks for several things or examples of work (085-E round 3,
    // Hugging Face: "Share 2–3 of your open-source contributions" got the
    // GitHub profile from the AI), by any layer (the AI's match is only offered, above).
    const link = LINK_KEYS.has(String(info?.legacy_key || "")) || /^links\./.test(key || "");
    if (link && (decision === "fill" || decision === "check") && asksForSeveral(field.question)) return { skip: "unknown", key, ...tag };
    switch (decision) {
      case "never":
        return { skip: "never_fill", key, ...tag };
      case "unknown": {
        // No catalog field asks it, but today's path may still know it
        // (089: "How did you hear" answered before, in-office days, pay,
        // listed as a new question): a profile answer through the kept gate
        // as today, an answer from memory only offered on its card, and a
        // card with the user's earlier answer kept as it is. Never more than
        // today's path would do.
        const l = legacyLayer(legacy, copy);
        if (l && !l.skip && l.source === "profile") return l;
        if (l && !l.skip && typeof l.values?.[0] === "string") {
          return { skip: "unknown", ...(l.key ? { key: l.key } : {}), offer: l.values[0], fieldKey: l.fieldKey, matchField: l.matchField, matchLayer: l.matchLayer, transform: l.transform };
        }
        if (l && l.skip && (l.offer || l.hint || l.earlier)) return l;
        return { skip: "new_question", ...tag, fieldKey: null, matchField: null };
      }
      case "ask": {
        // (091 climb 2) Today's path reads the box as the very field the
        // matcher puts first, and fills it from the profile: two readers
        // agree, so it is filled as today — never "Which is this?" with a
        // far-off runner-up (seen live: a disability question asked beside
        // "How you heard about the job").
        const agreed = legacyLayer(legacy, copy);
        // (A self-ID list is the same field on both paths: `sensitive_gender` is `selfid.gender`.)
        const sameField = agreed && key && (agreed.matchField === key || (/^selfid\./.test(key) && agreed.key === `sensitive_${key.slice(7)}`));
        if (agreed && !agreed.skip && sameField && (agreed.source === "profile" || agreed.sensitive === true)) return agreed;
        const choices = [key, m.runner_up]
          .filter((x, i, all) => typeof x === "string" && x && all.indexOf(x) === i)
          .map((x) => ({ field_key: x, label: String(fieldOf(ready, x)?.label || x).slice(0, 120) }));
        return { skip: "unsure_match", key, choices, ...tag };
      }
      case "fill":
      case "check": {
        // A field this index doesn't describe can't be formatted, and a box
        // today's guard keeps for the user is never filled by a match: today's path.
        if (!info || kept(field, info)) return legacyLayer(legacy, copy);
        // Today's reading names a key the profile keeps empty, or another
        // name (085-E round 2: "Name Pronunciation" linked to the full name):
        // today's path, never the match.
        if (legacyContradicts(legacyKeyOf(field), info.legacy_key || null)) return legacyLayer(legacy, copy);
        // 091 FR-304: "How did you hear about us?" in any wording. Today's
        // path answers first (where THIS job was found, the profile's usual
        // answer to check, an earlier answer to offer). When it has nothing
        // to show, the matcher's answer (the user's own, from another site)
        // is offered on a card: one tap, never a fill, never a bare
        // "isn't known here" with nothing to press.
        if (key === HOW_HEARD_FIELD && carryOn(copy)) {
          const l = legacyLayer(legacy, copy);
          if (l && (!l.skip || l.hint || l.offer)) return l;
          const said = heardText(m.answer || copy?.fields?.[key] || null);
          if (said) return { ...heardCard(field, said, copy || {}), ...tag };
          if (l) return l;
        }
        const d = valueDecision(field, copy, m, info, m.answer || null);
        // No answer in the profile is no safety reason: today's path may have
        // worked one out itself (the first name as the preferred name, a
        // start date from the notice period, a work status from citizenship),
        // so it fills what it fills today (D52, T030). Its profile holds no
        // sensitive answer the user hasn't confirmed (083 D14), and an answer
        // waiting for confirmation (`confirm_sensitive`) or the sponsorship
        // note never comes here.
        if (d.skip === "no_answer" && !d.note) {
          const l = legacyLayer(legacy, copy);
          if (l && !l.skip) return l;
          // (091 climb 2) Today's path has a one-tap card for it (the
          // résumé's years as one of this list's ranges, an earlier answer to
          // the same question): the card, never a bare "no answer".
          // Only the résumé's years: no other offer of today's path rides in here.
          if (l && l.skip && l.key === "years_experience" && typeof l.offer === "string" && l.offer) return l;
        }
        // Where the user answered it (090 FR-101): "Your answer on <site>" in Review.
        const origin = d.skip ? null : matchOrigin({ ...m, answer: m.answer || copy?.fields?.[key] || null }, site);
        return { ...d, ...tag, ...(!d.skip && decision === "check" ? { check: CHECK_NOTE } : {}), ...(origin ? { origin } : {}) };
      }
      default:
        // `fallback`, and anything this Job Catcher doesn't know: today's path.
        return legacyLayer(legacy, copy);
    }
  }

  /** The profile's value for a field, through the kept gate (steps 5 and 6). */
  function valueDecision(field, copy, m, info, answer = null) {
    const key = m.field_key;
    const entry = answer || copy?.fields?.[key] || jobEntry(copy, key);
    const pd = profileDecision({ field_key: key, transform: m.transform || null }, info, entry, boxOf(field), copy || {});
    if (pd.skip) return pd;
    const d = gate(field, copy || {}, pd);
    return !d || d.skip ? d || { skip: "unknown" } : d;
  }

  /**
   * "Which is this?" (contracts section 4): the decision for a box once the
   * user picked its field, recorded with the layer `chosen`. A field this
   * index doesn't describe is `no_answer` (never today's guess).
   */
  function decideChosen(field, key, copy) {
    const info = ready && key ? fieldOf(ready, key) : null;
    const tag = { fieldKey: recordKey(key), matchField: key || null, matchLayer: "chosen", transform: null };
    if (!info) return { skip: "no_answer", key, ...tag };
    return { ...valueDecision(field, copy, { field_key: key, transform: null }, info), ...tag };
  }

  /**
   * Does what the box holds say what the profile already says for this
   * field? (A box the user typed the same answer into teaches nothing new.)
   */
  function saysAlready(field, key, transform, value, copy) {
    const info = ready && key ? fieldOf(ready, key) : null;
    const entry = key ? copy?.fields?.[key] || jobEntry(copy, key) : null;
    if (!info || !entry || entry.value == null) return false;
    const want = valueFor({ ...info, key }, entry, boxOf(field), transform || null) || [];
    const loose = (v) => String(v ?? "").replace(/\s+/g, " ").trim().toLowerCase();
    return want.some((v) => loose(v) === loose(value));
  }

  /** What the matcher said for a box, as it said it (shadow mode, shadow.js): `{match}`, `{failed: true}`, or null when not asked. */
  const matchOf = (id) => known.get(id) || null;

  return { start, decide, decideChosen, saysAlready, matchOf, wait, PENDING };
}
