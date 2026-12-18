// What this frame's boxes show now, for the application's review (spec 086
// C, src/background/reviewLog.js): each box's question, what it shows, who
// put it there (Job Catcher's fill entry and its `origin`, or the user), and
// whether the page requires it. A secret is never read out ("••••"); a
// self-ID, health, criminal or other legal answer is kept as "(your saved
// answer)". Sent only to this browser's own background, kept only in its
// session storage. PURE (the reads are handed in): unit-tested in
// test/review-log-086c.spec.js.

export const SNAP_MAX = 150;
const VALUE_MAX = 300;
const SECRET_MASK = "••••";
const SENSITIVE_MASK = "(your saved answer)";

const clean = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
// A date of birth is a secret here whatever the other checks said.
const BIRTH = /date of birth|birth ?date|birthday|\bdob\b|when were you born/i;
const birthBox = (f) => BIRTH.test(String(f.question || "")) || /\bbday\b/i.test(String(f.hints?.autocomplete || ""));
const same = (a, b) => clean(a, 1000).toLowerCase() === clean(b, 1000).toLowerCase();

/**
 * @param {object[]} fields  session.scan()'s boxes ({id, question, kind, hints, matchLayer?})
 * @param {{read: (f) => string, filledEntry: (id) => object|null, secret: (f) => boolean, sensitive: (f) => boolean}} deps
 * @returns {object[]} {id, question, kind, required, value, source, layer, origin, changed, unsure, flag, mask, inputType}
 */
export function reviewBoxes(fields, deps) {
  const out = [];
  const seen = new Set();
  for (const f of fields || []) {
    if (!f || f.id == null || seen.has(String(f.id))) continue;
    seen.add(String(f.id));
    let value = "";
    try {
      value = clean(deps.read(f), VALUE_MAX);
    } catch {
      value = "";
    }
    const entry = deps.filledEntry(f.id) || null;
    const required = !!f.hints?.required;
    // An empty box the page doesn't require isn't part of the application.
    if (!value && !required) continue;
    const secret = !!deps.secret(f) || birthBox(f);
    const sensitive = !secret && !!deps.sensitive(f);
    const mask = secret ? "secret" : sensitive ? "sensitive" : null;
    // A file box shows its file's name; Job Catcher's fill of it is the entry's.
    const changed = !!entry && !!value && f.kind !== "file" && !same(value, entry.value) && !(f.kind === "checkbox" && same(entry.value, "Yes") && !!value);
    out.push({
      id: String(f.id),
      question: clean(f.question, 200),
      kind: clean(f.kind, 40),
      required,
      value: !value ? "" : secret ? SECRET_MASK : sensitive ? SENSITIVE_MASK : value,
      source: entry ? clean(entry.source, 40) || "profile" : null,
      layer: typeof f.matchLayer === "string" ? f.matchLayer : null,
      ...(entry?.origin && typeof entry.origin === "object" ? { origin: entry.origin } : {}),
      // 087 PR 4: the pair a reused answer came from (never its value), and
      // the profile key a profile fill took (for "Update your profile?").
      ...(entry?.once?.field_key ? { pair: { field_key: String(entry.once.field_key), ...(entry.once.wording ? { wording: clean(entry.once.wording, 300) } : {}) } } : {}),
      ...(entry && clean(entry.source, 40) === "profile" && deps.profileKey ? (() => {
        const k = deps.profileKey(f);
        return typeof k === "string" && k ? { profile_key: k } : {};
      })() : {}),
      changed,
      unsure: !!entry?.unsure,
      flag: !!entry?.flag,
      mask,
      ...(f.hints?.type === "password" ? { inputType: "password" } : {}),
    });
    if (out.length >= SNAP_MAX) break;
  }
  return out;
}

/**
 * Big frames on this page Job Catcher can't look into (another site's
 * frame: iCIMS' form). Counted by the top frame only; a frame whose own copy
 * of Job Catcher reports its boxes is seen after all.
 */
export function hiddenFrameCount(doc) {
  let n = 0;
  for (const el of doc?.querySelectorAll?.("iframe") || []) {
    const r = el.getBoundingClientRect?.();
    if (!r || r.width < 300 || r.height < 200) continue;
    let readable = false;
    try {
      readable = !!el.contentDocument;
    } catch {
      readable = false;
    }
    if (!readable) n++;
  }
  return n;
}
