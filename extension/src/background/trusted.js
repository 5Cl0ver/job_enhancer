// Rung 3 of the write ladder (071 B): keys and clicks Chrome itself sends.
//
// Some pages (Workday's month / year boxes, a few lists) keep only what a
// person really typed or clicked: they check `event.isTrusted`, which no
// script can fake. Chrome's debugger protocol is the one way an extension can
// send input the page can't tell from a person's (Input.dispatchKeyEvent /
// Input.dispatchMouseEvent). It needs the "debugger" permission (required, used only after the user's yes), and
// while attached Chrome shows a "Job Catcher started debugging this browser"
// bar. So:
//   - attached only while one fill press runs (`end` detaches right after),
//     never longer than HARD_CAP_MS, and detached when it goes quiet;
//   - the user's Cancel on Chrome's bar (onDetach "canceled_by_user") means
//     "no" for the rest of this press: the boxes are left as rungs 1–2 left them;
//   - only a short list of plain commands, checked here: a click at a point,
//     typing text, a few named keys, select-all + delete.
// The content script decides which box, where it is on screen and that it's
// the one in focus (autofill/widgets.js); this file only sends the input.
// Chrome's pieces are passed in, so it's unit-tested with a fake debugger
// (test/real-keystrokes-071.spec.js).

export const PROTOCOL = "1.3";
/** Never attached longer than this, whatever happens. */
export const HARD_CAP_MS = 20_000;
/** Detached when a press stops asking for this long (it ended without saying). */
export const IDLE_MS = 8_000;
/** The most a single request may hold, and the longest text typed. */
export const MAX_OPS = 12;
export const MAX_TEXT = 300;

/** The named keys it may press, as Chrome's protocol wants them. Never Enter
 * (a real Enter in a one-line box submits its form) and never Tab. */
const KEYS = {
  Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
  Backspace: { key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38 },
};
export const KEY_NAMES = Object.keys(KEYS);

/** A character's key and code (US layout) and its legacy key number, where there is a plain one. */
function charKey(ch) {
  if (/^[a-z]$/i.test(ch)) return { key: ch, code: `Key${ch.toUpperCase()}`, windowsVirtualKeyCode: ch.toUpperCase().charCodeAt(0), text: ch };
  if (/^\d$/.test(ch)) return { key: ch, code: `Digit${ch}`, windowsVirtualKeyCode: ch.charCodeAt(0), text: ch };
  if (ch === " ") return { key: " ", code: "Space", windowsVirtualKeyCode: 32, text: " " };
  // Anything else (punctuation, an accent, another script): the character
  // itself is what's inserted; no key number pretends to be a key.
  return { key: ch, text: ch };
}

/**
 * The protocol events for one command (pure: what is sent, in order).
 * "attach" sends nothing: it only makes sure Chrome's bar is up before the
 * content script measures where a box is.
 * @param {{op: string, x?: number, y?: number, text?: string, key?: string}} op
 * @param {{mac?: boolean}} [env]
 * @returns {{method: string, params: object}[]}
 */
export function eventsFor(op, { mac = false } = {}) {
  const key = (params) => ({ method: "Input.dispatchKeyEvent", params });
  const down = (k) => key({ type: k.text ? "keyDown" : "rawKeyDown", ...k, ...(k.text ? { unmodifiedText: k.text } : {}) });
  const up = (k) => key({ type: "keyUp", key: k.key, ...(k.code ? { code: k.code } : {}), ...(k.windowsVirtualKeyCode ? { windowsVirtualKeyCode: k.windowsVirtualKeyCode } : {}) });
  if (op.op === "click") {
    const at = { x: op.x, y: op.y };
    return [
      { method: "Input.dispatchMouseEvent", params: { type: "mouseMoved", ...at, button: "none", buttons: 0 } },
      { method: "Input.dispatchMouseEvent", params: { type: "mousePressed", ...at, button: "left", buttons: 1, clickCount: 1 } },
      { method: "Input.dispatchMouseEvent", params: { type: "mouseReleased", ...at, button: "left", buttons: 0, clickCount: 1 } },
    ];
  }
  if (op.op === "type") return [...String(op.text)].flatMap((ch) => [down(charKey(ch)), up(charKey(ch))]);
  if (op.op === "key") return [down(KEYS[op.key]), up(KEYS[op.key])];
  if (op.op === "clear") {
    // Select all (the editing command, so it works on every system), then delete.
    const a = { key: "a", code: "KeyA", windowsVirtualKeyCode: 65 };
    const mod = mac ? 4 : 2; // Meta on a Mac, Ctrl elsewhere
    return [
      key({ type: "rawKeyDown", ...a, modifiers: mod, commands: ["selectAll"] }),
      key({ type: "keyUp", ...a, modifiers: mod }),
      down(KEYS.Backspace),
      up(KEYS.Backspace),
    ];
  }
  return [];
}

/** Is this a command this file sends (the content script's request checked)? */
export function validOp(op) {
  if (!op || typeof op !== "object") return false;
  if (op.op === "click") return [op.x, op.y].every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n < 100_000);
  // Never a line break or a tab: typed for real, one submits a form or moves on.
  if (op.op === "type") return typeof op.text === "string" && op.text.length > 0 && op.text.length <= MAX_TEXT && !/[\r\n\t]/.test(op.text);
  if (op.op === "key") return KEY_NAMES.includes(op.key);
  return op.op === "clear" || op.op === "attach";
}

/**
 * @param {{
 *   dbg: {attach: Function, detach: Function, sendCommand: Function, onDetach: {addListener: Function}},
 *   now?: () => number,
 *   timer?: {set: Function, clear: Function},
 *   mac?: () => Promise<boolean>,
 * }} deps  `dbg`: chrome.debugger (promise style).
 */
export function createTrusted({ dbg, now = Date.now, timer = { set: (f, ms) => setTimeout(f, ms), clear: (t) => clearTimeout(t) }, mac = async () => false, settleMs = 250 }) {
  /** tabId → {at, idle, cap, busy} while attached. */
  const attached = new Map();
  /** Tabs whose user pressed Cancel on Chrome's bar during this press. */
  const refused = new Set();
  /** Tabs where it failed once this press (no attach, an error): never tried again until the press ends. */
  const stopped = new Set();
  /** Tabs Job Catcher is detaching itself (its own detach is never the user's "no"). */
  const leaving = new Set();
  /** Every attach this worker made (tests and the panel's heads-up). */
  let attaches = 0;

  dbg.onDetach.addListener((source, reason) => {
    const tabId = source?.tabId;
    if (tabId == null || !attached.has(tabId)) return;
    forget(tabId);
    if (!leaving.has(tabId) && reason === "canceled_by_user") refused.add(tabId);
  });

  function forget(tabId) {
    const a = attached.get(tabId);
    if (!a) return;
    timer.clear(a.idle);
    timer.clear(a.cap);
    attached.delete(tabId);
  }

  async function detach(tabId) {
    if (!attached.has(tabId)) return;
    leaving.add(tabId);
    forget(tabId);
    try {
      await dbg.detach({ tabId });
    } catch {
      /* already gone (the tab closed, the user's Cancel) */
    } finally {
      leaving.delete(tabId);
    }
  }

  async function attach(tabId) {
    if (attached.has(tabId)) return true;
    try {
      await dbg.attach({ tabId }, PROTOCOL);
    } catch {
      return false; // another debugger holds the tab, a page Chrome guards, no permission
    }
    attaches++;
    const a = { at: now(), idle: null, cap: null };
    // At the cap it's over for this press: never a second attach (and bar) after it.
    a.cap = timer.set(() => {
      stopped.add(tabId);
      return detach(tabId);
    }, HARD_CAP_MS);
    attached.set(tabId, a);
    // Chrome's bar has just pushed the page down: a moment for it to settle
    // before anything is measured or clicked.
    if (settleMs) await new Promise((r) => setTimeout(r, settleMs));
    return true;
  }

  function quietAfter(tabId) {
    const a = attached.get(tabId);
    if (!a) return;
    timer.clear(a.idle);
    a.idle = timer.set(() => detach(tabId), IDLE_MS);
  }

  /**
   * Send these commands to the tab, attaching first if needed.
   * @returns {Promise<{ok: boolean, reason?: "refused"|"invalid"|"attach_failed"|"cap"|"failed"}>}
   */
  /** One request at a time per tab: two writers (two frames, a panel answer
   * during a press) never interleave their keys. */
  const locks = new Map();
  function run(tabId, ops) {
    const prev = locks.get(tabId) || Promise.resolve();
    const next = prev.catch(() => {}).then(() => runNow(tabId, ops));
    locks.set(tabId, next);
    next.finally(() => locks.get(tabId) === next && locks.delete(tabId)).catch(() => {});
    return next;
  }

  async function runNow(tabId, ops) {
    if (refused.has(tabId)) return { ok: false, reason: "refused" };
    if (stopped.has(tabId)) return { ok: false, reason: "failed" };
    if (!Array.isArray(ops) || !ops.length || ops.length > MAX_OPS || !ops.every(validOp)) return { ok: false, reason: "invalid" };
    if (!(await attach(tabId))) {
      stopped.add(tabId);
      return { ok: false, reason: "attach_failed" };
    }
    const a = attached.get(tabId);
    if (now() - a.at > HARD_CAP_MS) {
      await detach(tabId);
      return { ok: false, reason: "cap" };
    }
    timer.clear(a.idle);
    const isMac = await mac().catch(() => false);
    try {
      for (const op of ops) {
        for (const e of eventsFor(op, { mac: isMac })) {
          if (!attached.has(tabId)) return { ok: false, reason: refused.has(tabId) ? "refused" : "failed" };
          await dbg.sendCommand({ tabId }, e.method, e.params);
        }
      }
    } catch {
      // Detached under it (the user's Cancel on Chrome's bar) or a command
      // refused: no more this press, never a second attach and a second bar.
      await detach(tabId);
      stopped.add(tabId);
      return { ok: false, reason: refused.has(tabId) ? "refused" : "failed" };
    }
    quietAfter(tabId);
    return { ok: true };
  }

  /** The press is over: detach now, and the user's "no" is forgotten for the next one. */
  async function end(tabId) {
    await detach(tabId);
    refused.delete(tabId);
    stopped.delete(tabId);
  }

  return { run, end, isAttached: (tabId) => attached.has(tabId), refusedNow: (tabId) => refused.has(tabId), attachCount: () => attaches };
}
