/**
 * The Welcome's steps (spec 061, US5): at most three.
 *   1  How it fits (the four pieces) + your résumé
 *   2  What you want (titles, place, pay)
 *   3  Get Job Catcher (+ Inbox and Claude, optional)
 * Accounts that saved a step under the old four-step Welcome (0–4) are
 * clamped into 1–3, so an old saved step or an old `?step=` link never opens
 * a step that isn't there.
 */
export const WELCOME_STEPS = 3;

export const WELCOME_TITLES: Record<number, string> = {
  1: "How it fits",
  2: "What you want",
  3: "Get Job Catcher",
};

/** Any saved or asked-for step, as one of 1–3 (junk → 1). */
export function clampStep(n: unknown): number {
  const v = typeof n === "number" ? n : Number(n);
  if (!Number.isFinite(v)) return 1;
  return Math.min(WELCOME_STEPS, Math.max(1, Math.trunc(v)));
}
