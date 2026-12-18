// "Use saved answer" (spec 090 FR-301): the saved words fitted to the box
// before they go in. PURE (no DOM writes): unit-tested in
// test/saved-fit-090.spec.js.
//
// - A list or a set of buttons: the ONE choice that says it ("4 days" →
//   "4", "4 days", "4 days a week"; a number in a plain range "3-5"); none
//   fits → null, and the panel shows the choices as taps instead.
// - A number box: the number only ("4 days" → "4").
// - Anything else: the words as saved.
import { fitChoice } from "./fitChoice.js";
import { yearsOption } from "./classify/years.js";

const CHOICE_KINDS = new Set(["select", "radio", "buttons", "combobox", "checkbox_list", "chips"]);
const NUMBER = /^\s*(\d+(?:\.\d+)?)\b/;

/** Is this a box that takes a number only? */
export function numberBox(field) {
  const el = field?.el;
  const type = String(el?.getAttribute?.("type") || el?.type || "").toLowerCase();
  const mode = String(el?.getAttribute?.("inputmode") || "").toLowerCase();
  return field?.kind === "spin" || type === "number" || mode === "numeric" || mode === "decimal";
}

/**
 * The value to write for a saved answer, or null when no choice of this box
 * says it.
 * @param {{kind: string, options?: Array<{label: string}>, el?: Element}} field
 * @param {string} value the saved answer
 */
export function savedValueFor(field, value) {
  const v = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!v) return null;
  const num = NUMBER.exec(v)?.[1] || null;
  const labels = (field?.options || []).map((o) => String(o?.label ?? o ?? "")).filter(Boolean);
  if (CHOICE_KINDS.has(field?.kind) && labels.length) {
    const forms = [v, ...(num ? [num, `${num} days`, `${num} day`, `${num} years`] : [])];
    const i = fitChoice(forms, labels);
    if (i >= 0) return labels[i];
    if (num) {
      const j = yearsOption(Number(num), labels.map((label) => ({ label })));
      if (j >= 0) return labels[j];
    }
    return null;
  }
  if (numberBox(field)) return num;
  return v;
}
