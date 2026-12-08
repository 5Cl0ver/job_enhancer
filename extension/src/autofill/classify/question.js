// A question's own words, before anything reads its meaning (spec 057).
// PURE (no DOM): unit-tested in test/meanings-057.spec.js.
//
// Sites number their questions ("4) Are you…", "Q3.", "12 -") and add help
// after them ("NOTE: Select “No” if…", "Please note: …"). Neither is part of
// what is asked: "4) Are you 18 or older?" is "Are you 18 or older?" on every
// site, and the help often names the opposite answer ("should answer Yes"),
// which must never be read as the question.

// "1)", "(2)", "3.", "4:", "Q5", "Q5.", "Question 6:", "7 -" at the very start.
// (Never "3.5 GPA?" or "18 or older?": a number that is part of the question.)
const NUMBERING = /^\s*(?:(?:question|q)\s*\d{1,3}(?:\s*[).:-]|\s)|\(?\d{1,3}\s*(?:\)|[.:](?=\s))|\d{1,3}\s+[-–—]\s)\s*/i;
// A help block that starts with "Note:", "NOTE -", "Please note:", "Important:".
const NOTE = /\s*(?:\*+\s*)?\b(?:please\s+note|note|important|disclaimer)\s*[:–—-]\s*/i;

/**
 * The question as asked: no number in front, no "Note:" block after it.
 * A note BEFORE the question ("Note: answer for the U.S. Are you…?") keeps
 * the question that follows it. Spacing tidied; nothing else changed.
 * @param {string} text
 */
export function cleanQuestion(text) {
  let q = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!q) return "";
  q = q.replace(NUMBERING, "");
  const m = NOTE.exec(q);
  if (m) {
    const before = q.slice(0, m.index).trim();
    const after = q.slice(m.index + m[0].length).trim();
    // The question before the note; with none there, the question after it.
    if (/\w{3}/.test(before)) q = before;
    else {
      const end = after.indexOf("?");
      q = end < 0 ? after : after.slice(0, end + 1).split(/(?<=[.!])\s+(?=[A-Z])/).pop();
    }
  }
  return q.replace(/\s*\*+\s*$/, "").trim();
}

// ---- A plain ask (spec 057 J3 review) -----------------------------------------
// An answer is reused on another site only for a question asked the plain
// way, about the user, in one sentence: "Are you able/willing to …?", "Can
// you …?", "Will you be able to …?", "Are you comfortable lifting …?".
// Anything else — a need, a limit, a condition, "anything we should know",
// consent, the past, someone else, health — is the user's each time.
const PLAIN_SHAPE =
  /^(?:(?:are|will|would) you (?:currently |physically )?(?:be )?(?:able|willing|prepared|open|ready) to \w|(?:can|could) you \w|are you comfortable (?:with )?\w+ing\b)/i;
const NOT_PLAIN =
  /\bneed\w*|\brequir\w*|\brestrict\w*|\blimit\w*|\bconditions?\b|\bproblems?\b|\bdeal ?breakers?\b|\bconcerns?\b|\bcannot\b|n['’]t\b|\bnot\b|\bnever\b|\bunable\b|\bunwilling\b|\breveal\w*|\banything\b|\bknow about\b|\bconsent\w*|\bauthori[sz]\w*|\bagree\w*|\bever\b|\bfail\w*|\bsuspen\w*|\brevok\w*|\bpositive\b|\bhow (often|many|much|long|far)\b|\blist\b|\bexplain\b|\bdescribe\b|\bif (yes|so|no)\b|\breasons?\b|\bwould not\b|\bsubstances?\b|\bcredit\b|\bspouse\b|\bpartner\b|\bhusband\b|\bwife\b|\bfamily\b|\brelatives?\b|\bchild(ren)?\b|\bdependents?\b|\bsomeone\b|\banyone\b|\bother (person|people)\b|\bmedical\w*|\bdisab\w*|\binjur\w*|\bhealth\w*|\baccommodat\w*|\bpregnan\w*|\bwithout\b|\b(past|previous\w*|recent\w*|last)\b|\bhad\b|\bpass(ed|es)?\b|\bunder\b/i;

/**
 * Is this question asked the plain way about the user, in one sentence (no
 * lead-in, no "If yes, …" after it)? Only such a question's answer is
 * reused on another site by its meaning.
 */
export function plainAsk(text) {
  const q = cleanQuestion(text);
  if (!q || q.length > 200) return false;
  // One sentence, ending in its question mark.
  if (!/\?$/.test(q) || /[.!?;:]\s+\S/.test(q.slice(0, -1)) || (q.match(/\?/g) || []).length > 1) return false;
  return PLAIN_SHAPE.test(q) && !NOT_PLAIN.test(q);
}

// "Can you perform the essential functions of this job with or without
// reasonable accommodation?" — the one essential-functions wording kept;
// "with an accommodation", "need an accommodation" never.
const ESSENTIAL =
  /^(?:can you|are you able to|will you be able to) perform the essential functions (?:of|for) (?:this|the) (?:job|role|position)(?: you are applying for)?,? with or without (?:a )?(?:reasonable )?accommodations?\?$/i;
/** Is this the plain essential-functions question? */
export const plainEssential = (text) => ESSENTIAL.test(cleanQuestion(text));

// "Do you have a valid driver's license?" — exactly, nothing about where
// from, which state, which class.
const LICENSE = /^(?:do you (?:currently )?(?:have|hold|possess)|are you able to (?:get|obtain)) an? (?:valid|current) (?:u\.?s\.? )?driver['’]?s'? licen[cs]e\?$/i;
/** Is this the plain driver's-licence question? */
export const plainLicense = (text) => LICENSE.test(cleanQuestion(text));

/**
 * A lone tick box drawn with its "Yes" in front of the question (iCIMS:
 * "Yes  Are you legally authorized to work…?"): the question, and that a
 * tick says Yes to it. Null when the box doesn't read that way.
 * @returns {{question: string} | null}
 */
export function yesTick(text) {
  const m = /^\s*yes\b[\s,:.-]+(?=\S)/i.exec(String(text ?? ""));
  if (!m) return null;
  const rest = String(text).slice(m[0].length).trim();
  return /\?\s*$|\?\s/.test(rest) ? { question: rest } : null;
}
