// Meaning votes waiting to reach the app (072 D4). PURE (storage and the
// send are handed in): unit-tested in test/votes-072.spec.js.
//
// Votes are hashes and ids only (autofill/votes.js). They wait in
// chrome.storage.local and are sent only while signed in, at most 50 at a
// time. One already sent is never sent again (its key is kept for a while).
// Nothing is kept or sent while the user turned sharing off in Settings.

import { ALLOWED_MEANINGS } from "../autofill/rulesSchema.js";

export const VOTES_KEY = "je_meaning_votes";
/** Settings: "Share which profile field a question asks for" — off when true. */
export const SHARE_OFF_KEY = "je_share_meanings_off";
export const CHUNK = 50;
export const MAX_WAITING = 500;
export const MAX_SENT = 2000;

const keyOf = (v) => `${v.system}:${v.label_sha}:${v.options_sha}:${v.meaning}:${v.polarity}`;
const FIELDS = ["system", "label_sha", "options_sha", "kind", "meaning", "polarity"];
/** Only the vote's own fields, nothing else a caller may have added. */
const clean = (v) => Object.fromEntries(FIELDS.map((k) => [k, v[k]]));
const SHA = /^[0-9a-f]{64}$/;
/** Hashes and ids only, in the shape the app takes (anything else is never kept). */
const wellFormed = (v) =>
  !!v &&
  /^[a-z][a-z0-9_]{0,31}$/.test(String(v.system)) &&
  SHA.test(String(v.label_sha)) &&
  (v.options_sha === "" || SHA.test(String(v.options_sha))) &&
  /^[a-z_]{1,20}$/.test(String(v.kind)) &&
  ALLOWED_MEANINGS.has(v.meaning) &&
  (v.polarity === 1 || v.polarity === -1);

/**
 * @param {{storage: {get: Function, set: Function}, post: (votes: object[]) => Promise<{status: number}>}} deps
 */
export function createVoteQueue({ storage, post }) {
  const read = async () => {
    const held = (await storage.get([VOTES_KEY, SHARE_OFF_KEY])) || {};
    const q = held[VOTES_KEY] || {};
    return { off: held[SHARE_OFF_KEY] === true, waiting: q.waiting || [], sent: q.sent || [] };
  };
  const write = (waiting, sent) => storage.set({ [VOTES_KEY]: { waiting: waiting.slice(-MAX_WAITING), sent: sent.slice(-MAX_SENT) } });

  /** Keep new votes (sharing on only). Returns how many wait. */
  async function add(votes) {
    const { off, waiting, sent } = await read();
    if (off) return 0;
    const known = new Set([...waiting.map(keyOf), ...sent]);
    const fresh = (votes || []).filter(wellFormed).map(clean).filter((v) => !known.has(keyOf(v)) && known.add(keyOf(v)));
    await write([...waiting, ...fresh], sent);
    return waiting.length + fresh.length;
  }

  /** Send what waits (signed in only). Returns {sent, left}. */
  async function flush(signedIn) {
    let { off, waiting, sent } = await read();
    if (off) {
      if (waiting.length) await write([], sent);
      return { sent: 0, left: 0 };
    }
    if (!signedIn || !waiting.length) return { sent: 0, left: waiting.length };
    let n = 0;
    while (waiting.length) {
      const chunk = waiting.slice(0, CHUNK);
      let status = 0;
      try {
        ({ status } = await post(chunk));
      } catch {
        status = 0;
      }
      // Taken; or refused as bad (never sent again). Anything else waits.
      if ((status >= 200 && status < 300) || status === 422) {
        if (status < 300) n += chunk.length;
        sent = [...sent, ...chunk.map(keyOf)];
        waiting = waiting.slice(chunk.length);
        await write(waiting, sent);
      } else break;
    }
    return { sent: n, left: waiting.length };
  }

  return { add, flush, read };
}
