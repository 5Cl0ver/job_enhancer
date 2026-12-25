// A photo of the visible tab, shrunk for the app: Apply with Claude's page
// photos (spec 022) and the owner's "Report a problem here" (spec 032) share
// it. Chrome allows 2 captures a second across the whole extension, so every
// capture takes the next free slot first (reserved at once, so two callers at
// the same moment get different slots) and waits for it.

export const CAPTURE_GAP_MS = 550; // Chrome allows 2 captures a second
const MAX_WIDTH = 1200;
const MAX_BYTES = 390_000;

let nextFree = 0;

/** Ask every frame of a tab's content script for something (hidePrivate / showPrivate): the total, or null when it could not be asked. */
async function inFrames(c, tabId, name) {
  if (tabId == null || !c?.scripting?.executeScript) return null;
  try {
    const res = await c.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: (n) => globalThis.__jecAutofill?.[n]?.() ?? null,
      args: [name],
    });
    return (res || []).reduce((sum, r) => sum + (Number(r?.result) || 0), 0);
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
 * called, a code, a card number) and puts it back right after.
 */
export async function capture(c, windowId) {
  await captureSlot();
  const tabId = await shownTab(c, windowId);
  const hid = await inFrames(c, tabId, "hidePrivate");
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
