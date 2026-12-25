// "Save this page for testing" (spec 053), in the background: read every frame
// of the tab, take every personal detail out, and hold the result for the
// user's preview. Nothing is sent until the user presses Send; Cancel (or a
// new recording of the tab) drops it.
//
// Pure apart from what's passed in, so it's unit-tested (test/recording.spec.js).
import { bareUrl, kindsSaid, scrub, secretsOf, stillHoldsSsn } from "../autofill/recording.js";

export const KIND = "job_catcher_recording";
export const MAX_BYTES = 3_000_000; // compressed, as the server takes it
const HOLD_MS = 10 * 60_000; // a preview nobody sent is dropped after this

/** JSON, gzip-compressed (the browser's own CompressionStream). */
export async function gzipJson(value) {
  const stream = new Blob([JSON.stringify(value)]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * @param {{
 *   collect: (tabId: number) => Promise<{url: string, frames: object[]}>,
 *   readCopy: () => Promise<object | null>,
 *   post: (bytes: Uint8Array) => Promise<{ok: boolean, error?: string}>,
 *   version: string,
 *   now?: () => number,
 * }} deps
 *   collect: the tab's address and each frame's snapshot (frameId added);
 *   readCopy: what Job Catcher knows about the user (profile, answers, résumé);
 *   post: sends the bytes with the user's pass, never retried.
 */
export function createRecorder({ collect, readCopy, post, version, now = () => Date.now() }) {
  const held = new Map(); // tabId -> {bytes, at}

  /** Record the tab and say what was taken out. Nothing is sent. */
  async function prepare(tabId) {
    held.delete(tabId);
    const copy = await readCopy().catch(() => null);
    if (!copy) return { ok: false, error: "Sign in to Job Catcher first, so it knows what to take out." };
    const { url, frames } = await collect(tabId);
    // A frame's cover letter is only a list of words to take out: never sent.
    const letters = [];
    const usable = (frames || [])
      .filter((f) => f && typeof f.html === "string")
      .map(({ letter, ...f }) => {
        if (letter) letters.push(letter);
        return f;
      });
    if (!usable.length) return { ok: false, error: "Job Catcher can't read this page. Refresh it, then try again." };
    const raw = { kind: KIND, version, url: bareUrl(url), saved_at: new Date(now()).toISOString(), frames: usable };
    const secrets = secretsOf({ ...copy, letterText: [copy.letterText, ...letters].filter(Boolean).join("\n") });
    const { recording, replaced, byKind } = scrub(raw, secrets);
    // The upload is packed bytes: no later check can read it (spec 093). So
    // the last look is here, and a page that still shows one is not sent.
    if (stillHoldsSsn(recording)) return { ok: false, error: "This page still shows a number that looks like a Social Security number, so it was not saved. Clear that box, then try again." };
    const bytes = await gzipJson(recording);
    if (bytes.length > MAX_BYTES) return { ok: false, error: "This page is too big to save (over 3 MB packed)." };
    held.set(tabId, { bytes, at: now() });
    return {
      ok: true,
      preview: {
        replaced,
        kinds: kindsSaid(byKind),
        frames: usable.length,
        boxes: usable.reduce((n, f) => n + (f.boxes?.length || 0), 0),
        kb: Math.max(1, Math.round(bytes.length / 1024)),
      },
      // "See what will be sent": exactly what Send sends, page by page.
      // A frame with no address of its own says so; only the top one is the page's.
      sent: recording.frames.map((f) => ({ url: f.url || (f.top === false ? "" : recording.url), html: f.html, boxes: (f.boxes || []).map((b) => `${b.label} · ${b.kind} · ${b.decision}`) })),
    };
  }

  // Tabs whose recording is on its way (071 P): a second Send while the
  // first is still uploading (the panel stopped waiting) never sends it twice.
  const sending = new Set();

  /** Send the held recording: only on the user's press. */
  async function send(tabId) {
    if (sending.has(tabId)) return { ok: false, busy: true, error: "Still sending this page. Wait a moment: it goes once." };
    const h = held.get(tabId);
    if (!h || now() - h.at > HOLD_MS) {
      held.delete(tabId);
      return { ok: false, error: "Save the page again first." };
    }
    sending.add(tabId);
    try {
      const out = await post(h.bytes).catch(() => ({ ok: false, error: "Couldn't reach Job Enhancer. Try again." }));
      if (out.ok) held.delete(tabId); // sent once; a failed send can be tried again
      return out;
    } finally {
      sending.delete(tabId);
    }
  }

  function cancel(tabId) {
    held.delete(tabId);
    return { ok: true };
  }

  return { prepare, send, cancel };
}
