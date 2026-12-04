// Which step of an application is on show (spec 053): the panel always
// matches the page. A single-page application (Workday) moves from "My
// Information" to "My Experience" at the same address, so the address alone
// can't say a step changed; the site's own current-step marker can (its
// progress bar's active step, read by stepName). A step is its address plus
// that name. PURE: unit-tested in test/panel-step-053.spec.js.
import { stepName } from "./applyPage.js";

/** The step on show: its address and the site's own name for it ("" when the site has none). */
export function stepOf(href, doc) {
  return { href: String(href || ""), name: stepName(doc) };
}

/**
 * Are two looks the same step? The same address, and the same name when both
 * have one: a name that's gone for a moment (the next step still loading)
 * is no step of its own.
 */
export function sameStep(a, b) {
  return a.href === b.href && (!a.name || !b.name || a.name === b.name);
}

/**
 * Tells `onChange` once each time the step on show changes (never for the
 * first look): another address, or another step name at the same address.
 * A name that's gone for a moment (the next step still loading) is no step
 * of its own: the last one holds until a name shows again.
 * @param {{read: () => {href: string, name: string}, onChange: (before: object, now: object) => void}} deps
 */
export function createStepWatch({ read, onChange }) {
  let seen = null;
  return {
    /** Look again; true when the step changed since the last look. */
    tick() {
      const now = read();
      if (seen === null) {
        seen = now;
        return false;
      }
      if (sameStep(seen, now)) {
        if (now.name) seen = now; // a name that showed late is this step's own
        return false;
      }
      const before = seen;
      seen = now;
      onChange(before, now);
      return true;
    },
  };
}
