// The panel's only ways out: messages to the background (the single API caller)
// and a few tab helpers. Typed loosely: the background's replies are described
// in specs/015-job-catcher-autofill-overhaul/contracts/extension-messages.md.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Reply = { ok?: boolean; error?: string; [k: string]: any } | null;

/** Said when a press got no answer in time (071 P): its buttons are free again. */
export const NO_ANSWER = "Job Catcher didn't answer in time. Check the page, then try again.";

/** Said when a box's earlier answer is still going in (071 P): never two writes at once. */
export const BOX_BUSY = "Still working on that box. Check it on the page in a moment.";

/**
 * Why a write into one box didn't go in, when it isn't the page refusing it
 * (071 P): no answer in time, or the box still busy with an earlier answer.
 * "" otherwise: the caller's own words ("didn't take that") apply.
 */
export function noWriteSays(r: Reply): string {
  if (r?.reason === "busy") return BOX_BUSY;
  if (r?.timedOut || r?.reason === "slow") return NO_ANSWER;
  // A date the page didn't show, or typed without its month (074 A1): what to do.
  if (r?.reason === "date" && typeof r.say === "string" && r.say) return r.say;
  return "";
}

/**
 * The longest the panel waits on a press that reaches into the page (071 P).
 * A site that hangs, or a worker Chrome stopped mid-press, must never leave a
 * button spinning (or a deck of disabled ones) until the panel is closed.
 * Where the background has its own limit (Autofill: 90 s a frame, then a
 * second try; one box: 60 s, its answer saved within 25 s) the panel's is
 * above it, so a slow press that works still answers first. The others
 * (Look again, the page report, Save this page) have none in the background:
 * the panel's is the only one. A press that timed out may still finish in
 * the page; a second one on the same box, or a second Send, is refused
 * until it does (never two at once).
 */
export const WAIT_MS: Record<string, number> = {
  // A press: every frame (90 s each), then a fresh look and a second try.
  pressAutofill: 240_000,
  // One box written, read back once the page settles, and maybe kept (the
  // background gives the page 60 s, and a waking server its own time).
  fillAction: 75_000,
  focusAction: 75_000,
  fillPicked: 75_000,
  // "Which is this?" (084): one box, like a Fix.
  fillChosen: 75_000,
  addToProfile: 75_000,
  readAgain: 60_000,
  scanReport: 30_000,
  recordPage: 90_000,
  sendRecording: 90_000,
  // "Allow typing" (071 B): the boxes typed again with Chrome's own keys (the
  // background gives each frame 60 s; the typing itself stops at 20 s).
  typeLikeYou: 75_000,
  // One page at a time (085): the page's own Next pressed, and the next step waited for (the background gives it 20 s).
  nextPage: 30_000,
  // "Write it for me" (086 B) and "Use AI" / the résumé help (087 US8/US9):
  // the background gives the app 25 s (091 FR-502); the panel a little more.
  essayDraft: 30_000,
  aiAnswer: 30_000,
  historyHelp: 30_000,
};

/** The browser tests (an app on this computer) may shorten the waits; users' copies never do. */
function waitFor(type: string): number | null {
  const ms = WAIT_MS[type];
  if (!ms) return null;
  const cfg = (self as unknown as { JOB_ENHANCER_CONFIG?: { APP_URL?: string; PANEL_TEST_WAIT_MS?: number } }).JOB_ENHANCER_CONFIG;
  const local = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\/?$/.test(cfg?.APP_URL || "");
  return local && Number.isFinite(cfg?.PANEL_TEST_WAIT_MS) ? Number(cfg?.PANEL_TEST_WAIT_MS) : ms;
}

/**
 * Message the background. Never throws: a failure is a null reply. A press
 * that reaches into the page (WAIT_MS) gets `{ ok: false, timedOut: true,
 * reason: "slow", error: NO_ANSWER }` when nothing came back in time.
 */
export async function send(msg: Record<string, unknown>): Promise<Reply> {
  const asked = (async () => {
    try {
      return ((await chrome.runtime.sendMessage(msg)) as Reply) ?? null;
    } catch {
      return null;
    }
  })();
  const ms = waitFor(String(msg.type || ""));
  if (ms == null) return asked;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Reply>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, timedOut: true, reason: "slow", error: NO_ANSWER }), ms);
  });
  try {
    return await Promise.race([asked, late]);
  } finally {
    clearTimeout(timer);
  }
}

export const appUrl = (): string =>
  (self as unknown as { JOB_ENHANCER_CONFIG?: { APP_URL?: string } }).JOB_ENHANCER_CONFIG?.APP_URL || "";

/**
 * The tab the panel is helping with: the active tab of this window. Tests open
 * the panel as a page and name the tab with ?tab=<id>.
 */
export async function targetTab(): Promise<chrome.tabs.Tab | null> {
  const forced = Number(new URLSearchParams(location.search).get("tab"));
  try {
    if (forced) return await chrome.tabs.get(forced);
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab ?? null;
  } catch {
    return null;
  }
}

/** Robust copy: the panel can lose focus (e.g. after opening a Claude tab). */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.top = "-1000px";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export function pdfBlobUrl(b64: string): string {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
}

// --- Claude (the user's own) -------------------------------------------------

export const CLAUDE_NEW = "https://claude.ai/new";
const CLAUDE_TABS = ["https://claude.ai/*", "https://*.claude.ai/*"];

async function currentWindowId(): Promise<number | undefined> {
  try {
    return (await chrome.windows.getCurrent()).id;
  } catch {
    return undefined;
  }
}

async function claudeTabs(): Promise<chrome.tabs.Tab[]> {
  const windowId = await currentWindowId();
  try {
    return await chrome.tabs.query(windowId != null ? { url: CLAUDE_TABS, windowId } : { url: CLAUDE_TABS });
  } catch {
    return [];
  }
}

export async function hasClaudeTab(): Promise<boolean> {
  return (await claudeTabs()).length > 0;
}

/** Résumé drafts always land on the user's Claude Project. */
export async function openClaudeProject(projectUrl: string): Promise<"focused" | "navigated" | "opened"> {
  // Only ever a claude.ai address (the account allows nothing else either).
  const url = /^https:\/\/claude\.ai\//i.test(projectUrl) ? projectUrl : CLAUDE_NEW;
  const [existing] = await claudeTabs();
  if (existing?.id) {
    try {
      const base = url.split("?")[0].replace(/\/+$/, "");
      const here = (existing.url || "").replace(/\/+$/, "");
      if (here && here.startsWith(base)) {
        await chrome.tabs.update(existing.id, { active: true });
        return "focused";
      }
      await chrome.tabs.update(existing.id, { url, active: true });
      return "navigated";
    } catch {
      /* the tab closed meanwhile: open a new one */
    }
  }
  await openTab(url);
  return "opened";
}

async function openTab(url: string) {
  const windowId = await currentWindowId();
  try {
    await chrome.tabs.create(windowId != null ? { url, windowId } : { url });
  } catch {
    /* can't open tabs right now; the prompt is still on the clipboard */
  }
}

/** Focus an open Claude tab, or open the user's project. */
export async function openClaude(projectUrl: string): Promise<"focused" | "opened"> {
  const [existing] = await claudeTabs();
  if (existing?.id) {
    try {
      await chrome.tabs.update(existing.id, { active: true });
      return "focused";
    } catch {
      /* the tab closed meanwhile: open a new one */
    }
  }
  await openTab(/^https:\/\/claude\.ai\//i.test(projectUrl) ? projectUrl : CLAUDE_NEW);
  return "opened";
}
