// A photo of the visible tab, shrunk for the app: Apply with Claude's page
// photos (spec 022) and the owner's "Report a problem here" (spec 032) share
// it. Chrome allows 2 captures a second across the whole extension, so every
// capture takes the next free slot first (reserved at once, so two callers at
// the same moment get different slots) and waits for it.

export const CAPTURE_GAP_MS = 550; // Chrome allows 2 captures a second
const MAX_WIDTH = 1200;
const MAX_BYTES = 390_000;

let nextFree = 0;

/**
 * Run in every frame of the tab, right before and right after a picture.
 * Where Job Catcher's reader is loaded it decides which boxes are private
 * (privateShown.js). Where it is NOT (a frame still loading, a frame it
 * does not read), this stands in for it and hides the text of EVERY typing
 * box that holds something (spec 093: the guard used to fail open there).
 * Self-contained: it is handed to the page as it is.
 */
function hideOrShow(name) {
  const api = globalThis.__jecAutofill;
  if (api?.[name]) return api[name]();
  const KEY = "__jecHiddenForPhoto";
  const put = () => {
    for (const [el, css] of globalThis[KEY] || []) {
      try {
        el.style.cssText = css;
      } catch {
        /* a box gone mid-way */
      }
    }
    globalThis[KEY] = [];
  };
  put();
  if (name !== "hidePrivate") return 0;
  const list = [];
  const skip = /^(hidden|checkbox|radio|file|submit|button|reset|image|range|color)$/i;
  for (const el of document.querySelectorAll('input, textarea, [contenteditable]:not([contenteditable="false"])')) {
    if (el.tagName === "INPUT" && skip.test(el.getAttribute("type") || "")) continue;
    const holds = typeof el.value === "string" ? el.value : el.textContent;
    if (!holds) continue;
    list.push([el, el.style.cssText]);
    el.style.setProperty("color", "transparent", "important");
    el.style.setProperty("-webkit-text-fill-color", "transparent", "important");
    el.style.setProperty("text-shadow", "none", "important");
  }
  globalThis[KEY] = list;
  if (list.length) setTimeout(put, 4000); // put back by itself if "done" never arrives
  return list.length;
}

/** Ask every frame of a tab for something (hidePrivate / showPrivate): the total, or null when the tab could not be asked at all. */
async function inFrames(c, tabId, name) {
  if (tabId == null || !c?.scripting?.executeScript) return null;
  try {
    const res = await c.scripting.executeScript({ target: { tabId, allFrames: true }, func: hideOrShow, args: [name] });
    if (!Array.isArray(res) || !res.length) return null;
    return res.reduce((sum, r) => sum + (Number(r?.result) || 0), 0);
  } catch {
    return null; // a page Job Catcher cannot run in
  }
}

async function shownTab(c, windowId) {
  try {
    const tabs = await c?.tabs?.query?.({ active: true, windowId });
    return tabs?.[0]?.id ?? null;
  } catch {
    return null;
  }
}

/** Reserve the next capture slot now; resolves when it comes. */
export function captureSlot() {
  const now = Date.now();
  const at = Math.max(now, nextFree);
  nextFree = at + CAPTURE_GAP_MS;
  const wait = at - now;
  return wait > 0 ? new Promise((r) => setTimeout(r, wait)) : Promise.resolve();
}

/**
 * The window's visible tab as a JPEG under 400 KB, or null (hidden,
 * minimised). A private box's text is never in the picture (spec 092): each
 * frame hides it right before (a Social Security number whatever its box is
 * called, a code, a card number) and puts it back right after. No picture
 * at all when the page could not be checked (spec 093).
 */
export async function capture(c, windowId) {
  await captureSlot();
  const tabId = await shownTab(c, windowId);
  const hid = await inFrames(c, tabId, "hidePrivate");
  // Spec 093: a page that could not be checked is never photographed.
  if (hid === null) return null;
  let url;
  try {
    url = await c.tabs.captureVisibleTab(windowId, { format: "jpeg", quality: 70 });
  } catch {
    return null; // the window is hidden or minimised
  } finally {
    if (hid !== 0) await inFrames(c, tabId, "showPrivate");
  }
  const blob = await (await fetch(url)).blob();
  return shrink(blob);
}

/** At most 1200 px wide and under the app's 400 KB, as JPEG. */
export async function shrink(blob) {
  if (typeof OffscreenCanvas === "undefined" || typeof createImageBitmap === "undefined") {
    return blob.size <= MAX_BYTES ? blob : null;
  }
  const img = await createImageBitmap(blob);
  const scale = Math.min(1, MAX_WIDTH / img.width);
  const canvas = new OffscreenCanvas(Math.round(img.width * scale), Math.round(img.height * scale));
  canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
  img.close?.();
  for (const quality of [0.6, 0.45, 0.3]) {
    const out = await canvas.convertToBlob({ type: "image/jpeg", quality });
    if (out.size <= MAX_BYTES) return out;
  }
  return null;
}

/** Tests only: forget the slots taken. */
export function resetCaptureSlots() {
  nextFree = 0;
}
