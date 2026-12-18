// AI page mapping (spec 087 PR 6), the background's side: a page's outline
// (autofill/mapPacket.js) → POST /v1/fill-map → each box's decision, by its
// own id. PURE (no chrome.*: the requests are handed in): unit-tested in
// test/fill-map-087.spec.js.
//
// - One call a page, at most `DEADLINE_MS` (the app gives the AI 20 s).
//   Past that the request is aborted and the boxes stay as they are. A
//   failure or "off" is an answer, never a throw.
// - What comes back is read again (`readMap`): `fill` only from the user's
//   own confirmed map or the owner's promotion; the AI alone is a card.
// - "Use it" (`confirm`), "Not this" (`reject`) and a write that didn't
//   hold (`failed`, by the box's fingerprint) are sent as they happen.

import { readMap } from "../autofill/mapPacket.js";

export const DEADLINE_MS = 25_000;
/** How long "off here, nothing of yours" is believed for a site before asking again. */
export const OFF_MS = 10 * 60_000;
const TIMED_OUT = Symbol("timed out");

/**
 * @param {{post: (path: string, body: object, signal?: AbortSignal) => Promise<object|null>, deadlineMs?: number}} deps
 */
export function createFillMap({ post, deadlineMs = DEADLINE_MS, now = () => Date.now() }) {
  /** host → until when the app said "off" with nothing of the user's there. */
  const offUntil = new Map();
  const none = (reason, on = false) => ({ on, reason, decisions: {}, ai: "off" });
  const where = (packet) => ({ system: String(packet?.system || "generic").slice(0, 32), host: String(packet?.host || "").slice(0, 255) });

  async function map(packet) {
    try {
      const boxes = Array.isArray(packet?.boxes) ? packet.boxes.slice(0, 80) : [];
      // Nothing for the AI to read beyond what the rules read: no request.
      if (!boxes.some((b) => !b.known)) return none(null);
      if (typeof post !== "function") return none("unavailable");
      const host = String(packet?.host || "");
      if (now() < (offUntil.get(host) || 0)) return none("off");
      const abort = new AbortController();
      let timer;
      const late = new Promise((resolve) => {
        timer = setTimeout(() => {
          abort.abort();
          resolve(TIMED_OUT);
        }, deadlineMs);
      });
      const body = { ...where(packet), boxes };
      const reply = await Promise.race([Promise.resolve().then(() => post("/v1/fill-map", body, abort.signal)).catch(() => null), late]).finally(() => clearTimeout(timer));
      if (reply === TIMED_OUT) return none("timeout");
      if (!reply || typeof reply !== "object") return none("unavailable");
      const decisions = readMap(reply, boxes.map((b) => b.id));
      if (!reply.on && !Object.keys(decisions).length) offUntil.set(host, now() + OFF_MS);
      return { on: !!reply.on, reason: null, decisions, ai: typeof reply.ai === "string" ? reply.ai : "off" };
    } catch {
      return none("unavailable");
    }
  }

  const send = async (path, body) => {
    try {
      return (await post(path, body)) || null;
    } catch {
      return null;
    }
  };

  return {
    map,
    /** The account or the switch changed: ask again next time. */
    forget: () => offUntil.clear(),
    /** "Use it": the map for this box is the user's from now on. */
    confirm: (packet, box, key, widget = "unknown") => (box ? (offUntil.clear(), send("/v1/fill-map/confirm", { ...where(packet), box, key: String(key), widget: String(widget || "unknown").slice(0, 24) })) : Promise.resolve(null)),
    /** "Not this": never offered for this box again. */
    reject: (packet, box) => (box ? send("/v1/fill-map/reject", { ...where(packet), box }) : Promise.resolve(null)),
    /** A write from a map that didn't hold (2 turn the recipe off). */
    failed: (packet, fingerprint) => (/^[0-9a-f]{32}$/.test(String(fingerprint || "")) ? send("/v1/fill-map/failed", { ...where(packet), fingerprint }) : Promise.resolve(null)),
  };
}
