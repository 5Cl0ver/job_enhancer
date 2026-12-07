/**
 * Month and year boxes (spec 056 D1): what a person types, read the way they
 * meant it, or a plain reason it can't be saved. A box is never quietly
 * emptied: "Feb" is February, "13" or "twenty" is a message, not a blank.
 */

const MONTHS = "january february march april may june july august september october november december".split(" ");

/** A box's reading: the number to save (null: left empty), or why it can't be saved. */
export type Reading = { ok: true; value: number | null } | { ok: false; why: string };

/** "3", "03", "Mar", "March", "sept" → 3 / 9; "" → empty; anything else → why not. */
export function readMonth(text: string): Reading {
  const t = text.trim().toLowerCase().replace(/\.$/, "");
  if (!t) return { ok: true, value: null };
  if (/^\d{1,2}$/.test(t)) {
    const n = Number(t);
    return n >= 1 && n <= 12 ? { ok: true, value: n } : { ok: false, why: "A month is 1 to 12." };
  }
  const i = MONTHS.findIndex((full) => t === full || t === full.slice(0, 3));
  if (i >= 0) return { ok: true, value: i + 1 };
  if (t === "sept") return { ok: true, value: 9 };
  return { ok: false, why: "Type the month as a number, 1 to 12." };
}

/** "2023" → 2023; "" → empty; "23", "20233" or words → why not. */
export function readYear(text: string): Reading {
  const t = text.trim();
  if (!t) return { ok: true, value: null };
  if (/^\d{4}$/.test(t)) {
    const n = Number(t);
    if (n >= 1900 && n <= 2100) return { ok: true, value: n };
  }
  return { ok: false, why: "Type the year with 4 numbers, like 2023." };
}

/** How a saved number shows in its box: a month as "03", a year as is. */
export function showMonth(value: number | null | undefined): string {
  return value != null ? String(value).padStart(2, "0") : "";
}
