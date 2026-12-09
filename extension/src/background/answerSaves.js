// Saving kept answers in pieces (spec 060). PURE (no chrome.*): unit-tested
// in test/review-fixes-060.spec.js.
//
// The app takes at most 200 answers in one save and refuses the whole batch
// over that. A long application's answers go in pieces of 100, in order; a
// piece that fails is the only one handed back, so the rest are kept.

/** How many answers one save carries. */
export const SAVE_CHUNK = 100;

/**
 * @param {object[]} answers
 * @param {(chunk: object[]) => Promise<boolean>} sendOne  true when the app took the piece
 * @returns {Promise<{saved: number, failed: object[]}>}
 */
export async function saveInChunks(answers, sendOne, size = SAVE_CHUNK) {
  let saved = 0;
  const failed = [];
  for (let i = 0; i < (answers || []).length; i += size) {
    const chunk = answers.slice(i, i + size);
    const ok = await sendOne(chunk).catch(() => false);
    if (ok) saved += chunk.length;
    else failed.push(...chunk);
  }
  return { saved, failed };
}
