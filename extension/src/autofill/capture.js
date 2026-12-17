// When the user's answers are learned (071 C-2). Learning is always
// automatic: what the user typed or picked on an application is kept as they
// move on — no extra press. This module says WHEN "moving on" happened:
//
//   - a press of the page's own Next / Continue / Save and continue / Review
//     / Submit / Apply button — "Next →", "Continue ›", "Save & continue to
//     next step", an icon button labelled "Next" included (the old exact
//     label missed them);
//   - the form's own submit, and the page going away (pagehide), as before;
//   - a one-page application moving to its next step with no click we saw
//     (stepName / address changed), and the tab hidden (visibilitychange):
//     only when the user changed something on this step ("dirty"), so a tab
//     switch never sends anything new.
//
// The Submit and Apply buttons were already moments to learn (the click
// below, and the form's submit event): they stay exactly so — never a new
// meaning. A box counts as changed only by the user's own trusted events,
// never Job Catcher's writes.
//
// PURE helpers + one wiring function that takes the document and window:
// unit-tested in test/capture-071.spec.js. `notice` (autofill.entry.js) does
// the learning itself: what changed, on an application only, sent once.

// The whole label, after its arrows and chevrons are taken off: "Save job",
// "Apply filters", "Next job" never count.
const ADVANCE =
  /^(?:next(?: step| page| section)?|(?:go|continue|proceed|move) (?:on )?to (?:the )?next(?: step| page| section)?|continue|save and continue(?: to (?:the )?next(?: step| page| section)?)?|save and next|save and proceed|review(?: (?:my |your )?application)?|submit(?: (?:my|your|the)? ?application)?|apply|send(?: (?:my|your)? ?application)?|proceed)$/;

// Arrows, chevrons and the like at either end of a label ("Next →", "‹ Back").
const EDGE = /^[\s→›»>❯➜➔➝⟶⇒▶►▸〉⟩➔➜\-–—:.!]+|[\s→›»>❯➜➔➝⟶⇒▶►▸〉⟩➔➜\-–—:.!]+$/gu;

/** A button's words, plain: lower case, "&" said "and", the arrows and chevrons at its ends gone. */
export function plainLabel(label) {
  return String(label || "")
    .replace(/\s+/g, " ")
    .replace(EDGE, "")
    .replace(/\s*&\s*/g, " and ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Does this label move an application on? (Its whole wording, never part of a longer one.) */
export function isAdvanceLabel(label) {
  const raw = String(label || "").replace(/\s+/g, " ").trim();
  if (!raw || raw.length > 48) return false;
  return ADVANCE.test(plainLabel(raw));
}

/** The words a button shows, or, when it shows only an icon or an arrow, its aria-label / title. */
export function buttonLabel(el) {
  if (!el) return "";
  const shown = String(el.value && el.tagName === "INPUT" ? el.value : el.textContent || "").replace(/\s+/g, " ").trim();
  if (plainLabel(shown)) return shown;
  return String(el.getAttribute?.("aria-label") || el.getAttribute?.("title") || "").replace(/\s+/g, " ").trim();
}

const BUTTONS = 'button, [role="button"], input[type="submit"], input[type="button"]';

/** The page's own button in a click's path (never Job Catcher's own on-page UI), or null. */
export function advanceButtonIn(path) {
  const list = Array.isArray(path) ? path : [];
  if (list.some((n) => /^JEC-UI-/i.test(n?.tagName || ""))) return null;
  const b = list.find((n) => n?.matches?.(BUTTONS));
  return b && isAdvanceLabel(buttonLabel(b)) ? b : null;
}

/** A box the user answers in (never a button, never a hidden or file box). */
function answerBox(el) {
  if (!el?.matches) return false;
  if (el.matches('input[type="hidden"], input[type="file"], input[type="submit"], input[type="button"], input[type="reset"], input[type="image"], button')) return false;
  return el.matches('input, select, textarea, [contenteditable=""], [contenteditable="true"], [role="combobox"], [role="listbox"], [role="radio"], [role="checkbox"], [role="textbox"]');
}

/** The tab hidden learns only answers left as they are this long after the last edit (071 C-2 review): never a half-typed one. */
export const HIDDEN_QUIET_MS = 5000;
/**
 * How long after the user's last keystroke or pick their answers are read
 * and kept anyway (074 C): a force-closed browser fires no pagehide.
 */
export const IDLE_KEEP_MS = 2000;

/**
 * The learning moments, without the DOM: `dirty` is set by the user's own
 * change to a box (trusted, never Job Catcher's write), and a moment that
 * isn't a press (step change, tab hidden) learns only when it's set.
 * `notice(reason)` is told why: "advance" (Next / Continue / Submit),
 * "leave" (the form's submit, the page going away), "step" (a one-page
 * application drew its next step: the caller learns only what was read
 * before it), "hidden" (the tab hidden, the answers untouched for
 * HIDDEN_QUIET_MS).
 * `onDirty`: the user just changed a box — the caller reads what they
 * answered now, while this step's boxes are still on the page (a one-page
 * application can swap them out before its step change is seen).
 * `onIdle` (074 C): IDLE_KEEP_MS after the user's last keystroke or pick
 * (a box finished: left, or typing stopped) — the caller keeps what they
 * answered without waiting for a Next or the page going away. Never on
 * every keystroke; it changes nothing about the other moments.
 * @param {{notice: (reason: string) => void, onDirty?: () => void, onIdle?: () => void, now?: () => number, timers?: {set: Function, clear: Function}}} deps
 */
export function createCapture({ notice, onDirty = () => {}, onIdle = null, now = Date.now, timers = { set: (f, ms) => setTimeout(f, ms), clear: (t) => clearTimeout(t) } }) {
  let dirty = false;
  let editedAt = 0;
  let idleTimer = null;
  const waitIdle = () => {
    if (!onIdle) return;
    timers.clear(idleTimer);
    idleTimer = timers.set(() => {
      idleTimer = null;
      if (now() - editedAt >= IDLE_KEEP_MS) onIdle();
      else waitIdle();
    }, IDLE_KEEP_MS);
  };
  const dirtied = () => {
    dirty = true;
    editedAt = now();
    onDirty();
    waitIdle();
  };
  // Boxes typed in since their last change / blur.
  const typing = new Set();
  const learn = (reason) => {
    dirty = false;
    typing.clear();
    timers.clear(idleTimer);
    idleTimer = null;
    notice(reason);
  };
  return {
    get dirty() {
      return dirty;
    },
    /** Is the user still typing in this box (typed in, not left nor changed yet)? (074 C) */
    typingIn(el) {
      return typing.has(el);
    },
    /** The user changed this step's answers (a trusted change / blur). */
    markDirty() {
      dirtied();
    },
    /**
     * A trusted event in the page. `ours`: Job Catcher wrote / typed into
     * that box itself (its keys are trusted too: widgets.js trustedFor).
     * input → typing; change, or leaving a box typed in → dirty.
     */
    onEvent(e, { ours = false } = {}) {
      if (!e?.isTrusted || ours) return;
      const el = e.composedPath?.()[0] || e.target;
      if (!answerBox(el)) return;
      if (e.type === "input") {
        typing.add(el);
        editedAt = now();
        waitIdle();
      } else if (e.type === "change") {
        typing.delete(el); // changed: that box is finished
        dirtied();
      }
      else if (e.type === "focusout" && typing.has(el)) {
        typing.delete(el);
        dirtied();
      }
    },
    /** A press of the page's Next / Continue / Submit…: always a moment to learn (as before). */
    onAdvance: () => learn("advance"),
    /** The form's own submit, the page going away: always (as before). */
    onLeave: () => learn("leave"),
    /**
     * The step on show changed (a one-page application's next step). Call it
     * BEFORE the session forgets the old step's boxes. Learns only when the
     * user changed something.
     */
    onStepChange() {
      if (dirty) learn("step");
    },
    /**
     * The tab was hidden: learns only when the user changed something, and
     * nothing was typed or changed in the last HIDDEN_QUIET_MS (a half-typed
     * answer is never learned; it stays for the next moment).
     */
    onHidden() {
      if (dirty && typing.size === 0 && now() - editedAt >= HIDDEN_QUIET_MS) learn("hidden");
    },
  };
}

/**
 * Wire the learning moments into a page. Replaces autofill.entry.js's old
 * watchForAdvance (click + submit + pagehide); adds tab-hidden and the
 * user's change / blur (the step change is the caller's: its step watch
 * calls capture.onStepChange()).
 * @param {{doc: Document, win: Window, capture: ReturnType<typeof createCapture>, ours?: (el: Element) => boolean}} deps
 *   `ours`: Job Catcher is writing that box (widgets.js trustedFor / writingNow).
 * @returns {() => void} unwire
 */
export function watchCapture({ doc, win, capture, ours = () => false }) {
  // As before: any press of the page's own button. (Job Catcher presses Next
  // itself only with Keep going on, spec 085 B2: learned the same way.)
  const onClick = (e) => {
    if (advanceButtonIn(e.composedPath?.() || [])) capture.onAdvance();
  };
  const onSubmit = () => capture.onLeave();
  const onHide = () => capture.onLeave();
  const onVisible = () => {
    if (doc.visibilityState === "hidden") capture.onHidden();
  };
  const onEdit = (e) => capture.onEvent(e, { ours: !!ours(e.composedPath?.()[0] || e.target) });
  doc.addEventListener("click", onClick, true);
  doc.addEventListener("submit", onSubmit, true);
  win.addEventListener("pagehide", onHide);
  doc.addEventListener("visibilitychange", onVisible);
  for (const t of ["input", "change", "focusout"]) doc.addEventListener(t, onEdit, true);
  return () => {
    doc.removeEventListener("click", onClick, true);
    doc.removeEventListener("submit", onSubmit, true);
    win.removeEventListener("pagehide", onHide);
    doc.removeEventListener("visibilitychange", onVisible);
    for (const t of ["input", "change", "focusout"]) doc.removeEventListener(t, onEdit, true);
  };
}
