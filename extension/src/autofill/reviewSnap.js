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
 * Every box of this frame for the review. Each box Job Catcher filled is
 * listed whatever happened to it after (087 PR 5, T506): a box the page
 * emptied again is the user's to check; a box the page drew anew (React
 * redraws, so the new box has another id) keeps where its answer came from
 * when the page shows the same question in a box no one else filled; a box
 * Job Catcher filled that the scan no longer finds is listed from the box
 * itself while it's on the page. Over SNAP_MAX boxes, the filled ones stay.
 * @param {object[]} fields  session.scan()'s boxes ({id, question, kind, hints, matchLayer?})
 * @param {{read: (f) => string, filledEntry: (id) => object|null, filledAll?: () => Array<{id: string, field: object, entry: object}>, tried?: (id) => string|null, secret: (f) => boolean, sensitive: (f) => boolean}} deps
 * @returns {object[]} {id, question, kind, required, value, source, layer, origin, changed, unsure, flag, mask, inputType}
 */
export function reviewBoxes(fields, deps) {
  const out = [];
  const seen = new Set();
  const read = (f) => {
    try {
      return clean(deps.read(f), VALUE_MAX);
    } catch {
      return "";
    }
  };
  const row = (f, value, entry) => {
    const required = !!f.hints?.required;
    const secret = !!deps.secret(f) || birthBox(f);
    const sensitive = !secret && !!deps.sensitive(f);
    const mask = secret ? "secret" : sensitive ? "sensitive" : null;
    // A file box shows its file's name; Job Catcher's fill of it is the entry's.
    const changed = !!entry && !!value && f.kind !== "file" && !same(value, entry.value) && !(f.kind === "checkbox" && same(entry.value, "Yes") && !!value);
    // Filled by Job Catcher, empty now (the page cleared it): the user's to check.
    const emptied = !!entry && !value;
    return {
      id: String(f.id),
      question: clean(f.question, 200),
      kind: clean(f.kind, 40),
      required: required || emptied,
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
      unsure: !!entry?.unsure || emptied,
      // 090 FR-605: why it's to check, said on its row (never a bare "Not sure").
      ...(entry?.unsure && typeof entry.check_note === "string" && entry.check_note ? { check_note: clean(entry.check_note, 160) } : {}),
      flag: !!entry?.flag,
      mask,
      ...(f.hints?.type === "password" ? { inputType: "password" } : {}),
    };
  };
  for (const f of fields || []) {
    if (!f || f.id == null || seen.has(String(f.id))) continue;
    seen.add(String(f.id));
    const value = read(f);
    // A box Job Catcher filled, or had an answer for that the page didn't keep
    // (emptied again: "didn't stick"), counts as filled-then-emptied.
    const tried = !value ? deps.tried?.(f.id) : null;
    const entry = deps.filledEntry(f.id) || (tried ? { source: tried, value: "" } : null);
    // An empty box the page doesn't require (and Job Catcher never filled) isn't part of the application.
    if (!value && !f.hints?.required && !entry) continue;
    out.push(row(f, value, entry));
  }
  // Filled boxes the scan didn't list under their own id.
  for (const x of deps.filledAll?.() || []) {
    const id = String(x?.id ?? "");
    if (!id || seen.has(id) || !x.entry || !x.field) continue;
    seen.add(id);
    const q = clean(x.field.question, 200);
    // Drawn anew: the same question, in a box nobody filled that shows what
    // Job Catcher wrote, takes its source (never another box with the same
    // question holding the user's own answer: a repeated job's "Job title").
    const wrote = clean(x.entry.value, VALUE_MAX);
    const twin = q && wrote && out.find((r) => r.source == null && r.question === q && r.kind === clean(x.field.kind, 40) && same(r.value, wrote));
    if (twin) {
      const f = (fields || []).find((g) => String(g.id) === twin.id);
      if (f) Object.assign(twin, row(f, read(f), x.entry), { id: twin.id });
      continue;
    }
    // Still on the page: listed from the box itself.
    if (x.field.el && x.field.el.isConnected === false) continue;
    out.push(row(x.field, read(x.field), x.entry));
  }
  if (out.length <= SNAP_MAX) return out;
  // Too many: every filled box stays, then the others in the page's order.
  const room = Math.max(0, SNAP_MAX - out.filter((r) => r.source != null).length);
  let others = 0;
  return out.filter((r) => r.source != null || others++ < room).slice(0, SNAP_MAX);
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
