// Saving kept answers in pieces (spec 060). PURE (no chrome.*): unit-tested
// in test/review-fixes-060.spec.js and test/answer-queue-071.spec.js.
//
// The app takes at most 200 answers in one save and refuses the whole batch
// over that. A long application's answers go in pieces of 100, in order; a
// piece that fails is the only one handed back, so the rest are kept.
//
// 071 C-2: a piece the app REFUSES (a bad answer in it: a 4xx other than
// signed out / forbidden / timeout / too many) is split in halves until the
// bad answer is alone; that one is `refused` (never retried, so it can't
// hold the rest back forever), every other answer goes through.

/** How many answers one save carries. */
export const SAVE_CHUNK = 100;

/**
 * @param {object[]} answers
 * @param {(chunk: object[]) => Promise<boolean|"refused">} sendOne  true when the
 *   app took the piece; "refused": the app said no to what's in it (never
 *   worth retrying as it is); false: not now (signed out, offline, asleep)
 * @returns {Promise<{saved: number, failed: object[], refused: object[]}>}
 */
export async function saveInChunks(answers, sendOne, size = SAVE_CHUNK) {
  let saved = 0;
  const failed = [];
  const refused = [];
  async function one(chunk) {
    const ok = await sendOne(chunk).catch(() => false);
    if (ok === true) saved += chunk.length;
    else if (ok === "refused") {
      if (chunk.length === 1) refused.push(chunk[0]);
      else {
        const half = Math.ceil(chunk.length / 2);
        await one(chunk.slice(0, half));
        await one(chunk.slice(half));
      }
    } else failed.push(...chunk);
  }
  for (let i = 0; i < (answers || []).length; i += size) await one(answers.slice(i, i + size));
  return { saved, failed, refused };
}

/** Is a save's reply status the app refusing what was sent (never worth retrying as it is)? */
export const refusedStatus = (status) => status >= 400 && status < 500 && ![401, 403, 408, 429].includes(status);
