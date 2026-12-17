// How Job Catcher moves through a multi-step application (spec 085, the
// owner's 2026-12-16 request): the user's choice, one sync key
// `je_step_mode`:
//
//   - "page"  One page at a time (the default): Job Catcher fills a page,
//             then the panel shows a "Next page" button when the step is
//             ready. Nothing moves until the user presses it.
//   - "whole" The whole application, up to the review page: B2's Keep going
//             runner (presses Next by itself, stops at the review page).
//
// Not chosen yet (no key): asked once in the panel; until then it behaves as
// "page". The old switch (`je_keep_going: true`, 085 B2) becomes "whole";
// anything else is "not chosen yet".
//
// PURE (storage handed in): unit-tested in test/step-mode-085.spec.js. Read
// by autofill.entry.js (after a fill), background.entry.js (Keep going's
// gate, the migration) and the panel (the ask card, the choice in Settings).

export const STEP_MODE_KEY = "je_step_mode";
/** 085 B2's on/off switch, read only to migrate it. */
export const OLD_KEEP_GOING_KEY = "je_keep_going";
export const STEP_MODES = /** @type {const} */ (["page", "whole"]);

/**
 * The user's choice, or null when they haven't chosen yet.
 * @param {{je_step_mode?: unknown, je_keep_going?: unknown} | null | undefined} stored
 * @returns {"page"|"whole"|null}
 */
export function chosenStepMode(stored) {
  const mode = stored?.[STEP_MODE_KEY];
  if (mode === "page" || mode === "whole") return mode;
  // The old Keep going switch, on: the whole application.
  if (stored?.[OLD_KEEP_GOING_KEY] === true) return "whole";
  return null;
}

/**
 * What Job Catcher does now: the choice, or "page" until one is made.
 * @returns {"page"|"whole"}
 */
export function stepModeOf(stored) {
  return chosenStepMode(stored) || "page";
}

/**
 * After a step filled: the Keep going runner ("whole", only while keep
 * filling runs for this application, B2's gate), or the Next page button
 * ("page"). "page" mode never presses anything by itself.
 * @param {{mode: "page"|"whole", keepOn: boolean}} at
 * @returns {"run"|"button"}
 */
export function afterStepPlan({ mode, keepOn }) {
  return mode === "whole" && keepOn ? "run" : "button";
}

/** Read the choice from chrome.storage.sync (or any {get}). Never throws. */
export async function readStepMode(storage) {
  try {
    return await storage.get([STEP_MODE_KEY, OLD_KEEP_GOING_KEY]);
  } catch {
    return {};
  }
}

/**
 * Save the user's choice (the old switch goes with it).
 * @param {{set: Function, remove: Function}} storage
 * @param {"page"|"whole"} mode
 */
export async function saveStepMode(storage, mode) {
  if (mode !== "page" && mode !== "whole") return;
  await storage.set({ [STEP_MODE_KEY]: mode });
  await storage.remove(OLD_KEEP_GOING_KEY);
}

/**
 * Once, when Job Catcher starts: the old switch becomes the new choice
 * (on → "whole"; off or never set → not chosen yet, asked once). A choice
 * already made is never changed.
 * @param {{get: Function, set: Function, remove: Function}} storage
 * @returns {Promise<"page"|"whole"|null>} the choice after the migration
 */
export async function migrateStepMode(storage) {
  const stored = await readStepMode(storage);
  const had = stored?.[STEP_MODE_KEY];
  if (had === "page" || had === "whole") {
    if (OLD_KEEP_GOING_KEY in (stored || {})) await storage.remove(OLD_KEEP_GOING_KEY);
    return had;
  }
  const mode = chosenStepMode(stored);
  if (mode) await storage.set({ [STEP_MODE_KEY]: mode });
  if (OLD_KEEP_GOING_KEY in (stored || {})) await storage.remove(OLD_KEEP_GOING_KEY);
  return mode;
}
