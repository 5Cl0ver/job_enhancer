// Shared know-how (spec 085-D, C "Learning"): on which hiring system a kind
// of box holds only when typed like a person, learned from everyone's fill
// records by the app (backend services/fill_know_how.py) and served at
// GET /v1/fill-rules/know-how. PURE (no DOM, no chrome.*): unit-tested in
// test/know-how-085d.spec.js.
//
// A hint is the system id, the widget word, the driver id (or null) and the
// rung to start at: never a host, a field, a label or a value. Only "typed"
// is ever a start: rung 3 (Chrome's own keys) needs the user's "Allow
// typing", so a hint never skips to it. A hint only reorders the ladder:
// the box is still read back, climbs or is put back as before, so a bad
// hint costs a moment, never a wrong value.

export const START = "typed";
/**
 * The share of fills that use no hint at all (the usual ladder from rung 1).
 * A box typed because a hint said so holds as "typed" whatever the truth, so
 * the app never counts it (services/fill_know_how.py); these held-out fills
 * are what keep testing a hint, so one that stops being right turns off.
 */
export const HOLD_OUT = 0.2;
/** The record's widget words a typed start can help (text, textarea, a spin date part). */
export const WIDGETS = new Set(["text", "textarea", "date"]);
export const MAX_HINTS = 500;
const SYSTEM = /^[a-z][a-z0-9_]{0,31}$/;
const DRIVER = /^[a-z][a-z0-9_]{0,23}$/;
const KEYS = ["driver", "start", "system", "widget"];

/** One hint, or null when anything in it is not an id or word of Job Catcher's own. */
function cleanHint(h) {
  if (!h || typeof h !== "object" || Array.isArray(h)) return null;
  if (Object.keys(h).sort().join() !== KEYS.join()) return null;
  if (typeof h.system !== "string" || !SYSTEM.test(h.system) || h.system === "generic") return null;
  if (!WIDGETS.has(h.widget) || h.start !== START) return null;
  if (h.driver !== null && (typeof h.driver !== "string" || !DRIVER.test(h.driver))) return null;
  return { system: h.system, widget: h.widget, driver: h.driver, start: START };
}

/**
 * The served body checked: `{ok, enabled, hints}`. Not the shape at all
 * (`ok: false`): the last good one stays. A hint with anything unknown in it
 * is dropped alone.
 */
export function validateKnowHow(raw) {
  if (!raw || typeof raw !== "object" || typeof raw.enabled !== "boolean" || !Array.isArray(raw.hints)) return { ok: false };
  if (!raw.enabled) return { ok: true, enabled: false, hints: [] };
  const hints = raw.hints.slice(0, MAX_HINTS).map(cleanHint).filter(Boolean);
  return { ok: true, enabled: true, hints };
}

/**
 * The hints one fill uses: this page's system's, or none when the fill is
 * held out (`roll`, 0 to 1, under HOLD_OUT).
 */
export function hintsForFill(hints, system, roll) {
  return Number(roll) < HOLD_OUT ? [] : hintsFor(hints, system);
}

/** The hints for this page's system (none for "generic": every unknown site is not one site). */
export function hintsFor(hints, system) {
  if (!Array.isArray(hints) || !system || system === "generic") return [];
  return hints.filter((h) => h?.system === system);
}

/**
 * The rung a box starts at: "typed" when a hint for this page's system says
 * a box of this widget (and driver) holds only when typed, else null (the
 * usual ladder from rung 1).
 * @param {object[]} here  hintsFor(...) of this page
 * @param {{widget: string, driver?: string|null, typedKind: boolean, place?: boolean}} box
 *   `typedKind`: a box Job Catcher types (widgets.js TYPED_KINDS); `place`:
 *   a place box picked from its suggestions (typing it again skips the pick).
 */
export function firstRung(here, { widget, driver = null, typedKind, place = false }) {
  if (!typedKind || place || !WIDGETS.has(widget) || !here?.length) return null;
  const d = driver || null;
  return here.some((h) => h.widget === widget && (h.driver || null) === d) ? START : null;
}
