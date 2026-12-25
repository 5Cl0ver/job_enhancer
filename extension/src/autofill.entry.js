// Autofill, in every frame of every https page (spec 015, 016). Nothing is
// drawn on the page but the outlines on the fields it filled: everything is
// managed from the side panel and the toolbar icon (spec 016, a user decision).
//
// Each frame tells the background whether it holds a form worth filling, so
// the panel can offer Autofill on any page with one, whatever its address, and
// the toolbar icon shows ⚡. A press (panel, toolbar or shortcut) fills every
// frame with a form instantly, from the copy of your details the extension
// keeps, then the app's AI answers what's left; progress and the result go to
// the panel as one status line. It NEVER submits.
//
// The work happens in src/autofill/: scan.js (find fields) → resolve.js (decide)
// → widgets.js (write + read back) → session.js (the fill, Fix, Undo).
import { claimPage, runtimeGone, sweepLegacy } from "./orphan.js";
import { pushLearnings } from "./background/learnQueue.js";
import { removeUi } from "./ui/onpage.js";
import { guardTrusted, hasValue, readField, setTrustedDriver, shownValue, trustedFor, writingNow, writtenValue } from "./autofill/widgets.js";
import { twinSelect } from "./autofill/fitChoice.js";
import { isPlaceholderOption } from "./autofill/classify/answers.js";
import { LEGAL_QUESTION, PRIVATE, fieldGuard, profileKeyFor, profileValues } from "./autofill/classify/profileKeys.js";
import { isHealthQuestion, isLegalQuestion } from "./autofill/classify/learnMeaning.js";
import { hiddenFrameCount, reviewBoxes } from "./autofill/reviewSnap.js";
import { secretField, secretValueIn, withoutSecrets } from "./autofill/classify/secrets.js";
import { hidePrivate, privateBoxes, showPrivate } from "./autofill/privateShown.js";
import { boxOf } from "./autofill/privateBox.js";
import { fingerprintOf, matchTaught } from "./autofill/fingerprint.js";
import { createPicker } from "./autofill/pick.js";
import { frameReport } from "./autofill/report.js";
import { bareUrl, snapshotHtml } from "./autofill/recording.js";
import { collectFields, fieldId, hasOwnQuestion, questionFor, rowHeadingOnly, shadowOf } from "./autofill/scan.js";
import { companyKnown, learnsHere, siteKey } from "./autofill/hosts.js";
import { learnKeyFor, resolve } from "./autofill/resolve.js";
import { createSession, keptAnswers, ownQuestionKey, pointRefusal, ruleDecisionFor } from "./autofill/session.js";
import { buildVotes } from "./autofill/votes.js";
import { cleanRecord, hostOf, newRecordId, stepKindOf, systemOf } from "./autofill/fillRecord.js";
import { createResolveClient, matcherMode } from "./autofill/profile/resolveClient.js";
import { noticeFrom } from "./autofill/profile/save.js";
import { runShadow } from "./autofill/profile/shadow.js";
import { PACKET_MAX, atsOf, postingTextOf } from "./autofill/classify/aiPacket.js";
import { watchForSubmit } from "./autofill/track.js";
import { pageFacts } from "./pageFacts.js";
import { watchSubmits } from "./autofill/submitWatch.js";
import { createStepWatch, sameStep, stepOf } from "./autofill/pageStep.js";
import { watchApplyPresses } from "./autofill/applyClick.js";
import { advanceButtonIn, createCapture, watchCapture } from "./autofill/capture.js";
import { extractFromJsonLd } from "./extract/jsonld.js";

/** The hiring company in the page's own job data (JSON-LD), or "". */
function pageJobCompany(doc) {
  try {
    return extractFromJsonLd(doc, location.href)?.company || "";
  } catch {
    return "";
  }
}
import { startApplyMode } from "./autofill/applyMode.js";
import { choicesOf, pageAnswers, stepName } from "./autofill/applyPage.js";
import { boxForFix, finalSubmitShown, stepBoxes } from "./autofill/stepSheet.js";
import { editKey, fillSections, inWorkdaySection, isWorkdaySections } from "./autofill/sections/index.js";
import { whileWorking } from "./autofill/keepAlive.js";
import { USER_EVENTS, createUserWatch, decideAfterFill, nextPageState, pressAndWait, snapshotBoxes, stepKeyOf, typingInFocus } from "./autofill/keepGoing.js";
import { STEP_MODE_KEY, afterStepPlan, readStepMode, stepModeOf } from "./autofill/stepMode.js";

// This copy owns the page (see orphan.js): drop what older copies drew.
const isCurrent = claimPage("autofill");
for (const el of document.querySelectorAll("#jec-autofill, #jec-remember, #jec-autofill-panel, #jec-review-panel, #jec-autofill-style")) {
  el.remove(); // 0.28 and 0.29, before the shadow-root pill
}
removeUi("autofill"); // the on-page pill of 0.30–0.31
sweepLegacy("#je-autofill-btn, #je-remember-btn, #je-autofill-panel, #je-review-panel, #je-autofill-style");

const TOP = window === window.top;

/** sendMessage that never throws (an orphaned copy just gets null). */
function send(msg) {
  try {
    return Promise.resolve(chrome.runtime.sendMessage(msg)).catch(() => null);
  } catch {
    return Promise.resolve(null);
  }
}

// The user's own press on an Apply that leaves for the company's site (spec
// 040): the background carries the saved job along only right after one.
watchApplyPresses(document, () => {
  if (isCurrent()) send({ type: "applyPressed" });
});

// ---- Pop-ups ------------------------------------------------------------------
// While a pop-up holding a form is open, only its fields are filled: what's
// behind it is out of sight, and may be another form (spec 016, research R9).

const MODALS =
  'dialog[open], [aria-modal="true"], [role="dialog"], [role="alertdialog"], mat-dialog-container, sdf-dialog, sdf-modal, sdf-focus-pane[data-sdf-modal]';
// Boxes a person types into: a cookie-preferences pop-up (only switches) or a
// date picker (month and year lists) never counts.
const TEXTISH = "input:not([type]), input[type=text], input[type=email], input[type=tel], input[type=url], textarea";

/** Really on screen: not hidden, not see-through, not parked off the page. */
function showing(el) {
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) return false;
  const s = getComputedStyle(el);
  return s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0.05;
}

const BLOCKING = 'dialog[open], [aria-modal="true"], mat-dialog-container, sdf-dialog, sdf-modal, sdf-focus-pane[data-sdf-modal]';
const ANY_BOX = "input:not([type=hidden]):not([type=submit]):not([type=button]), select, textarea, [role=combobox]";

// The application pop-up a press filled (LinkedIn Easy Apply: one pop-up,
// its steps drawn in it one after another, 053). Its next steps are the same
// application: they count as one, and keep filling fills them as they come.
// Known by the element itself, or — drawn again — by its own heading.
let keptPopup = null;

/** What a pop-up calls itself: its labelling heading, else its first heading. */
function popupName(el) {
  const by = el.getAttribute("aria-labelledby");
  const h = (by && document.getElementById(by.split(/\s+/)[0])) || el.querySelector("h1, h2, h3");
  return (h?.textContent || el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
}

function keepPopup(el) {
  keptPopup = el ? { el, name: popupName(el) } : null;
}

function samePopup(el) {
  if (!keptPopup || !el) return false;
  if (el === keptPopup.el) return true;
  return !keptPopup.el.isConnected && !!keptPopup.name && popupName(el) === keptPopup.name;
}

function openModal() {
  const shown = [...document.querySelectorAll(MODALS)].filter((el) => {
    if (!showing(el)) return false;
    // A blocking pop-up (it hides the page) with any box at all; any other
    // dialog only with two boxes to type in (not a cookie banner's switches).
    // (The pop-up a press filled counts the same way: its later steps may
    // ask only Yes/No questions — LinkedIn Easy Apply, 053.)
    if (el.matches(BLOCKING) || samePopup(el)) return [...el.querySelectorAll(ANY_BOX)].some((c) => c.getClientRects().length);
    return [...el.querySelectorAll(TEXTISH)].filter(showing).length >= 2;
  });
  // The innermost, last-opened one (a pop-up inside a page-wide wrapper).
  return shown.filter((el) => !shown.some((o) => o !== el && el.contains(o))).pop() || null;
}

// Boxes the user typed in or chose on this page (spec 020): a fill never
// changes them. Only a REAL change counts — a trusted input/change (or a
// choice made with a click) while Job Catcher isn't writing, leaving the box
// different from what Job Catcher last put there and from what it held
// before the user touched it. Focus and blur alone never count (Job
// Catcher's own focus moves fire trusted blurs). Remembered per tab by where
// the box is, so a page that redraws its rows (Workday's Back, a resumed
// draft) still knows: a box showing what the user left in it is theirs.
const userEdited = new WeakSet();
const beforeUser = new WeakMap(); // box → what it held when the user started on it
let savedEdits = {}; // where → what the user left there (this tab, this site)
const CONTROL = 'input, textarea, select, [role="combobox"], [contenteditable="true"], button[aria-haspopup]';
// A list drawn by the page (a button that opens it, a box that says it is one).
const DRAWN_LIST = 'button[aria-haspopup], [role="combobox"]:not(input)';
const controlOf = (e) => (e.composedPath?.()[0] || e.target)?.closest?.(CONTROL) || null;

// Spec 093: a password box, a box any of whose words (label, name, id,
// group, placeholder) asks for a secret, or a box that holds a Social
// Security number: nothing typed there is remembered, not even for this tab.
function privateEdit(el, value) {
  if (String(el.getAttribute?.("type") || "").toLowerCase() === "password") return true;
  try {
    const box = boxOf(el, questionFor);
    return !!secretField(box) || secretValueIn(box, value);
  } catch {
    return true; // a box that cannot be read is never remembered
  }
}

function rememberEdit(el) {
  try {
    const key = editKey(el);
    if (!key) return;
    const value = shownValue(el);
    // A Social Security number is the user's to type and nothing of Job
    // Catcher's to keep (spec 092): that box is not remembered at all, and
    // anything kept for it earlier is forgotten.
    if (privateEdit(el, value)) {
      delete savedEdits[key];
      send({ type: "userEdit", key, forget: true });
      return;
    }
    savedEdits[key] = value;
    send({ type: "userEdit", key, value });
  } catch {
    /* a box gone mid-way */
  }
}

/** Did the user really change this box (not Job Catcher, not just a visit)? */
function reallyChanged(el) {
  const now = shownValue(el);
  if (now === writtenValue(el)) return false;
  return !beforeUser.has(el) || now !== beforeUser.get(el);
}

// When the user last pressed (or used the keys in) each drawn list or one of
// its choices (spec 060): such a list's choice is theirs only when made
// after they did — never for a press elsewhere on the page (its Next).
const touchedAt = new WeakMap();
const CHOICE_PART = 'button, [role="combobox"], [role="radio"], [role="option"], [role="menuitemradio"]';
function noteTouch(e) {
  const target = e.composedPath?.()[0] || e.target;
  const now = Date.now();
  const part = target?.closest?.(CHOICE_PART);
  if (part) touchedAt.set(part, now);
  // A choice in a list drawn elsewhere on the page: the list's own box.
  const list = target?.closest?.('[role="listbox"], [role="menu"]');
  if (!list) return;
  const owner =
    (list.id && document.querySelector(`[aria-controls="${CSS.escape(list.id)}"], [aria-owns="${CSS.escape(list.id)}"]`)) ||
    (() => {
      const open = document.querySelectorAll('[aria-expanded="true"]');
      return open.length === 1 ? open[0] : null; // only when it's the one list open
    })();
  if (owner) touchedAt.set(owner, now);
}
function startTouch(e) {
  if (!e.isTrusted || writingNow()) return;
  noteTouch(e);
  const el = controlOf(e);
  if (el && !beforeUser.has(el)) beforeUser.set(el, shownValue(el));
}
for (const type of ["keydown", "pointerdown", "paste", "drop"]) document.addEventListener(type, startTouch, true);

// An address box the user types in mid-fill is theirs too: the end of the
// fill never writes over it (spec 041 review). Job Catcher's own writes are
// never trusted events.
const EMAIL_BOX = 'input[type="email"], input[autocomplete~="email"], input[name*="mail" i], input[id*="mail" i]';
function noteUser(e) {
  // Chrome's own keys Job Catcher sent (rung 3, 071 B) are trusted too: never the user's.
  if (!e.isTrusted || trustedFor(controlOf(e)) || (writingNow() && !(e.type === "input" && controlOf(e)?.matches?.(EMAIL_BOX)))) return;
  const el = controlOf(e);
  if (!el || !reallyChanged(el)) return;
  userEdited.add(el);
  noteQuestion(el);
  if (e.type === "change") rememberEdit(el);
  refreshReport();
}

// The question each box was answered under (071 C-2 review): a page that
// re-uses the same box for another question on its next step (React) never
// passes the old answer's "the user's own" on to the new question's default.
const editedAs = new WeakMap();
function noteQuestion(el) {
  if (editedAs.has(el)) return;
  try {
    editedAs.set(el, questionFor(el));
  } catch {
    /* no question to read: nothing to compare later */
  }
}
/** A new step drawn in place: a box re-used for another question is no longer the user's. */
function forgetReusedBoxes() {
  for (const el of document.querySelectorAll(CONTROLS)) {
    if (!editedAs.has(el)) continue;
    let now = "";
    try {
      now = questionFor(el);
    } catch {}
    if (now === editedAs.get(el)) continue;
    editedAs.delete(el);
    userEdited.delete(el);
    beforeUser.delete(el);
  }
}
for (const type of ["input", "change"]) document.addEventListener(type, noteUser, true);
// A list drawn as a button: its choice shows in the button once made.
document.addEventListener(
  "click",
  (e) => {
    if (!e.isTrusted || writingNow() || trustedFor(e.composedPath?.()[0] || e.target)) return;
    const target = e.composedPath?.()[0] || e.target;
    // The list's own box, or (a click on one of its choices) the box whose
    // list is open (089: BambooHR's "Highest Education Obtained", fixed by
    // hand, was written over by the next redraw's fill).
    let btn = target?.closest?.(DRAWN_LIST);
    if (!btn) {
      const list = target?.closest?.('[role="listbox"], [role="menu"]');
      const owner =
        list &&
        ((list.id && document.querySelector(`[aria-controls="${CSS.escape(list.id)}"], [aria-owns="${CSS.escape(list.id)}"]`)) ||
          (() => {
            const open = document.querySelectorAll('[aria-expanded="true"]');
            return open.length === 1 ? open[0] : null;
          })());
      btn = owner?.closest?.(DRAWN_LIST) || owner?.closest?.(CONTROL) || null;
    }
    if (!btn) return;
    // Its choice shows a moment after the click (or after a pick from its open list): looked for a few times.
    const look = () => {
      if (writingNow() || !btn.isConnected || !reallyChanged(btn)) return false;
      // The <select> kept beside a drawn list (BambooHR's) is the box a fill writes: the user's too.
      for (const el of [btn, twinSelect(btn)].filter(Boolean)) {
        userEdited.add(el);
        noteQuestion(el);
      }
      rememberEdit(btn);
      capture.markDirty(); // a choice the page sees no change for: still the user's (071 C-2)
      snapTyped(400);
      return true;
    };
    for (const ms of [600, 1500, 4000]) setTimeout(() => !userEdited.has(btn) && look(), ms);
  },
  true,
);
// Ant Design's dropdowns (Dayforce, spec 041): the user's ✕ (clear) and the
// user's pick from its pop-up are clicks, never typing in its box — still the
// user's own choice, so a fill never changes that box again. Seen as the
// pointer goes down: Ant clears on mousedown and the ✕ is gone by the click.
// A trusted press is always the user's (Job Catcher's own clicks never are),
// even a moment after Job Catcher wrote something.
function antChoice(box) {
  if (!box) return;
  userEdited.add(box);
  noteQuestion(box);
  capture.markDirty(); // 071 C-2: the user's own pick, learned as they move on
  snapTyped(400);
  // Kept for the tab once the choice shows (a redrawn step still knows it's theirs).
  setTimeout(() => rememberEdit(box), 300);
}
document.addEventListener(
  "pointerdown",
  (e) => {
    if (!e.isTrusted || trustedFor(e.composedPath?.()[0] || e.target)) return;
    const target = e.composedPath?.()[0] || e.target;
    const clear = target?.closest?.(".ant-select-clear, .rc-select-clear");
    const pick = !clear && target?.closest?.(".ant-select-item-option, .rc-select-item-option");
    let box = clear ? clear.closest(".ant-select, .rc-select")?.querySelector('input[role="combobox"]') : null;
    if (pick) {
      const list = pick.closest(".ant-select-dropdown, .rc-select-dropdown")?.querySelector('[role="listbox"][id]');
      box = list ? document.querySelector(`[aria-controls="${CSS.escape(list.id)}"]`) : null;
    }
    antChoice(box);
  },
  true,
);
// A pick with the keyboard: Enter while its list is open.
document.addEventListener(
  "keydown",
  (e) => {
    if (!e.isTrusted || trustedFor(e.composedPath?.()[0] || e.target) || e.key !== "Enter" || e.isComposing) return;
    const box = (e.composedPath?.()[0] || e.target)?.closest?.('.ant-select input[role="combobox"], .rc-select input[role="combobox"]');
    if (box?.getAttribute("aria-expanded") !== "true") return;
    // Only when an option is picked by it (the one the keys moved to).
    const list = document.getElementById(box.getAttribute("aria-controls") || "")?.closest(".ant-select-dropdown, .rc-select-dropdown");
    if (list?.querySelector(".ant-select-item-option-active, .rc-select-item-option-active")) antChoice(box);
  },
  true,
);
function isUsers(el) {
  if (userEdited.has(el)) return true;
  try {
    const key = editKey(el);
    return !!key && key in savedEdits && savedEdits[key] === shownValue(el);
  } catch {
    return false;
  }
}

// Rung 3 of the write ladder (071 B): Chrome's own keys and clicks, sent by
// the background while a fill press runs; this frame says where and what.
setTrustedDriver({ run: (ops) => send({ type: "trustedInput", ops }) });
// While it drives, a real press or click by the user anywhere but the box it
// aims at is stopped before the page sees it, and rung 3 ends for the press.
for (const type of ["pointerdown", "mousedown", "mouseup", "click"]) window.addEventListener(type, guardTrusted, true);
const TYPING_NOTE = "Typing like you… Chrome shows a “debugging this browser” bar while it types.";

const session = createSession({
  send,
  // Is Chrome's own typing allowed (the optional permission, the user's setting)?
  trusted: { state: () => send({ type: "trustedState" }).then((r) => r?.state || "off") },
  // The panel's line says so before the bar shows.
  onTrusted: () => status({ phase: "filling", done: 0, total: 0, note: TYPING_NOTE }, { now: true }),
  // Workday's résumé rows (jobs, schools, languages…) are filled by sections/.
  skipField: (f) => inWorkdaySection(f.el),
  userEdited: isUsers,
  // An answer the panel just kept (a card's Fix): this page's copy says it at once.
  onSaved: (answers) => keptNow(answers),
  userTouchedSince: (el, at) => (touchedAt.get(el) || 0) >= at,
  // The user pressed or typed in this box at some point (any box, not only lists).
  userStartedOn: (el) => beforeUser.has(el),
  scope: openModal,
  // Any box, never seen before (085 B1): read and written only with the
  // answer matcher's switch on (off: every box as before).
  universal: () => {
    try {
      return matcherMode(lastCopy) === "on";
    } catch {
      return false; // (before the profile's copy is first read)
    }
  },
  // Each file box tried, kept for the tab (spec 037): never attached twice.
  onFileTried: (key, state) => send({ type: "fileTried", key, state }),
});

// The panel always matches the page (spec 053): when the step on show
// changes (another address, or the site's own step marker at the same
// address: Workday's Save and Continue), the last step's records go here
// and in the panel, and its "Done" with them.
const stepNow = () => stepOf(location.href, document);
const steps = createStepWatch({
  read: stepNow,
  onChange: () => {
    // What the user answered on the step just left is learned FIRST (071
    // C-2), before the session forgets its boxes — a one-page application's
    // next step with no Next press we saw.
    capture.onStepChange();
    // A box the page re-used for another question is no longer the user's (071 C-2 review).
    forgetReusedBoxes();
    // The step was left: its fill record is done, as it last was (spec 060).
    syncRecord({ final: true });
    stepSeq++;
    sayStep();
    session.newStep();
    // The box the user was in was on the last step (074).
    focusedId = "";
    clearInterval(leaveTimer);
    lastReported = "";
    lastReport = { filled: 0, need: 0, already: 0 };
    // Only a frame that showed a form or was filled speaks for the tab: an
    // ad's or a chat widget's frame changing address never clears its line.
    if (lastSent || usedHere) send({ type: "stepChanged" });
  },
});

let state = "idle"; // idle | busy
let lastReport = { filled: 0, need: 0, already: 0 };
// Keep filling (spec 015, Story 4): each later step of the same application
// fills as it appears. It starts with a press when SUPER AUTOFILL is on (the
// panel's checkbox, on by default, kept in chrome.storage.sync so every
// computer has it — spec 018); off, nothing fills without a press.
// Remembered per tab and APPLICATION by the background (spec 044: its saved
// job, else its address without the step part), so it carries across loads
// of that application's steps and ends when the job changes.
let keepOn = false;
let keepAt = ""; // the address keep filling was last confirmed for
let keepUserOff = false; // switched off in the panel: a press doesn't turn it back on
let usedHere = false; // autofill ran on this page (learning only notices then)
let filledAt = ""; // the address a press filled an application on (its later steps in place stay one)
let lastStep = "";
let lastCopy = null; // the profile's answers, for noticing typed ones

/**
 * Answers just kept from the panel go into this page's copy at once (089:
 * the "This box" card kept offering the old "Yes" after the user chose No,
 * until the page was loaded again). Same key: the new answer replaces it.
 */
function keptNow(answers) {
  if (!lastCopy || !Array.isArray(answers) || !answers.length) return;
  const keys = new Set(answers.map((a) => a?.question_key).filter(Boolean));
  lastCopy.answers = [...(lastCopy.answers || []).filter((a) => !keys.has(a.question_key)), ...answers.filter((a) => a?.question_key).map((a) => ({ ...a, source: "you" }))];
}
let lastDecider = null; // the answer matcher of the last fill (084, mode on): what the page then teaches, "Which is this?"
// The page `lastCopy` was read on: another page reads it again (spec 040).
let lastCopyAt = "";
const choicesSeen = new Map(); // a dropdown's choices, once the fill opened it (spec 033)
let taughtHere = []; // boxes the user taught on this site (spec 017)

// ---- Status for the side panel ------------------------------------------------

let statusAt = 0;
let lastStatus = null;
/** What this frame is doing, for the panel's status line (throttled). */
function status(s, { now = false } = {}) {
  lastStatus = s;
  if (!now && s.phase === "filling" && Date.now() - statusAt < 150) return;
  statusAt = Date.now();
  send({ type: "fillStatus", status: s });
}

/** A long step: its last "filling" status said again every 5 s while it runs (spec 050). */
const stillFilling = (work) => whileWorking(() => lastStatus?.phase === "filling" && status(lastStatus, { now: true }), work);
/** A step's progress line ("Adding skills 12 of 40…"). */
const progress = (note) => status({ phase: "filling", done: 0, total: 0, note }, { now: true });

// ---- Is there a form here? ------------------------------------------------------
// Asked on page changes, so kept cheap on busy pages: the full scan runs only
// when the set of form controls on screen changed (or, on a page with none in
// plain sight, at most every 10 s for forms inside components).

let checkTimer;
let lastSig = "";
let lastCheck = 0;
let lastPresence = { form: false, app: false, fields: 0, inModal: false };
let lastSent = "";
const CONTROLS = "input:not([type=hidden]):not([type=submit]):not([type=button]), select, textarea, [role=combobox]";
// When a page that's still settling is looked at again (ms after start).
const SETTLE_LOOKS = [1500, 3500, 7000, 12000, 20000];

/** Page changes are watched here; open shadow roots join it as they're found (085 E). */
let pageObserver = null;
const watchedRoots = new WeakSet();
const OBSERVE = { childList: true, subtree: true, attributes: true, attributeFilter: ["open", "hidden", "aria-hidden", "style", "class"] };

/**
 * The controls on screen, inside open shadow roots too (085 E: SmartRecruiters
 * draws every box inside its components' shadow roots, so the page's own
 * document never held one and its form was never reported). Each open shadow
 * root found is watched too: a component drawing its boxes changes nothing
 * the page's document observer sees.
 */
function shownControls() {
  const out = [];
  const walk = (root) => {
    for (const el of root.querySelectorAll("*")) {
      if (el.matches(CONTROLS) && el.getClientRects().length) out.push(el);
      const sr = el.shadowRoot;
      if (!sr) continue;
      if (pageObserver && !watchedRoots.has(sr)) {
        watchedRoots.add(sr);
        try {
          pageObserver.observe(sr, OBSERVE);
        } catch {
          /* a root that can't be watched is still read */
        }
      }
      walk(sr);
    }
  };
  walk(document);
  return out;
}

function presenceNow() {
  // Count only controls on screen: a form opened later (a pop-up) changes it.
  // Which ones, too: a page that swaps one set for another of the same size
  // (Dayforce's "Apply without an Account", spec 041) is looked at again.
  const shown = shownControls();
  const n = shown.length;
  const sig = `${location.href}|${n}|${controlsHash(shown)}`;
  const now = Date.now();
  if (sig === lastSig && (n > 0 || now - lastCheck < 10_000)) return lastPresence;
  lastSig = sig;
  lastCheck = now;
  const modal = openModal();
  const p = session.presence(taughtHere);
  // A later step of the application pop-up a press filled is that application.
  // So is a later step drawn in place at the address a press filled (Workday's
  // Save and Continue, spec 053): one essay box there is still the
  // application, never "No form on this page".
  const sameStepPage = !!filledAt && filledAt === location.href && p.fields > 0;
  lastPresence = { ...p, ...(samePopup(modal) || sameStepPage ? { form: true, app: true } : {}), inModal: !!modal };
  return lastPresence;
}

/** A cheap fingerprint of which controls are on screen (their ids, names, kinds). */
function controlsHash(els) {
  let h = 0;
  for (const el of els) {
    const part = `${el.id || el.getAttribute("name") || ""}:${el.tagName}:${el.getAttribute("type") || ""};`;
    for (let i = 0; i < part.length; i++) h = (h * 31 + part.charCodeAt(i)) | 0;
  }
  return h;
}

// What the page says about its job (spec 053: its title, company and
// requisition id), for telling which saved job it is. The top frame only, at
// most every 2 s, and sent only when it changed.
let factsSent = "";
let factsAt = 0;
function reportFacts() {
  if (!TOP) return;
  const now = Date.now();
  if (now - factsAt < 2000 && factsSent.startsWith(`${location.href}|`)) return;
  factsAt = now;
  let facts;
  try {
    facts = pageFacts(document);
  } catch {
    return;
  }
  const key = `${location.href}|${JSON.stringify(facts)}`;
  if (key === factsSent) return;
  factsSent = key;
  send({ type: "pageFacts", url: location.href, facts });
}

/** Tell the background when this frame's form appears, changes or goes. */
function check() {
  if (!isCurrent()) return;
  if (state === "busy") {
    // Mid-fill the page is ours to change: look again once it's done.
    checkTimer ||= setTimeout(() => {
      checkTimer = null;
      check();
    }, 300);
    return;
  }
  // Another step on show: the last one's records go first (spec 053).
  steps.tick();
  reportFacts();
  const p = presenceNow();
  const key = JSON.stringify([location.href, p.form, p.app, p.fields, p.inModal, !!p.signup, !!p.review]);
  if (key !== lastSent && (p.form || lastSent)) {
    lastSent = p.form ? key : "";
    send({ type: "formPresence", presence: { ...p, at: Date.now() } });
  }
  refreshReport();
  // The address changed while keep filling is on (an applicant system moving
  // in place): asked again whether it's still the same application — another
  // job's never fills without a press (spec 044).
  if (keepOn && location.href !== keepAt) {
    keepAt = location.href;
    keepOn = false;
    send({ type: "getKeepFilling" }).then((r) => {
      keepOn = !!r?.on;
      if (keepOn) check();
    });
    return;
  }
  // A new step of an application being filled: fill it too.
  if (p.app && keepOn && state !== "busy") {
    const step = session.stepFingerprint();
    if (step && step !== lastStep) {
      lastStep = step;
      run({ auto: true });
    }
  }
}

// ---- Filling ----------------------------------------------------------------

/**
 * After a fill, the panel follows the page (spec 041): a box the user filled
 * leaves "Needs you", a section saved off the page (Dayforce's Update) stays
 * counted. Sent once things are quiet, never mid-fill.
 */
let refreshTimer = null;
function refreshReport() {
  if (!usedHere) return;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    if (state !== "busy" && isCurrent()) report({ refresh: true });
  }, 700);
}

/**
 * `action`: after a panel action (Fix, Undo, Use…), never a fill's report
 * (spec 037). `refresh`: the page changed after a fill — never a fill's
 * report either, and sent only when what it says changed (spec 041).
 */
let lastReported = "";
function report({ action = false, refresh = false } = {}) {
  const r = session.report();
  lastReport = { filled: r.entries.length, need: r.need_you.filter((n) => !(n.flag && n.reason === "check")).length, already: (r.already || []).length, ...(r.review ? { review: true, checks: (r.check || []).length } : {}) };
  const said = JSON.stringify(r);
  // The fill record follows the page while its step is on show (a box the
  // user changed since is "changed by you", spec 060).
  syncRecord();
  if (refresh && said === lastReported) return r;
  lastReported = said;
  send({ type: "sessionUpdate", session: action ? { ...r, action: true } : refresh ? { ...r, refresh: true } : r });
  // One page at a time (085): a box answered from the panel may make the step ready.
  if (action || refresh) pageAgainSoon();
  sayReview();
  return r;
}

// ---- The application's review (spec 086 C) -----------------------------------
// What every box of this step shows now and who put it there, for the
// panel's "Review this application" (background/reviewLog.js): said after a
// fill or a panel action, and again as the user changes boxes. A secret is
// never read out; a self-ID, health or legal answer goes as "(your saved
// answer)". Only to this browser's background, only after a fill here.
let reviewSaid = "";
let reviewTimer = null;
const reviewSensitive = (f) => {
  const q = String(f.question || "");
  return fieldGuard(f) === "sensitive" || !!ownQuestionKey(f) || LEGAL_QUESTION.test(q) || isLegalQuestion(q, f.kind) || isHealthQuestion(q);
};
function sayReview() {
  if (!usedHere || !isCurrent()) return;
  clearTimeout(reviewTimer);
  reviewTimer = setTimeout(() => {
    if (!isCurrent() || state === "busy") return;
    let body;
    try {
      const boxes = reviewBoxes(session.scan(), {
        read: (f) => (f.kind === "file" ? session.filledEntry(f.id)?.value || "" : readField(f)),
        filledEntry: (id) => session.filledEntry(id),
        filledAll: () => session.filledAll(),
        tried: (id) => session.triedSource(id),
        secret: (f) => !!secretField(f) || PRIVATE.test(String(f.question || "")),
        sensitive: reviewSensitive,
        // 087 PR 4: a profile box the user changed offers "Update your profile?".
        profileKey: (f) => profileKeyFor(f) || null,
      });
      if (!boxes.length && !TOP) return;
      body = { url: location.href, title: document.title, step: stepName(document) || "", boxes, ...(TOP ? { hiddenFrames: hiddenFrameCount(document) } : {}) };
    } catch {
      return; // a page mid-change: the next look says it
    }
    const said = JSON.stringify(body);
    if (said === reviewSaid) return;
    reviewSaid = said;
    send({ type: "reviewBoxes", ...body });
  }, 250);
}

// ---- Fill records (spec 060, US2) ----------------------------------------------
// Each fill of a step makes one record of what happened to every box: ids
// and fixed words only, NEVER a value, a label or a question
// (autofill/fillRecord.js). It's made once the settle re-check is done, kept
// in step with the page while that step is on show, and said to be done
// when the step is left (the site's Next, another address, the page
// closing): the background sends it then, once.

/** This copy's own id and how many steps it has seen: the background numbers an application's steps by them. */
const LOAD_ID = newRecordId();
let stepSeq = 0;
/** The open record: {id, trigger, duration_ms, seen, step, flags, boxes, said}. */
let record = null;

/** The page's own step (the top frame's): every frame's record of it is numbered as that one step. */
function sayStep() {
  if (TOP && isCurrent()) send({ type: "fillStep", load: LOAD_ID, seq: stepSeq });
}

function openRecord({ auto, startedAt, seen, flags }) {
  record = { id: newRecordId(), trigger: auto ? "next_step" : "press", duration_ms: Date.now() - startedAt, seen: seen || 0, step: stepNow(), flags, boxes: [], said: "" };
  syncRecord();
}

/** Say the record again when it changed; `final`: its step was left. */
function syncRecord({ final = false } = {}) {
  if (!record || !isCurrent()) return;
  const r = record;
  if (final) record = null;
  try {
    // Read again only while its step is still on show: the next step's boxes are never this record's.
    if (sameStep(r.step, stepNow())) r.boxes = session.fillOutcomes();
  } catch {
    /* a page mid-change: the record as it last was */
  }
  const body = cleanRecord({
    client_record_id: r.id,
    system: systemOf(r.step.href),
    host: hostOf(r.step.href),
    step_kind: stepKindOf(r.boxes, r.flags),
    trigger: r.trigger,
    duration_ms: r.duration_ms,
    boxes_seen: r.seen,
    boxes: r.boxes,
  });
  // A frame that saw no box has nothing to say.
  if (!body || (!body.boxes.length && !body.boxes_seen)) return;
  const said = JSON.stringify(body);
  if (!final && said === r.said) return;
  r.said = said;
  send({ type: "fillRecord", record: body, final, load: LOAD_ID, seq: stepSeq });
}

/**
 * The copy to fill from. `nonce`: the panel's choice of files for the press
 * that started this fill (spec 040); `auto`: an automatic fill (a new step,
 * Keep filling), which never uses a choice.
 */
async function loadCopy({ auto = false, nonce = null } = {}) {
  const res = await send({ type: "getAutofillCopy", ...(auto ? { auto: true } : {}), ...(nonce ? { nonce } : {}) });
  // This Job Catcher is too old to fill (spec 060): nothing is filled.
  // (`unreachable` too: every caller that has no copy to read stops there.)
  if (res?.outdated) return { outdated: true, unreachable: true };
  // Signed out with answers given on this browser (071 C-2): those fill, nothing else.
  if (!res?.signedIn && !res?.copy) return { signedOut: true };
  if (!res.copy) return { unreachable: true };
  const fileOf = (f, fallback) => {
    if (!f?.b64) return null;
    try {
      const bytes = Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0));
      return new File([bytes], f.filename || fallback, { type: f.mime || "application/pdf" });
    } catch {
      return null; // a corrupt transfer: fill everything else
    }
  };
  const resumeFile = fileOf(res.resume, "resume.pdf");
  // The job's cover letter (spec 031): its PDF for an upload box, its text for a text box.
  const coverLetterFile = fileOf(res.coverLetter, "Cover letter.pdf");
  const copy = res.copy || {};
  lastCopyAt = location.href;
  lastCopy = {
    // Only what was given on this browser while signed out (081 B): the
    // panel says so once the user signs in, so Fill again uses the profile.
    // (Not `signedOut`: that one means no copy at all.)
    keptSignedOut: res.signedIn === false,
    values: profileValues(copy.profile, copy.email, new Date(), copy.history),
    // Never a code or password kept by an older version (spec 055).
    answers: withoutSecrets(copy.answers),
    taught: copy.taught || [],
    // The shared rule map (072 D1): which box here asks for which profile answer.
    rules: copy.rules || null,
    // Shared know-how (085-D): which boxes on which system hold only when typed.
    knowHow: copy.knowHow || [],
    history: copy.history || null,
    languages: copy.profile?.languages || [],
    resumeFile,
    // Its text, for a "paste your résumé" box (spec 040).
    resumeText: res.resume?.text || "",
    resumeId: res.resumeId || null,
    // The résumé the AI pass may read (071 C): only one this fill really
    // sends — none while the files wait for the user's pick.
    aiResumeId: res.resume && !res.holdFiles ? res.aiResumeId || null : null,
    smartBoost: res.smartBoost === true,
    coverLetterFile,
    coverLetterText: res.coverLetter?.text || "",
    // A job is suggested here and no files were chosen for this fill (spec
    // 040): the résumé and cover-letter boxes are left for the user's pick.
    holdFiles: !!res.holdFiles,
    // Which company this application is for ("have you worked for us
    // before?", spec 034): the linked saved job's, else the page's own job
    // data — never a guess from the site's address ("jj", "pg"…).
    company: res.company || pageJobCompany(document),
    // The linked saved job's pay (spec 052): {min, max, period} or null.
    pay: res.pay || null,
    // The job board the linked saved job was found on ("Indeed"), or "" (spec 053).
    foundOn: res.foundOn || "",
    // Years of work from the résumé's dated jobs (the app's one years value, spec 050 C).
    years: Number.isFinite(copy.years_experience) ? copy.years_experience : null,
    // The answer matcher (084): which path this fill takes (`off` unless the
    // bundle says so), and with it on, the career profile's answers by
    // field, the job's own ones, and the sensitive fields still to confirm.
    matcher: copy.matcher || null,
    fields: copy.fields || {},
    job_fields: copy.job_fields || [],
    needs_confirm: copy.needs_confirm || [],
    // The saved job this fill is for (084: its own answers only).
    savedJobId: res.savedJobId || null,
    // Work experience (085 C): the switch and the answers kept per past job;
    // `workHeld`: no résumé's past jobs until the user's tap in the panel.
    work: copy.work || null,
    workHeld: !!res.workHeld,
  };
  return lastCopy;
}

// A file still going up (Ant Design's upload list, Dayforce): the site reads
// the résumé when it's done, and fills the form from it (spec 041).
const UPLOADING = ".ant-upload-list-item-uploading, .rc-upload-list-item-uploading";
const uploading = () => [...document.querySelectorAll(UPLOADING)].some((el) => el.getClientRects().length > 0);

/**
 * After the résumé upload: if the page rebuilds its form from it (form
 * controls added or removed), wait until that stops — quiet for `quietMs`, at
 * most `capMs`. A page that doesn't rebuild within `firstMs` isn't waited on;
 * other page changes (a ticker, an animation) never count. A page still
 * uploading the file (and reading it: Dayforce) is waited on until it's done,
 * at most `uploadCapMs`, so its reading never rewrites what's filled after.
 */
async function settle({ firstMs = 700, quietMs = 500, capMs = 4000, uploadCapMs = 10_000 } = {}) {
  await rebuilt({ firstMs, quietMs, capMs });
  const end = Date.now() + uploadCapMs;
  if (!uploading()) return;
  while (uploading() && Date.now() < end) await new Promise((r) => setTimeout(r, 150));
  await rebuilt({ firstMs: 300, quietMs, capMs });
}

function rebuilt({ firstMs, quietMs, capMs }) {
  const touchesForm = (nodes) =>
    [...nodes].some((n) => n.nodeType === 1 && (n.matches(CONTROLS) || n.querySelector?.(CONTROLS)));
  return new Promise((resolve) => {
    let quiet;
    const done = () => {
      observer.disconnect();
      clearTimeout(quiet);
      clearTimeout(cap);
      resolve();
    };
    const observer = new MutationObserver((records) => {
      if (!records.some((r) => touchesForm(r.addedNodes) || touchesForm(r.removedNodes))) return;
      clearTimeout(quiet);
      quiet = setTimeout(done, quietMs);
    });
    const cap = setTimeout(done, capMs);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    quiet = setTimeout(done, firstMs);
  });
}

async function run({ auto = false, nonce = null, trusted = true } = {}) {
  pressMark = session.writeMark();
  if (state === "busy" || !isCurrent()) return { ok: false, busy: state === "busy" };
  if (runtimeGone()) return { ok: false, refresh: true };
  state = "busy";
  // Chrome's own typing (071 B) only in a press the user made, never a step filled by itself.
  // Not for a run the user isn't at (Apply for me, Claude's fill_page): `trusted: false`.
  session.allowTrusted(!auto && trusted);
  try {
    const out = await fill(auto, nonce);
    afterFill(out);
    return out;
  } catch {
    // Never leave the panel saying "Filling…": say what to do instead.
    status({ phase: "problem", problem: "refresh" }, { now: true });
    return { ok: false };
  } finally {
    session.allowTrusted(false);
    state = "idle";
  }
}

/**
 * "Allow typing" in the panel (071 B): just the boxes that needed Chrome's
 * own typing are filled again with it, checked, and the lists updated.
 */
async function runTrusted() {
  if (state === "busy" || !isCurrent()) return { ok: false, busy: state === "busy" };
  state = "busy";
  pressMark = session.writeMark();
  session.allowTrusted(true, { retry: true });
  try {
    status({ phase: "filling", done: 0, total: 0, note: TYPING_NOTE }, { now: true });
    // One write per box at a time (071 P): a box the panel is writing now is
    // left to that write; the ones typed here are held the same way.
    const ids = session.trustedIds().filter((id) => !writingBoxes.has(id));
    for (const id of ids) writingBoxes.add(id);
    let typed = 0;
    try {
      typed = await session.retryTrusted({ only: new Set(ids) });
    } finally {
      for (const id of ids) writingBoxes.delete(id);
    }
    await settled();
    report();
    dropFocusIfWritten(pressMark); // this fill wrote the card's box: its card goes (079 C5)
    status({ phase: "done", filled: lastReport.filled, need: lastReport.need, already: lastReport.already }, { now: true });
    return { ok: true, typed, ...lastReport };
  } catch {
    status({ phase: "problem", problem: "refresh" }, { now: true });
    return { ok: false };
  } finally {
    session.allowTrusted(false);
    state = "idle";
  }
}

async function fill(auto, nonce = null) {
  // The step this fill is for (spec 053): its "Done" is only ever said for it.
  steps.tick();
  const startStep = stepNow();
  const startedAt = Date.now();
  fillStartedAt = startedAt; // Keep going: a step that filled after a press is said by its own fill
  // A fill before this one on the same step: its record is done (spec 060).
  syncRecord({ final: true });
  status({ phase: "filling", done: 0, total: 0, note: "Getting your details…" }, { now: true });
  // The first use on a computer may wait for a sleeping server.
  const slow = setTimeout(() => status({ phase: "filling", done: 0, total: 0, note: "Waking up the app…" }, { now: true }), 1500);
  let copy;
  try {
    copy = await stillFilling(() => loadCopy({ auto, nonce }));
  } finally {
    clearTimeout(slow); // never "Waking up the app…" after a failed load
  }
  if (copy.outdated) {
    status({ phase: "problem", problem: "update" }, { now: true });
    return { ok: false, outdated: true };
  }
  if (copy.signedOut || copy.unreachable) {
    const problem = copy.signedOut ? "signed_out" : "asleep";
    status({ phase: "problem", problem }, { now: true });
    return { ok: false, signedIn: !copy.signedOut, unreachable: !!copy.unreachable };
  }

  // The résumé first: many applicant systems read it and rewrite the form.
  // Every step a press covers gets it when the step has a résumé box (spec
  // 044): a box already holding it, or tried once on this step, never twice.
  // The file boxes already tried on this tab (a reload, an update): never again (spec 037).
  const files = await send({ type: "getFilesTried" });
  session.seedTried(files?.tried, files?.run || "");
  if (await session.uploadResume(copy, { auto })) {
    send({ type: "resumeUploaded" });
    status({ phase: "filling", done: 0, total: 0, note: "Uploading your résumé…" }, { now: true });
    await settle();
  }

  // "Retype your résumé" sections (spec 020): jobs, schools, languages,
  // websites, certifications and skills — one row per entry of the chosen
  // résumé, added with the page's own Add button; a value the site put in
  // from its own résumé reading that's wrong is corrected (with Undo); the
  // user's own edits are never touched. A new step filled by itself never
  // re-adds rows. (Work history is read from the chosen résumé if the copy
  // doesn't have it yet.)
  if (!copy.history?.work?.length && isWorkdaySections(document) && !copy.workHeld) {
    status({ phase: "filling", done: 0, total: 0, note: "Reading your résumé…" }, { now: true });
    const work = (await send({ type: "getWorkHistory", resumeId: copy.resumeId || null }))?.entries;
    if (work?.length) copy.history = { ...(copy.history || {}), work };
  }
  // Only a page with résumé sections says so (spec 053: Workday's questions
  // page said "Filling your résumé sections…").
  status({ phase: "filling", done: 0, total: 0, note: isWorkdaySections(document) ? "Filling your résumé sections…" : "Filling…" }, { now: true });
  savedEdits = { ...((await send({ type: "getUserEdits" }))?.edits || {}), ...savedEdits };
  // Workday's sections can take a while (rows added one by one, up to ~30 s
  // of skills): each step says what it's on, and the line is kept alive.
  await stillFilling(() => fillSections(document, copy, { session, auto, userEdited: isUsers, progress }));

  // A press inside an application pop-up ties its next steps to it (053).
  if (!auto) keepPopup(openModal());
  // Super autofill: a press starts filling every next step of this application.
  // (Each press ties it to the application on screen now, spec 044.)
  if (!auto) send({ type: "keepGoing", op: "reset" }); // the user's own press starts a new Keep going run
  if (!auto && (await superAutofill())) {
    keepOn = true;
    keepAt = location.href;
    send({ type: "setKeepFilling", on: true });
  }

  // The answer matcher (084 contracts section 1): `off` and `shadow` fill
  // exactly as today; `on` decides the boxes no taught box or shared rule
  // covers, with today's reading as its last layer.
  const decider = matcherMode(copy) === "on" ? await matcherFor(copy) : null;
  lastDecider = decider;
  const { leftovers, seen, step } = await session.fillKnown(copy, {
    auto,
    decider,
    onProgress: (done, total) => status({ phase: "filling", done, total, note: "Filling…" }),
  });
  usedHere = true;
  if (lastPresence?.form && !lastPresence.inModal) filledAt = location.href;
  // Filled means filled (spec 060): the page settles, then every box written
  // is read again — only then are the lists shown, and "Done" said.
  await settled();
  report();
  lastStep = step;
  // The kept answers this fill put in (and that held): counted as used (spec 060).
  const used = session.usedAnswers();
  if (used.length) send({ type: "markAnswersUsed", question_keys: used.slice(0, 200) });
  // One sealed AI pass (071 C), only with Smart boost on: what the rules
  // left goes once, with this job's résumé and posting only (the app 10 s,
  // here 13 s at most); its answers are written like any other and always
  // marked to check. Off, a timeout or a failure: those stay for the user.
  // (A run the user isn't at fills the same way, by the same rules; Chrome's
  // own typing stays off there, 071 B.)
  // Answer once (spec 086 A, 087): what the user answered before, in any
  // wording on any site, before the AI pass — the rules' sure match that
  // fits the box fills, anything less is a card; neither is ever sent to the
  // AI pass. The AI only ever adds cards, later.
  if (leftovers.length) {
    const once = await stillFilling(() => session.answerOnce(leftovers, { saved_job_id: copy.savedJobId || null, company: copy.company || null }, { busy: writingBoxes })).catch(() => null);
    if (once?.filled || once?.carded) {
      if (once.filled) await settled();
      report();
    }
    // The AI's cards (087), later: never awaited by the fill, never a fill.
    if (once?.later) once.later.then((n) => n && report()).catch(() => {});
  }
  // AI page mapping (087 PR 6): what nothing read yet, as cards; a fill only
  // from the user's own confirmed map or the owner's promotion.
  if (leftovers.length) {
    const mapped = await stillFilling(() => session.mapCards(leftovers, { url: location.href, values: copy.values || {} }, { busy: writingBoxes })).catch(() => null);
    if (mapped?.filled || mapped?.carded) {
      if (mapped.filled) await settled();
      report();
    }
  }
  if (copy.smartBoost && leftovers.length) {
    const out = await stillFilling(() =>
      session.assist(
        leftovers,
        { ats: atsOf(location.href), resume_id: copy.aiResumeId, posting_text: postingTextOf(document) },
        {
          // One write per box at a time (071 P): the panel's writes and these.
          busy: writingBoxes,
          onAsking: (n) => status({ phase: "filling", done: lastReport.filled, total: lastReport.filled + Math.min(n, PACKET_MAX), note: `Asking the AI about ${n} question${n === 1 ? "" : "s"}…` }, { now: true }),
        },
      ),
    ).catch(() => null);
    if (out?.asked) {
      if (out.filled) await settled();
      report();
    }
  }
  // The page moved to another step while this fill ran (Save and Continue
  // pressed mid-fill): no "Done" for a step it didn't fill (spec 053); the
  // next look clears the last step's records and the panel's line.
  if (!sameStep(startStep, stepNow())) {
    setTimeout(check, 0);
    return { ok: true, ...lastReport, seen, stepMoved: true };
  }
  // What happened to every box, for the app's Fill history (spec 060): ids and counts, never a value.
  openRecord({ auto, startedAt, seen, flags: { signup: !!lastPresence?.signup, review: !!lastReport.review, sections: isWorkdaySections(document) } });
  lateLook();
  dropFocusIfWritten(pressMark); // this fill wrote the card's box: its card goes (079 C5)
  // `auto`: Super autofill filled this step by itself (080 B4: the panel says it ran).
  // `sections`: a page of résumé sections (Workday's My Experience): with
  // nothing filled and nothing left, the panel asks for a look at them (081 A).
  const sections = isWorkdaySections(document);
  // `signedOut`: filled from what this browser kept while signed out (081 B).
  const out = { ...(sections ? { sections: true } : {}), ...(copy.keptSignedOut ? { signedOut: true } : {}) };
  status({ phase: "done", filled: lastReport.filled, need: lastReport.need, already: lastReport.already, ...(auto ? { auto: true } : {}), ...out, ...(lastReport.review ? { review: true, checks: lastReport.checks } : {}) }, { now: true });
  // Shadow mode (084 contracts section 5): only once today's fill is done and said; never awaited.
  if (matcherMode(copy) === "shadow") shadowAfter(copy);
  // `seen`: how many fields this frame could see — 0 makes the background
  // read the page again before reporting (spec 017).
  return { ok: true, ...lastReport, ...out, seen };
}

/**
 * The answer matcher for this fill (084, autofill/profile/resolveClient.js):
 * the match index from the background (none: every box is asked of the
 * server, or goes to today's path when it can't answer).
 */
async function matcherFor(copy) {
  const got = await send({ type: "getMatchIndex" });
  return createResolveClient({
    send,
    index: got?.ok ? got.index : null,
    site: location.hostname,
    system: systemOf(location.href),
    company: copy.company || null,
    ai: true,
  });
}

// Shadow mode sends one report per page (084 D42): the addresses already reported.
const shadowed = new Set();
/**
 * Shadow mode (084, autofill/profile/shadow.js): the boxes today's fill read
 * are matched the new way (AI off) and compared; one report goes to the
 * background. Nothing filled, saved or shown; a failure is only logged.
 */
function shadowAfter(copy) {
  const page = location.href.split("#")[0];
  if (shadowed.has(page)) return;
  const seen = session.legacyBoxes();
  if (!seen.length) return;
  shadowed.add(page);
  let version = "";
  try {
    version = chrome.runtime.getManifest?.()?.version || "";
  } catch {}
  send({ type: "getMatchIndex" })
    .then((got) => runShadow({ seen, index: got?.ok ? got.index : null, send, system: systemOf(location.href), host: location.hostname, version, company: copy.company || null, log: () => console.debug("Job Catcher: shadow report skipped") }))
    .catch(() => {});
}

/** The settle re-check, said on the panel's line so "Done" never shows before it (spec 060). */
async function settled() {
  // 090 FR-303: how many went in, and a short double-check (at most ~5 s).
  const n = session.filledCount || 0;
  status({ phase: "filling", done: 0, total: 0, note: n ? `Filled ${n}. Double-checking…` : "Double-checking…" }, { now: true });
  // Right after the press: a box the page emptied once it was left is typed again, once (071 A).
  await session.verifySettled({ retype: true });
}

// A site that re-writes or flags a box later than the settle wait (its
// server answered slowly): one more look a little after "Done", and the
// panel's lists and the fill record follow what the page really holds.
const LATE_LOOK_MS = 2500;
let lateTimer = null;
function lateLook() {
  clearTimeout(lateTimer);
  lateTimer = setTimeout(async () => {
    if (state === "busy" || !isCurrent()) return;
    await session.verifySettled({ wait: 0 }).catch(() => {});
    if (state !== "busy") report({ refresh: true });
  }, LATE_LOOK_MS);
}

/** The panel's Super autofill checkbox (on unless switched off). */
async function superAutofill() {
  try {
    const { je_super } = await chrome.storage.sync.get("je_super");
    return je_super !== false;
  } catch {
    return true;
  }
}

// ---- Keep going (spec 085 B2) ----------------------------------------------
// With "The whole application" chosen (085: je_step_mode "whole") and Super autofill
// running: once a step filled and nothing on it is left for the user, the
// page's own Next / Continue is pressed (autofill/keepGoing.js decides which,
// never a Submit, an agreement, a sign-in or an account button), and the next
// step fills by itself as before. It stops, and the panel says why, at a box
// for the user, the review page, an error, a sign-in or check page, a press
// that didn't move the page, or after MAX_STEPS steps. The background keeps
// the run (each step pressed once) across page loads, and refuses on an
// Apply for me / Apply with Claude run. Nothing here is logged or sent but
// a hashed step key and counts.

const GOING_SETTLE_MS = 1200; // a fill's late look and the panel's line go first
const GOING_LOOK_MS = 5000; // after a press: no fill by then, the new page is looked at as it is
const MOVING_NOTE = "Moving to the next step…";
let goingTimer = null;
let goingSteps = 0;
let fillStartedAt = 0;
let movedAt = 0;

// The user at work on the page (085 B2 review): a key, typing, a press or a
// move into a box of theirs since the fill started, or the focused box typed
// in since it ended, and nothing is pressed under them. Job Catcher's own
// writes are never trusted events; its own trusted keys (Chrome's, rung 3)
// are told by trustedFor, and a focus or change while it writes is its own.
const userWatch = createUserWatch({
  ours: (e, target) => trustedFor(controlOf(e) || target) || (/^(?:input|change|focusin)$/.test(e.type) && writingNow()),
});
for (const type of USER_EVENTS) document.addEventListener(type, (e) => userWatch.note(e), true);
let boxesAtFill = null;

/** Is the user working on this page since the fill? */
function userBusy() {
  if (userWatch.since(fillStartedAt)) return true;
  try {
    return typingInFocus(document, boxesAtFill, { valueOf: shownValue, written: writtenValue });
  } catch {
    return false;
  }
}

/**
 * After a fill, once things are quiet: the user's choice (085, stepMode.js)
 * says what happens. "The whole application" with keep filling on: Keep
 * going's runner. Otherwise (One page at a time, the default, or not chosen
 * yet): the panel's Next page button, shown when the step is ready. Never
 * pressed by itself.
 */
function afterFill(out) {
  if (!out?.ok || out.stepMoved) return;
  try {
    boxesAtFill = snapshotBoxes(document, shownValue);
  } catch {
    boxesAtFill = null;
  }
  clearTimeout(goingTimer);
  goingTimer = setTimeout(() => afterStep().catch(() => {}), GOING_SETTLE_MS);
}

async function afterStep() {
  const mode = stepModeOf(await readStepMode(chrome.storage.sync));
  if (afterStepPlan({ mode, keepOn }) === "run") return goOn();
  return pageNext();
}

/** The step's "Done" line without what Keep going or Next page said on it before. */
function doneBase() {
  if (lastStatus?.phase !== "done") return { phase: "done", filled: lastReport.filled, need: lastReport.need, already: lastReport.already, auto: true };
  const { going: _going, next: _next, ...base } = lastStatus;
  return base;
}

/** The panel's line: the step's "Done" with why Keep going stopped there. */
function sayGoing(stopped) {
  status({ ...doneBase(), going: { stopped, steps: goingSteps } }, { now: true });
}

// ---- One page at a time (spec 085, the owner's 2026-12-16 request) ----------
// The default choice: after a step filled, the panel shows a big "Next page"
// button once the step is ready (the same checks as Keep going), or why not
// ("2 boxes need you first"), or "Review page reached". Nothing moves until
// the user presses it; the press presses the page's OWN Next / Continue with
// Keep going's safe picker (never Submit, Apply, agree, sign or certify),
// waits for the next step, and that step fills like a press. Never on an
// Apply for me / Apply with Claude run. What the panel gets: a state and a
// count, never a page's words.

/** The user at work on the page this recently (a key, typing, a press): not "busy" once they stop. */
const PAGE_QUIET_MS = 1500;
/** How soon after the user's last touch the button is looked at again. */
const PAGE_AGAIN_MS = 1800;
let pageWatch = null; // {step} while the panel shows this step's Next page state
let pageSaid = "";
let pageAgainTimer = null;
let cameByNext = false; // this step was reached by a Next page press

/** May the Next page button show in this frame now? The background's answer, or null. */
async function pageGate() {
  if (applyMode?.state?.active || applyMode?.state?.guard) return null;
  // A Fill press still filling the tab (another frame): its result is written first.
  for (let i = 0; i < 40; i++) {
    const st = await send({ type: "keepGoing", op: "page" });
    if (!st?.ok) return null;
    if (!st.pressing) return st;
    await new Promise((r) => setTimeout(r, 500));
  }
  return null;
}

/** The step's Next page state, as nextPageState decides it (with the element to press). */
function pageStateNow(otherNeeds = 0) {
  return nextPageState({
    doc: document,
    url: location.href,
    report: session.report(),
    presence: lastPresence,
    uploading: uploading(),
    fields: session.scan(),
    otherNeeds,
    scope: openModal(),
    stepName: stepName(document),
    userBusy: userWatch.since(Date.now() - PAGE_QUIET_MS),
    moved: cameByNext,
  });
}

/** Said on the panel's line; the element to press stays here. */
function sayNext(s) {
  const next = !s ? null : s.review ? { review: true } : s.ready ? { ready: true } : { ready: false, why: s.why, ...(s.need ? { need: s.need } : {}) };
  const said = JSON.stringify(next);
  if (said === pageSaid && lastStatus?.next) return;
  pageSaid = said;
  const base = doneBase();
  status(next ? { ...base, next } : base, { now: true });
}

/** After a fill (One page at a time): show the Next page button, why not, or the review page. */
async function pageNext() {
  if (!isCurrent() || state === "busy") return;
  // Only the frame holding the application (or a page reached by Next page) speaks for it.
  if (!session.isApplication() && !cameByNext) return;
  const gate = await pageGate();
  if (!gate || state === "busy" || !isCurrent()) return;
  let s = null;
  try {
    s = pageStateNow(gate.otherNeeds || 0);
  } catch {
    s = null;
  }
  pageWatch = s && !s.review ? { step: stepNow() } : null;
  pageSaid = "";
  if (s) sayNext(s);
}

/** The step changed under the user (answers typed, a panel card answered): the button looked at again. */
function pageAgainSoon() {
  if (!pageWatch) return;
  clearTimeout(pageAgainTimer);
  pageAgainTimer = setTimeout(async () => {
    if (!pageWatch || state === "busy" || !isCurrent()) return;
    if (!sameStep(pageWatch.step, stepNow())) {
      pageWatch = null;
      return;
    }
    const gate = await pageGate();
    if (!gate || !pageWatch || state === "busy") return;
    try {
      const s = pageStateNow(gate.otherNeeds || 0);
      if (s) sayNext(s);
    } catch {
      /* a page mid-change: looked at on the next touch */
    }
  }, PAGE_AGAIN_MS);
}
for (const type of USER_EVENTS) document.addEventListener(type, (e) => e.isTrusted && pageAgainSoon(), true);

/**
 * The panel's Next page (relayed by the background): looked at again, then
 * the page's own Next pressed once and the next step waited for. The next
 * step fills by itself with keep filling on (`fills`); else the background
 * fills it like a press. A step that loads as a new page fills once loaded.
 * @returns {Promise<{ok: boolean, moved?: boolean, fills?: boolean, why?: string}>}
 */
async function nextPagePress() {
  if (!isCurrent()) return { ok: false, why: "unsure" };
  if (state === "busy") return { ok: false, why: "busy" };
  const gate = await pageGate();
  if (!gate) return { ok: false, why: "run" };
  let s;
  try {
    s = pageStateNow(gate.otherNeeds || 0);
  } catch {
    s = null;
  }
  if (!s?.ready || !s.press?.isConnected) {
    if (s) sayNext(s);
    return { ok: false, why: s?.review ? "review" : s?.why || "unsure" };
  }
  pageWatch = null;
  status({ phase: "filling", done: 0, total: 0, note: "Moving to the next page…" }, { now: true });
  const moved = await pressAndWait({
    el: s.press,
    press: (el) => el.click(),
    readStep: stepNow,
    // A fill under way means a new step was seen (check() starts it): never scanned mid-fill.
    fingerprint: () => (state === "busy" ? "\u0000filling" : session.stepFingerprint()),
    wait: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => Date.now(),
  });
  if (moved === "no_change") {
    pageWatch = { step: stepNow() };
    sayNext({ ready: false, why: "no_change" });
    return { ok: false, why: "no_change" };
  }
  cameByNext = true;
  pageLookLater();
  return { ok: true, moved: true, fills: keepOn };
}

/** After a Next page press: a next page that never filled (the review, no form) is looked at as it is. */
function pageLookLater() {
  const at = Date.now();
  clearTimeout(goingTimer);
  goingTimer = setTimeout(() => {
    if (!isCurrent() || state === "busy" || fillStartedAt >= at) return;
    pageNext().catch(() => {});
  }, GOING_LOOK_MS);
}

/** A page loaded right after a Next page press (Taleo, iCIMS): filled once, like a press. */
async function nextAfterLoad() {
  // Only a frame that could hold the application asks (never an ad's frame).
  if (!TOP && !presenceNow().form) return;
  const r = await send({ type: "keepGoing", op: "loaded" });
  if (!r?.next) return;
  cameByNext = true;
  pageLookLater();
  // Keep filling fills it by itself; else the press fills the tab (every frame with a form).
  if (keepOn) return;
  for (let i = 0; i < 20 && !presenceNow().form; i++) await new Promise((res) => setTimeout(res, 250));
  send({ type: "pressAutofill" });
}

// The user changed their choice while a step is on show: "the whole
// application" picked now goes on from here (the same gates as ever).
try {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync" || !(STEP_MODE_KEY in changes) || !isCurrent()) return;
    if (changes[STEP_MODE_KEY].newValue === "whole" && keepOn && usedHere && state !== "busy" && pageWatch) {
      pageWatch = null;
      clearTimeout(goingTimer);
      goingTimer = setTimeout(() => goOn().catch(() => {}), 300);
    }
  });
} catch {
  /* orphaned */
}

const stepKeyNow = () => stepKeyOf(stepNow(), session.stepFingerprint());

/** May Keep going act in this frame now? The background's answer (with the run so far), or null. */
async function goingState(step) {
  // A Fill press still filling the tab (another frame): its result is written first.
  for (let i = 0; i < 40; i++) {
    const st = await send({ type: "keepGoing", op: "state", step });
    if (!st?.ok) return null;
    if (!st.pressing) return st;
    await new Promise((r) => setTimeout(r, 500));
  }
  return null;
}

async function goOn() {
  if (!isCurrent() || state === "busy" || !keepOn) return;
  // Only the frame holding the application presses; a sign-in or account
  // page (a password box: no "application" to the session) only says so.
  const app = session.isApplication();
  if (!app && !lastPresence?.password && !lastPresence?.signup) return;
  // Apply with Claude is filling this page (spec 022): Job Catcher presses nothing.
  if (applyMode?.state?.active || applyMode?.state?.guard) return;
  const step = stepKeyNow();
  const st = await goingState(step);
  if (!st || state === "busy" || !isCurrent()) return;
  goingSteps = st.steps || 0;
  const d = decideAfterFill({
    doc: document,
    url: location.href,
    report: session.report(),
    presence: lastPresence,
    uploading: uploading(),
    fields: session.scan(),
    otherNeeds: st.otherNeeds || 0,
    stepsDone: goingSteps,
    pressedThisStep: !!st.pressed,
    scope: openModal(),
    stepName: stepName(document),
    userBusy: userBusy(),
  });
  if (d.stop) return sayGoing(d.stop);
  if (!app) return;
  // The press is claimed first: each step once, two frames never both.
  const claim = await send({ type: "keepGoing", op: "press", step });
  if (!claim?.ok) return claim?.stop ? sayGoing(claim.stop) : undefined;
  // The user started on the page while the claim went (their Fill press starts a new run).
  if (userBusy()) return sayGoing("user_busy");
  if (!d.press.isConnected) return sayGoing("unsure");
  goingSteps = claim.steps || goingSteps + 1;
  status({ phase: "filling", done: 0, total: 0, note: MOVING_NOTE }, { now: true });
  movedAt = Date.now();
  const moved = await pressAndWait({
    el: d.press,
    press: (el) => el.click(),
    readStep: stepNow,
    // A fill under way means a new step was seen (check() starts it): never scanned mid-fill.
    fingerprint: () => (state === "busy" ? "\u0000filling" : session.stepFingerprint()),
    wait: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => Date.now(),
  });
  if (moved === "no_change") return sayGoing("no_change");
  lookLater();
}

/** After a press: a next page that never filled (no form there, the review) is said as it is. */
function lookLater() {
  clearTimeout(goingTimer);
  goingTimer = setTimeout(() => {
    if (!isCurrent() || state === "busy" || fillStartedAt >= movedAt) return;
    let stop = "unsure";
    try {
      const d = decideAfterFill({ doc: document, url: location.href, report: {}, presence: presenceNow(), scope: openModal(), stepName: stepName(document) });
      // Nothing was filled on this page: never pressed from here.
      if (d.stop === "sign_in" || d.stop === "review" || d.stop === "error") stop = d.stop;
    } catch {
      /* a page mid-change: unsure */
    }
    sayGoing(stop);
  }, GOING_LOOK_MS);
}

/** A page loaded right after a press (Taleo, iCIMS load each step afresh): looked at the same way. */
async function goingAfterLoad() {
  if (!keepOn) return;
  const st = await send({ type: "keepGoing", op: "state", step: "" });
  if (!st?.ok || !st.justPressed) return;
  if (!TOP && !presenceNow().form) return;
  goingSteps = st.steps || 0;
  movedAt = Date.now();
  lookLater();
}

// ---- Learning (spec 015, Story 3; 071 C-2) ------------------------------------
// Learning is always automatic: what the user typed or picked on an
// application is kept as they move on — Next / Continue in any wording
// ("Next →", "Continue ›", an icon button), Submit, the form's submit, the page
// going away, a one-page application's next step, the tab hidden
// (src/autofill/capture.js says when). Spec 060: whether or not Job Catcher
// filled anything there — an answer given once fills every later
// application that asks it. Signed out or offline, the background keeps it
// on this browser until it can be saved (background/answerQueue.js).

let noticedAt = 0;
// What this page last sent (spec 041): moving on and then closing the page
// saves the same answers once, not twice.
let noticedAnswers = "";
let noticedProfile = "";
// What the user had answered at their last change (071 C-2): a one-page
// application can swap the step's boxes out before its step change is seen,
// so the answers are read while they're still on the page.
let typedSnap = null;
let profileSnap = null;
let careerSnap = null;
let noticedCareer = "";
let snapTimer = null;
/** Read what the user answered now (`wait` ms later for a drawn list's pick, whose value shows a moment after). */
function snapTyped(wait = 0) {
  clearTimeout(snapTimer);
  const read = () => {
    if (!isCurrent()) return;
    // A fill still checking its boxes: read once it's done (never a half-written page).
    if (state === "busy") {
      snapTimer = setTimeout(read, 300);
      return;
    }
    try {
      typedSnap = session.typedAnswers(lastCopy?.values || null, { skip: matcherOwns() });
      profileSnap = typedProfileNow();
      careerSnap = careerNow();
    } catch {
      /* a page mid-redraw: the next change reads it again */
    }
    sayReview(); // 086 C: the review shows what the user changed
  };
  if (wait > 0) snapTimer = setTimeout(read, wait);
  else read();
}
/**
 * The profile answers the user typed here, with the page's question for each
 * (`asked`). With no copy at hand (signed out, or never filled here, 074 C):
 * only what the user themselves typed or chose; the background compares.
 */
function typedProfileNow() {
  const asked = {};
  const fields = session.typedProfile(lastCopy?.values || {}, { asked, typedOnly: !lastCopy, skip: matcherOwns() });
  return Object.keys(fields).length ? { fields, asked } : null;
}

/**
 * With the answer matcher on (084): the boxes it decided are learned its way
 * (profileAnswersNoticed), never also as today's answers — `skip` for those.
 */
function matcherOwns() {
  return lastDecider && matcherMode(lastCopy) === "on" ? (el) => session.matchedBox(el) : null;
}
/**
 * What the boxes the answer matcher decided teach now (084 contracts 3.3,
 * profile/save.js): kept fills, answers typed for a named field, picks in
 * "Which is this?", and new questions. Null when there's nothing.
 */
function careerNow() {
  const decider = lastDecider;
  if (!decider || matcherMode(lastCopy) !== "on") return null;
  const boxes = session.matcherBoxes().map((b) => ({ ...b, same: b.typed && !!b.field_key && decider.saysAlready(b.field, b.field_key, b.transform, b.value, lastCopy) }));
  const out = noticeFrom(boxes);
  return out.kept.length || out.typed.length || out.chosen.length || out.unknown.length || out.meaning_confirmed?.length ? out : null;
}

// The sends of the last learning moment (074 C): a sign-in waits for them.
let noticeSends = Promise.resolve();

// What this page's answers were when they were kept as given signed out
// (079 A): still the same after a sign-in, they wait for the sign-in card's
// Add (or are gone with "Don't add") — the page marks them, so a later
// moment here never saves them to the account by itself. A mark ends as
// soon as its box says something else or is emptied: from then on it's a
// new answer, learned as usual.
const givenSignedOut = new Map();
const answerScope = (a) => (a.essay ? "essay" : a.company ? "site" : "all");
const answerId = (a) => `a|${answerScope(a)}|${a.question_key}`;
/** The answers, each marked when it is still as it was given signed out (a changed one's mark ends). */
function markSignedOut(answers) {
  return answers.map((a) => {
    const id = a?.question_key ? answerId(a) : "";
    if (!givenSignedOut.has(id)) return a;
    if (givenSignedOut.get(id) === String(a.answer)) return { ...a, signedOut: true };
    givenSignedOut.delete(id);
    return a;
  });
}
/** The profile keys still as they were given signed out (a changed one's mark ends). */
function profileSignedOut(fields) {
  return Object.keys(fields).filter((k) => {
    const id = `p|${k}`;
    if (!givenSignedOut.has(id)) return false;
    if (givenSignedOut.get(id) === String(fields[k])) return true;
    givenSignedOut.delete(id);
    return false;
  });
}
/** Send what was noticed; what the background kept as given signed out (`kept`) is remembered so. */
function sendNoticed(msg) {
  return send(msg).then((r) => {
    const kept = new Set(Array.isArray(r?.kept) ? r.kept : []);
    if (!kept.size) return;
    for (const a of msg.answers || []) if (a?.question_key && kept.has(`${answerScope(a)}|${a.question_key}`)) givenSignedOut.set(answerId(a), String(a.answer));
    for (const [k, v] of Object.entries(msg.fields || {})) if (kept.has(k)) givenSignedOut.set(`p|${k}`, String(v));
  });
}
/**
 * Learn what the user answered. `reason` (capture.js): "step" — a one-page
 * application drew its next step: ONLY what was read before it (the boxes
 * on the page now are the new step's, maybe the same boxes re-used for
 * other questions); any other moment: the boxes on the page now.
 */
function notice(reason = "") {
  if (!isCurrent() || Date.now() - noticedAt < 500) return noticeSends;
  noticedAt = Date.now();
  const sends = [];
  // Only on an application — never a checkout or any other form that merely
  // looks similar. Where Job Catcher filled, as before; where it never did
  // (spec 060: an application answered by hand teaches it just the same),
  // only on a page that clearly is one: an applicant system or an apply
  // address (hosts.js learnsHere).
  if (!learnsHere({ app: presenceNow().app, usedHere, url: location.href })) return noticeSends;
  const step = reason === "step";
  const answers = step ? typedSnap || [] : session.typedAnswers(lastCopy?.values || null, { skip: matcherOwns() });
  const profileNow = (step ? profileSnap : typedProfileNow()) || { fields: {}, asked: {} };
  const career = step ? careerSnap : careerNow();
  // Answer once (086 A): each meaning fill kept or changed (never a value).
  const onceSaid = session.onceNotice();
  if (onceSaid.length) sends.push(send({ type: "answerOnceNoticed", verdicts: onceSaid, site: siteKey(location.href) }));
  // Read-back (087 PR 4): what the user typed or changed, handed to the
  // background at once (it waits there, so an update can't lose it).
  try {
    const learned = session.readBackNow();
    if (learned.length) sends.push(pushLearnings(send, learned, { site: siteKey(location.href), ...(lastCopy?.savedJobId ? { saved_job_id: String(lastCopy.savedJobId) } : {}) }));
  } catch {
    /* a page mid-change: nothing learned this time */
  }
  typedSnap = null;
  profileSnap = null;
  careerSnap = null;
  const a = JSON.stringify(answers);
  if (answers.length && a !== noticedAnswers) {
    noticedAnswers = a;
    sends.push(sendNoticed({ type: "answersNoticed", answers: markSignedOut(answers), site: siteKey(location.href), companyKnown: companyKnown(location.href), at: Date.now() }));
  }
  // Which profile answer the questions asked for (072 D4): hashes only, made here.
  const cands = session.voteCandidates();
  if (cands.length) {
    buildVotes(cands, systemOf(location.href))
      .then((votes) => votes.length && send({ type: "meaningVotes", votes }))
      .catch(() => {});
  }
  // Also with no copy at hand (074 C): signed out, they're kept on this browser.
  const { fields, asked } = profileNow;
  const f = JSON.stringify(fields);
  if (Object.keys(fields).length && f !== noticedProfile) {
    noticedProfile = f;
    sends.push(sendNoticed({ type: "profileNoticed", fields, asked, signedOut: profileSignedOut(fields), at: Date.now() }));
  }
  // The answer matcher's boxes (084 contracts 3.3), in place of the two above for them.
  const c = career ? JSON.stringify(career) : "";
  if (c && c !== noticedCareer) {
    noticedCareer = c;
    const company = String(lastCopy?.company || "").trim().toLowerCase();
    sends.push(
      send({
        type: "profileAnswersNoticed",
        site: siteKey(location.href),
        companyKnown: companyKnown(location.href),
        savedJobId: lastCopy?.savedJobId || null,
        companyKey: company ? company.slice(0, 255) : null,
        ...career,
        at: Date.now(),
      }),
    );
  }
  noticeSends = Promise.all(sends).then(() => {});
  return noticeSends;
}

/**
 * A moment after the user finished a box (074 C, capture.js onIdle): what
 * they answered so far is sent as `idle` — kept on this browser while signed
 * out (the background ignores it signed in). It never counts as a learning
 * moment here: the next Next / leaving still learns (and saves) as before.
 */
// The boxes the idle reads last kept, by key (074 C): one the user empties
// since is taken back off this browser.
const idleKept = new Map();
/** A box the user is still in: focused, or typed in and not left nor changed yet. */
function stillTyping(el) {
  if (!el) return false;
  if (capture.typingIn(el)) return true;
  const active = el.getRootNode?.()?.activeElement || document.activeElement;
  return !!active && active !== document.body && (active === el || el.contains?.(active));
}
function noticeIdle() {
  if (!isCurrent() || state === "busy") return;
  if (!learnsHere({ app: presenceNow().app, usedHere, url: location.href })) return;
  let answers;
  let fields = {};
  const asked = {};
  const boxes = new Map();
  try {
    // The answer matcher's boxes (084) are learned when the user moves on, its own way.
    const owns = matcherOwns();
    const skip = owns ? (el) => stillTyping(el) || owns(el) : stillTyping;
    answers = session.typedAnswers(lastCopy?.values || null, { skip });
    fields = session.typedProfile(lastCopy?.values || {}, { asked, typedOnly: !lastCopy, skip, boxes });
  } catch {
    return; // a page mid-redraw: the next pause reads it again
  }
  const at = Date.now();
  const site = siteKey(location.href);
  // A box kept before that the user has since emptied (and left): taken back.
  // Each by how it's kept (all sites, this company's, an essay): the queue's own key is made from it.
  const scopeOf = (x) => (x.essay ? "essay" : x.company ? "site" : "all");
  const idOf = (scope, key) => `${scope}\u0001${key}`;
  const kept = new Set([...answers.map((x) => idOf(scopeOf(x), x.question_key)), ...[...boxes.keys()].map((k) => idOf("all", k))]);
  const emptied = [...idleKept].filter(([id, box]) => !kept.has(id) && box.el?.isConnected && !stillTyping(box.el) && !String(box.el.value ?? box.el.textContent ?? "").trim());
  for (const [id, box] of emptied) {
    idleKept.delete(id);
    // Its mark ends too (079 A): typed again, it's kept again.
    givenSignedOut.delete(box.key.startsWith("profile:") ? `p|${box.key.slice(8)}` : `a|${box.scope}|${box.key}`);
  }
  if (emptied.length) send({ type: "idleEmptied", items: emptied.map(([, box]) => ({ question_key: box.key, scope: box.scope })), site, at });
  // Each answer's box, by its question as asked here.
  const list = answers.length ? session.scan() : [];
  for (const x of answers) {
    const el = list.find((f) => String(f.question || "").slice(0, 500) === x.question_text)?.el;
    if (el) idleKept.set(idOf(scopeOf(x), x.question_key), { el, key: x.question_key, scope: scopeOf(x) });
  }
  for (const [k, el] of boxes) idleKept.set(idOf("all", k), { el, key: k, scope: "all" });
  if (answers.length) sendNoticed({ type: "answersNoticed", answers: markSignedOut(answers), site, companyKnown: companyKnown(location.href), idle: true, at });
  if (Object.keys(fields).length) sendNoticed({ type: "profileNoticed", fields, asked, signedOut: profileSignedOut(fields), idle: true, at });
}

// When to learn (071 C-2): src/autofill/capture.js. A box counts as the
// user's change only from their own trusted events — never Job Catcher's
// writes, nor the keys it sent through Chrome (071 B, trustedFor).
const capture = createCapture({ notice, onDirty: () => snapTyped(), onIdle: noticeIdle });
function watchForAdvance() {
  watchCapture({ doc: document, win: window, capture, ours: (el) => writingNow() || trustedFor(el) });
}

// ---- Messages from the panel / background -----------------------------------

// The panel actions that write into one box, and the boxes being written now.
const BOX_WRITES = new Set(["fix", "useWanted", "undo", "use", "useText", "useProfile", "fillChosen"]);
const writingBoxes = new Set();

try {
  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (!isCurrent()) {
      picker.stop(); // a newer copy owns the page: never leave pointing behind
      return;
    }
    if (msg?.type === "probeFill") {
      // The panel opened: say again whether there's a form here (no reply —
      // the answer goes to the background as formPresence).
      lastSig = "";
      lastSent = "";
      check();
      return;
    }
    if (msg?.type === "startPick") {
      picker.start();
      return;
    }
    if (msg?.type === "stopPick") {
      picker.stop();
      return;
    }
    if (msg?.type === "focusKept") {
      // "Remember everywhere" on the panel's This box card (spec 057 J3): what this
      // answer keeps, by the one rule; nothing for a box that isn't this frame's.
      const field = picked.get(msg.fieldId);
      if (!field) return;
      const answers = keptAnswers(field, String(msg.answer || ""), siteKey(location.href));
      keptNow(answers); // the panel keeps these now: this page's card and fills say them too (089)
      reply({ answers });
      return;
    }
    if (msg?.type === "fillPicked") {
      if (!picked.has(msg.fieldId)) return; // another frame's box
      // One write per box at a time (071 P), whichever card it came from.
      const boxKey = String(msg.fieldId);
      if (writingBoxes.has(boxKey)) {
        reply({ ok: false, busy: true, reason: "busy" });
        return;
      }
      writingBoxes.add(boxKey);
      fillPickedNow(msg)
        .finally(() => {
          writingBoxes.delete(boxKey);
          if (typedSnap) snapTyped(); // read again: the box is the panel's answer now (071 C-2 review)
        })
        .then(reply, () => reply({ ok: false }));
      return true;
    }
    if (msg?.type === "runAutofill") {
      // A frame fills when it holds a form itself (not a chat widget, a
      // newsletter box or a payment frame); the top frame always tries.
      if (!TOP && !(msg.force ? presenceNow().form : session.isApplication())) return;
      run({ nonce: typeof msg.nonce === "string" ? msg.nonce : null, trusted: msg.trusted !== false }).then(reply, () => reply({ ok: false }));
      return true;
    }
    if (msg?.type === "nextPage") {
      // One page at a time (085): the panel's Next page, the user's own press.
      nextPagePress().then(reply, () => reply({ ok: false, why: "unsure" }));
      return true;
    }
    if (msg?.type === "trustedRetry") {
      runTrusted().then(reply, () => reply({ ok: false }));
      return true;
    }
    // "Which is this?" (084 contracts section 4), relayed by the background: one box's write like any other.
    if (msg?.type === "fillChosen") msg = { type: "fillAction", action: "fillChosen", id: msg.box, value: msg.field_key };
    if (msg?.type === "fillAction") {
      // One write per box at a time (071 P): a second answer to a box whose
      // first is still going in (the panel stopped waiting on it) never
      // interleaves with it; the panel says it's still working on that box.
      const boxKey = BOX_WRITES.has(msg.action) && msg.id ? String(msg.id) : "";
      if (boxKey && writingBoxes.has(boxKey)) {
        reply({ ok: false, busy: true, reason: "busy" });
        return;
      }
      if (boxKey) writingBoxes.add(boxKey);
      const mark = session.writeMark();
      const act = async () => {
        if (msg.action === "fix") {
          // A Needs-you answer is kept for next time unless the user said no (spec 044).
          // `exact`: typed by the user ("Type it"): only a choice saying exactly that (spec 050).
          // `own` / `via`: a quick card's tap (spec 060 B); `verify`: what the re-check found.
          const r = await session.fix(msg.id, msg.value, { remember: msg.remember !== false, exact: msg.exact === true, own: msg.own === true, via: msg.via === "ai" || msg.via === "hint" ? msg.via : "" });
          return { ok: r.ok, saved: r.saved || [], ...(r.reason ? { reason: r.reason } : {}), ...(r.say ? { say: r.say } : {}), ...(r.verify ? { verify: r.verify, check_note: r.check_note || "" } : {}) };
        }
        if (msg.action === "useWanted") return { ok: (await session.useWanted(msg.id)).ok };
        if (msg.action === "undo") return await session.undoDetail(msg.id || null);
        if (msg.action === "show") return { ok: session.show(msg.id) };
        if (msg.action === "typed") return { answers: session.rememberable(lastCopy?.answers || []) };
        if (msg.action === "use") return { ok: (await session.useSuggestion(msg.id)).ok };
        // (A date the page didn't take says why, 074 A1.)
        const said = (r) => ({ ok: r.ok, ...(r.say ? { reason: r.reason, say: r.say } : {}) });
        if (msg.action === "useText") return said(await session.useText(msg.id, msg.value, msg.origin));
        // Add to profile (spec 034): the value just saved to the profile.
        if (msg.action === "useProfile") return said(await session.useProfile(msg.id, Array.isArray(msg.value) ? msg.value : [msg.value]));
        // "Which is this?" (084): the box filled from the profile's answer for the field picked.
        if (msg.action === "fillChosen") {
          const key = typeof msg.value === "string" ? msg.value : "";
          const field = key && lastDecider ? session.scan().find((f) => f.id === msg.id) : null;
          if (!field) return { ok: false, reason: "gone" };
          const r = await session.fillChosen(msg.id, key, lastDecider.decideChosen(field, key, lastCopy || {}));
          return { ok: !!r.ok, ...(r.reason ? { reason: r.reason } : {}) };
        }
        if (msg.action === "keep") {
          keepOn = !!msg.value;
          keepAt = location.href;
          keepUserOff = !msg.value;
          return { ok: true };
        }
        return { ok: false };
      };
      // Always an answer (071 P): an action that throws (a box the site
      // pulled away mid-write) says so, never leaves the panel waiting.
      act()
        .catch(() => ({ ok: false }))
        .finally(() => boxKey && writingBoxes.delete(boxKey))
        .then(async (r) => {
          // A box the panel just wrote (or put back) is no longer what the user typed: read again (071 C-2 review).
          if (boxKey && typedSnap) snapTyped();
          // A box written from the panel is read again once the page has
          // settled, like a fill's (spec 060; a Fix does its own).
          if (["useWanted", "use", "useText", "useProfile", "fillChosen"].includes(msg.action) && r?.ok) await session.verifySettled().catch(() => {});
          // The "This box" card of a box this press just wrote goes (079 C5).
          if (r?.ok && !["show", "typed", "keep"].includes(msg.action)) dropFocusIfWritten(mark);
          try {
            if (!["show", "typed", "keep"].includes(msg.action)) report({ action: true });
          } catch {
            /* the lists catch up on the next look */
          }
          reply(r);
        });
      return true;
    }
  });
} catch {
  /* orphaned */
}

// ---- What Job Catcher saw (spec 017) ------------------------------------------
// Read by the background with chrome.scripting (every frame, in this world):
// is this copy alive, and the frame's scan report — never a field's value.

function within(box, el) {
  for (let n = el; n; n = n.parentNode || n.host) if (n === box) return true;
  return false;
}

function scanReportNow() {
  const fields = session.scan();
  const r = session.report();
  const filled = new Map(r.entries.map((e) => [e.id, e.source]));
  const need = new Map(r.need_you.map((n) => [n.id, n.reason]));
  const modal = openModal();
  const decide = (f) => {
    if (filled.has(f.id)) return `filled (${filled.get(f.id)})`;
    if (need.has(f.id)) return `left for you (${need.get(f.id)})`;
    if (!lastCopy) {
      // A box no fill ever writes (a marketing sign-up, 073) says so, never its profile key.
      if (fieldGuard(f) === "marketing") return "never filled (marketing)";
      const key = profileKeyFor(f);
      return key ? `profile answer: ${key}` : "not a profile question";
    }
    const d = resolve(f, lastCopy);
    return d.skip ? `would leave: ${d.skip}${d.key ? ` (${d.key})` : ""}` : `would fill: ${d.source}${d.key ? ` (${d.key})` : ""}`;
  };
  return { fields, report: frameReport(document, { fields, decide, popupOpen: !!modal, inModal: (el) => !!modal && within(modal, el) }) };
}

// "Save this page for testing" (spec 053): this frame's rendered page, each
// box Job Catcher read numbered as in its report. Scrubbed in the background
// before it is shown or sent.
function snapshotNow() {
  const { fields, report } = scanReportNow();
  const { fields: read, ...meta } = report;
  const boxes = new Map(fields.slice(0, read.length).map((f, i) => [f.el, i]));
  // The question each box (and each of its choices) is asked by: which choice
  // was picked on a self-identification or work-authorization one isn't kept.
  const questions = new Map();
  for (const f of fields) {
    questions.set(f.el, f.question || "");
    for (const o of f.options || []) if (o.el) questions.set(o.el, f.question || "");
  }
  return {
    ...meta,
    url: bareUrl(location.href),
    title: document.title || "",
    html: snapshotHtml(document, { boxOf: (el) => boxes.get(el), questionOf: (el) => questions.get(el), getShadow: shadowOf }),
    boxes: read.map((f, i) => ({ box: i, ...f })),
    // The cover letter this fill used: only so the background can take its
    // words out of the page; never sent (recordPage.js drops it).
    letter: lastCopy?.coverLetterText || "",
  };
}

// ---- Point at a box (spec 017) -------------------------------------------------
// The panel starts it in every frame; the frame whose box is clicked tells the
// background what it is (its question and fingerprint — never its value); the
// panel asks "What goes here?" and the answer is filled here, then remembered.

/** The scanned field for a picked control — even one the scanner left out. */
function fieldFor(control) {
  const fields = session.scan();
  // The box's own field first: a group drawn around many boxes (a list's
  // box spanning several rows, 081 A) never claims a box that has its own.
  const exact = (f) => f.el === control || (f.options || []).some((o) => o.el === control) || f.mark === control;
  const own = (f) => exact(f) || f.mark?.contains?.(control);
  const find = (list) => list.find(exact) || list.find(own);
  let field = find(fields);
  if (field) return { field, fields };
  // Left out by the scanner (the reason the user is pointing): read it anyway.
  const all = collectFields(control.getRootNode?.() || document, { visible: () => true });
  field = find(all);
  if (field) return { field, fields: all };
  const type = (control.getAttribute?.("type") || "").toLowerCase();
  // A checkbox or radio the scanner couldn't read is never written as text.
  const kind = /^(checkbox|radio)$/.test(type) ? "unknown_choice" : control.tagName === "SELECT" ? "select" : control.tagName === "TEXTAREA" ? "textarea" : "text";
  return { field: { id: fieldId(control), kind, el: control, mark: control, question: questionFor(control), key: "", hints: { name: control.getAttribute("name") || "", id: control.id || "", type: type, autocomplete: control.getAttribute("autocomplete") || "", placeholder: control.getAttribute("placeholder") || "", inputMode: control.getAttribute("inputmode") || "", maxLength: Number(control.getAttribute("maxlength")) || 0 } }, fields: [] };
}

const picked = new Map(); // id → field, for the answer the panel sends back
const picker = createPicker({
  alive: () => isCurrent() && !runtimeGone(),
  labelFor: (el) => questionFor(el).slice(0, 60),
  onPick: async (control) => {
    const { field, fields } = fieldFor(control);
    picked.set(field.id, field);
    const type = (control.getAttribute?.("type") || "").toLowerCase();
    const refused = type === "password" ? "password" : pointRefusal(field);
    // Inspect (spec 018): what the box holds now, and what Job Catcher would
    // put there and why — shown only in the user's own panel. A refused box
    // (password, self-ID, agreement) never sends what it holds.
    const raw = refused ? "" : readField(field).trim();
    // Nothing real in it: empty, a "+1" on its own, "Please select".
    const value = raw && hasValue(field) && !isPlaceholderOption(raw) ? raw.slice(0, 2000) : "";
    let known = null;
    let taughtHereAlready = false;
    if (!refused) {
      const copy = (lastCopyAt === location.href && lastCopy) || (await loadCopy());
      if (!copy.signedOut && !copy.unreachable) {
        const site = siteKey(location.href);
        const t = matchTaught((copy.taught || []).filter((x) => x.site === site || x.site === location.hostname), fields).get(field.id);
        if (t) {
          taughtHereAlready = true;
          const v = t.profile_key ? copy.values[t.profile_key]?.[0] : t.answer;
          known = { source: "taught", key: t.profile_key || "", value: String(v ?? "").slice(0, 2000) };
        } else {
          const d = resolve(field, { ...copy, site });
          known = d.skip ? { source: "none", key: d.key || "" } : { source: d.source, key: d.key || "", value: String(d.values?.[0] ?? "").slice(0, 2000) };
        }
      }
    }
    // Saved by clicking only when it's the user's own answer in a box to type
    // in: not what Job Catcher just filled, not a box already taught, never a
    // file, an essay or a long text.
    const ours = session.filledEntry(field.id);
    const saveable =
      !!value &&
      !taughtHereAlready &&
      !(ours && String(ours.value).trim() === value) &&
      field.kind !== "file" &&
      fieldGuard(field) !== "essay" &&
      value.length <= 300;
    // Where a correction is remembered (spec 020): for this question on
    // every site, unless it's about this company only. Boxes inside a past
    // job's block belong to that job, so they stay with this box on this site.
    const site = siteKey(location.href);
    const inBlock = /\b(employ|experience|work history|education|reference)/i.test(field.hints?.section || "");
    const learn = refused || inBlock || !hasOwnQuestion(control) ? null : learnKeyFor(field, site);
    send({
      type: "picked",
      site,
      field: {
        id: field.id,
        label: (field.question || "").slice(0, 120),
        kind: field.kind,
        // A lone yes/no checkbox (spec 034): ticked (Yes) or not (No).
        options: field.kind === "checkbox" ? ["Yes", "No"] : (field.options || []).map((o) => o.label).filter(Boolean).slice(0, 60),
      },
      fingerprint: fingerprintOf(field, fields),
      refused,
      value,
      known,
      saveable,
      learn: learn && learn.scope !== "essay" ? { scope: learn.scope, key: learn.key, question_text: (field.question || "").slice(0, 500) || learn.key } : null,
    });
  },
  onCancel: () => send({ type: "pickCancelled" }),
});

async function fillPickedNow({ fieldId: id, profile_key, answer }) {
  const field = picked.get(id);
  if (!field?.el?.isConnected) return { ok: false, reason: "gone" };
  let values = answer ? [answer] : [];
  if (profile_key) {
    const copy = (lastCopyAt === location.href && lastCopy) || (await loadCopy());
    if (copy.outdated) return { ok: false, reason: "update" };
    if (copy.signedOut || copy.unreachable) return { ok: false, reason: copy.signedOut ? "signed_out" : "asleep" };
    values = copy.values[profile_key] || [];
  }
  if (!values.length) return { ok: false, reason: "no_data" };
  const res = await session.fillPicked(field, values, profile_key ? "profile" : "learned");
  usedHere = true;
  if (res.ok && !profile_key) await correctSiteAnswer(field, String(res.actual ?? values[0] ?? "")).catch(() => {});
  report({ action: true });
  // Read again once the page has settled, like a fill's (spec 060) — after
  // the answer goes back, so pointing at the next box never waits on it.
  if (res.ok) {
    session
      .verifySettled()
      .then(() => isCurrent() && state !== "busy" && report({ refresh: true }))
      .catch(() => {});
  }
  return { ok: !!res.ok, reason: res.reason, actual: res.ok ? String(res.actual ?? "") : "" };
}

/**
 * The "This box" card's choice for a question about this company (089:
 * "Have you ever interviewed at Anthropic before?" kept offering the old
 * "Yes" after the user chose No): this site's kept answer, when it says
 * otherwise, becomes the user's new one. Only a site answer already kept
 * is changed; nothing new is kept for every site this way.
 */
async function correctSiteAnswer(field, actual) {
  const now = actual.trim();
  const copy = lastCopyAt === location.href ? lastCopy : null;
  if (!copy || !now || isPlaceholderOption(now)) return;
  const site = siteKey(location.href);
  const kept = copy.answers || [];
  const stale = keptAnswers(field, now, site).filter((a) => a.question_key.includes("|") && !a.question_key.startsWith("essay|") && kept.some((b) => b.question_key === a.question_key && String(b.answer ?? "").trim() !== now));
  if (!stale.length) return;
  const r = await send({ type: "saveCustomAnswers", answers: stale }).catch(() => null);
  if (r?.ok) keptNow(stale);
}

// ---- The box the user is in (spec 057 J3) -------------------------------------
// Clicking or tabbing into a box on an application tells the side panel what
// Job Catcher would answer there ("This box: … → I'd answer …"). Nothing is
// drawn on the page: the panel shows it, and only a press there fills or
// remembers. Never a password's or a code's value.
let focusTimer = 0;
let focusedId = "";
// The user's last click or Tab on the page, and where it landed (079 C5).
let userInput = { at: 0, el: null, tab: false };
for (const type of ["pointerdown", "keydown"]) {
  document.addEventListener(
    type,
    (e) => {
      if (!e.isTrusted || trustedFor(controlOf(e))) return;
      if (type === "keydown" && e.key !== "Tab") return;
      userInput = { at: Date.now(), el: e.composedPath?.()[0] || e.target, tab: type === "keydown" };
    },
    true,
  );
}

/** Did the user's own click (on it, or its label) or Tab just bring the focus to this box? */
function userBrought(control) {
  if (Date.now() - userInput.at > 600) return false;
  if (userInput.tab) return true;
  const at = userInput.el;
  if (!at) return false;
  return at === control || !!control.contains?.(at) || !!at.contains?.(control) || at.closest?.("label")?.control === control;
}
function watchFocus() {
  document.addEventListener(
    "focusin",
    (e) => {
      const path = e.composedPath?.() || [];
      if (path.some((n) => /^JEC-UI-/i.test(n?.tagName || ""))) return; // our own on-page UI
      const control = path.find((n) => n?.matches?.(CONTROLS));
      if (!control) return;
      // Job Catcher moving into each box it writes (a fill, a panel press) is
      // never the user's box (079 C5: "This box" jumping to Address, Work
      // Experience 1, LinkedIn as a fill went by): mid-fill, only a box the
      // user just clicked or keyed into counts.
      if ((writingNow() || state === "busy") && !userBrought(control)) return;
      clearTimeout(focusTimer);
      focusTimer = setTimeout(() => reportFocus(control).catch(() => {}), 120);
    },
    true,
  );
}

// The box the "This box" card is for leaves the page (a step drawn in its
// place, a section closed): the card goes too (074), never a stale prompt.
let leaveTimer = 0;
// The box the card is for (079 C5).
let focusedField = null;

// Where Job Catcher's writes were when the running press started (079 C5).
let pressMark = 0;

/**
 * The card's box was written by THIS press of Job Catcher's (a fill, "Use
 * mine", a card's answer: 079 C5, "Login – Not known yet" after Use mine
 * filled it): its card goes — the page shows the answer. A box the user
 * typed in keeps its card (their answer may still be kept from it).
 */
function dropFocusIfWritten(mark) {
  const field = focusedField;
  if (!focusedId || !field || field.id !== focusedId) return;
  if (!session.wroteSince(field.id, mark) || userEdited.has(field.el)) return;
  clearInterval(leaveTimer);
  const id = focusedId;
  focusedId = "";
  focusedField = null;
  send({ type: "boxLeft", id });
}
function watchLeaving(control, id) {
  clearInterval(leaveTimer);
  leaveTimer = setInterval(() => {
    if (!isCurrent() || runtimeGone()) return clearInterval(leaveTimer);
    if (control.isConnected && control.getClientRects?.().length) return;
    clearInterval(leaveTimer);
    if (focusedId === id) focusedId = "";
    send({ type: "boxLeft", id });
  }, 1000);
}

/** A box's own name when no question labels it (its aria-label, placeholder or title). */
function boxName(control) {
  for (const a of ["aria-label", "placeholder", "title"]) {
    const v = String(control.getAttribute?.(a) || "").replace(/\s+/g, " ").trim();
    if (v && !isPlaceholderOption(v)) return v;
  }
  return "";
}

async function reportFocus(control) {
  if (!isCurrent() || runtimeGone() || picker.on) return;
  // Job Catcher is writing a box right now: look again once it's done.
  if (writingNow() || state === "busy") {
    clearTimeout(focusTimer);
    focusTimer = setTimeout(() => reportFocus(control).catch(() => {}), 200);
    return;
  }
  // Only on an application (or a page the user is filling with Job Catcher).
  if (!usedHere && !presenceNow().app) return;
  const { field, fields } = fieldFor(control);
  if (field.id === focusedId) return; // still the same box
  // A row's heading ("Work Experience 1") is no question: no card, and the
  // last box's card goes (081 A).
  if (rowHeadingOnly(field)) {
    if (focusedId) send({ type: "boxLeft", id: focusedId });
    clearInterval(leaveTimer);
    focusedId = "";
    focusedField = null;
    return;
  }
  focusedId = field.id;
  focusedField = field;
  watchLeaving(control, field.id);
  picked.set(field.id, field);
  const type = (control.getAttribute?.("type") || "").toLowerCase();
  const refused = type === "password" ? "password" : pointRefusal(field);
  const site = siteKey(location.href);
  let answer = "";
  let source = "none";
  let unsure = false;
  if (!refused) {
    const copy = (lastCopyAt === location.href && lastCopy) || (await loadCopy());
    if (!copy.signedOut && !copy.unreachable) {
      const t = matchTaught((copy.taught || []).filter((x) => x.site === site || x.site === location.hostname), fields).get(field.id);
      // The shared rule map (072 D1), after the user's own taught boxes: the same rule as a fill's.
      const r = t ? null : ruleDecisionFor(field, fields, copy, location.href);
      if (t) {
        answer = t.profile_key ? copy.values[t.profile_key]?.[0] : t.answer;
        source = "taught";
      } else if (r && !r.skip && r.values?.[0] != null) {
        [answer, source] = [r.values[0], "rule"];
      } else {
        const d = resolve(field, { ...copy, site });
        const first = d.values?.[0];
        if (!d.skip && first != null) [answer, source] = [typeof first === "object" ? first.name || "" : first, d.source];
        else if (d.offer) [answer, source, unsure] = [d.offer, "learned", true];
      }
    }
  }
  // The user moved on to another box while the answer was looked up (079
  // C5): this one's card is never sent late over that one's.
  if (focusedId !== field.id || !isCurrent()) return;
  const raw = refused ? "" : readField(field).trim();
  const value = raw && hasValue(field) && !isPlaceholderOption(raw) ? raw.slice(0, 2000) : "";
  // Remembered for every site only as a question of its own (never a profile
  // box, a legal fact — the profile's — or a box inside a past job's block).
  const inBlock = /\b(employ|experience|work history|education|reference)/i.test(field.hints?.section || "");
  // The same rule as every answer the user gives (session.js keptAnswers): never a
  // legal fact, a conviction, self-ID, a code; a company's question stays with it.
  const kept = refused || inBlock || !hasOwnQuestion(control) ? [] : keptAnswers(field, String(answer || value || "Yes"), site);
  const everywhere = kept.find((a) => !a.question_key.includes("|")) || null;
  send({
    type: "boxFocused",
    site,
    field: {
      id: field.id,
      // Never a nameless "This box" (074): the box's own name when it has no question.
      label: (field.question || boxName(control) || "").slice(0, 200),
      key: profileKeyFor(field) || "",
      kind: field.kind,
      options: field.kind === "checkbox" ? ["Yes", "No"] : (field.options || []).map((o) => o.label).filter(Boolean).slice(0, 60),
    },
    refused: refused || "",
    value,
    answer: String(answer ?? "").slice(0, 2000),
    source,
    unsure,
    learn: everywhere ? { scope: "all", key: everywhere.question_key, question_text: everywhere.question_text } : null,
  });
}

globalThis.__jecAutofill = {
  alive: () => isCurrent() && !runtimeGone(),
  // A sign-in is about to happen (074 C): learn what's typed here now, while
  // still signed out; resolves once the background has it.
  noticeNow: () => (isCurrent() ? notice("signin").then(() => true) : null),
  report: () => (isCurrent() ? scanReportNow().report : null),
  snapshot: () => (isCurrent() ? snapshotNow() : null),
  // A page photo is about to be taken (spec 092): the text of every private
  // box in this frame is made invisible (how many; resolves once drawn),
  // then put back. The boxes' values are never touched.
  hidePrivate: () => {
    let fields = [];
    try {
      fields = session.scan();
    } catch {
      fields = [];
    }
    const n = hidePrivate(privateBoxes(fields, document, questionFor));
    if (!n) return 0;
    return new Promise((done) => {
      const end = () => done(n);
      setTimeout(end, 150);
      requestAnimationFrame(() => requestAnimationFrame(end));
    });
  },
  showPrivate: () => showPrivate(),
  // "Read the page again" (spec 034): what this frame sees, even with no form
  // here (a sign-in page's boxes), never a value.
  presence: () => (isCurrent() ? session.presence(taughtHere) : null),
  // Apply with Claude (spec 022): every question here with its answer, for
  // the photos' review. Read by the background in every frame.
  answers: () => (isCurrent() ? pageAnswers(session.scan(), readField) : []),
  // The live view (spec 026): the same, with what Job Catcher filled marked,
  // and each box's choices (spec 033), also the ones seen when filling a
  // dropdown that only shows them when opened (Workday).
  live: () => {
    if (!isCurrent()) return [];
    const report = session.report();
    for (const e of [...report.entries, ...(report.need_you || [])]) if (e.options?.length) choicesSeen.set(e.id, e.options);
    return pageAnswers(session.scan(), readField, new Set(report.entries.map((e) => e.id)), { choices: choicesSeen });
  },
  // The site's own name for the step on screen (spec 033).
  step: () => (isCurrent() ? stepName(document) : ""),
  // Apply for me (spec 045): the step's sheet for the app — every box with
  // its value, where it came from, required, "check this" — and whether the
  // site's last Submit is here. Never a password or a code.
  sheet: () => {
    if (!isCurrent()) return null;
    const report = session.report();
    for (const e of [...report.entries, ...(report.need_you || [])]) if (e.options?.length) choicesSeen.set(e.id, e.options);
    const boxes = stepBoxes(session.scan(), readField, report, { mine: (f) => !!f.el && isUsers(f.el), choices: choicesSeen });
    return { boxes, final: finalSubmitShown(document), step: TOP ? stepName(document) : "" };
  },
  // A fix the user made in the app (spec 045): only that box changes, never
  // one the user typed in or chose on the page themselves (their edit wins);
  // it's kept for next time like a Needs-you answer (spec 044).
  fixBox: async (fix) => {
    if (!isCurrent() || !fix?.q || fix.to == null) return { ok: false };
    const field = boxForFix(session.scan(), fix);
    if (!field) return { ok: false, reason: "not_here" };
    if (field.el && isUsers(field.el)) return { ok: false, reason: "yours" };
    // "Save for next time" off in the app (045 C): put in, never kept.
    const r = await session.fix(field.id, String(fix.to), { remember: fix.keep !== false });
    usedHere = true;
    report({ action: true });
    if (r.ok) return { ok: true };
    // Why not, and the box's choices (0.55.1): "No choice matches 'Mobile' — pick one: Home, Home Cellular".
    const options = (r.options?.length ? r.options : choicesOf(field, choicesSeen)).slice(0, 60);
    return { ok: false, reason: r.reason || "rejected", ...(options.length ? { options } : {}) };
  },
};

// ---- Start ----------------------------------------------------------------

function start() {
  if (!document.body || !isCurrent()) return;
  // Keep filling carries over from the last step's page (same tab, same site).
  send({ type: "getKeepFilling" }).then((r) => {
    keepOn = !!r?.on;
    keepAt = location.href;
    keepUserOff = !!r?.userOff;
    if (keepOn) usedHere = true; // the application they're filling, next page
    if (keepOn) check();
    if (keepOn) goingAfterLoad().catch(() => {}); // Keep going's press loaded this page (085 B2)
    nextAfterLoad().catch(() => {}); // a Next page press loaded this page (085)
  });
  watchForAdvance();
  watchFocus();
  sayStep();
  check();
  // A frame holding a box the user taught here counts as a form, however small.
  send({ type: "taughtHere", site: siteKey(location.href), host: location.hostname }).then((r) => {
    taughtHere = r?.taught || [];
    if (taughtHere.length) {
      lastSig = "";
      check();
    }
  });
  const observer = new MutationObserver(() => {
    if (!isCurrent()) {
      observer.disconnect();
      return;
    }
    // At most every 300 ms, even on a page that never stops changing.
    checkTimer ||= setTimeout(() => {
      checkTimer = null;
      check();
    }, 300);
  });
  observer.observe(document.body, OBSERVE);
  pageObserver = observer;
  // A page whose components arrive late (their library loads after the page,
  // 085 E) draws its boxes without one change the observer sees: looked at
  // again a few times while the page settles.
  for (const ms of SETTLE_LOOKS) setTimeout(() => isCurrent() && check(), ms);
  watchForSubmit({ isCurrent, onSubmit: (job) => send({ type: "markApplied", job }) });
  // Any site (spec 052): the site's own "application sent" after the user's
  // Submit moves the saved job to Applied; an error instead never does.
  watchSubmits({ send, isCurrent });
  // The page is leaving, or the site's own Next / Submit is pressed (spec
  // 060): the fill record says what the boxes hold now — a box the user
  // changed since the fill is "changed by you". (Its own listeners: learning
  // has its own.)
  window.addEventListener("pagehide", () => syncRecord({ final: true }));
  document.addEventListener(
    "click",
    (e) => {
      if (!record) return;
      // Next / Continue / Submit, found the way capture.js finds it (its
      // label, aria-label or value; never Job Catcher's own buttons).
      if (advanceButtonIn(e.composedPath?.() || [])) syncRecord();
    },
    true,
  );
  // A frame going away (a pop-up's frame closed) takes its form with it.
  window.addEventListener("pagehide", () => {
    if (lastSent) send({ type: "formPresence", presence: { form: false } });
  });
  // ...and back from the back/forward cache: say so again.
  window.addEventListener("pageshow", (e) => {
    if (!e.persisted) return;
    lastSig = "";
    lastSent = "";
    check();
  });
}

// A copy injected while the page is still loading waits for its body.
if (document.body) start();
else document.addEventListener("DOMContentLoaded", start, { once: true });

// Apply with Claude (spec 022): idle until the background says an application
// is open on this site; then Submit presses wait for the user's OK, and the
// top frame scrolls for the photos.
let applyMode = null;
try {
  applyMode = startApplyMode({ send, isCurrent, scan: () => session.scan(), readField });
  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg?.type !== "applyPage" || !isCurrent() || window.top !== window) return;
    Promise.resolve(applyMode.answer(msg))
      .then(reply)
      .catch(() => reply(null));
    return true;
  });
} catch {
  /* orphaned */
}
