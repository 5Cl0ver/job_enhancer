// A Social Security number is never learned, kept, filled, shown, sent to
// the app, put in a report or handed to the AI (spec 092). A site labelled
// a box "Identification Number"; the number typed there was learned as an
// ordinary answer, because every rule before this one looked only at the
// box's WORDS (secrets.js). This one looks at the ANSWER too. A safety
// guard: always on, no switch.
//
// The same rule, pattern for pattern, as the app's
// (backend/app/services/ssn_guard.py); both are held to the same cases
// (backend/tests/data/ssn_cases.json, read by test/ssn-092.spec.js).
//
// A value is one when:
//  1. it holds three digits, two, four with a separator between the groups
//     (a dash, a dot, spaces, a typographic dash...), not part of a longer
//     number ("+31 612 34 5678" and "1-123-45-6789" are left alone);
//  2. it holds a masked one ("XXX-XX-1234");
//  3. it holds nine digits in a row beside the words for one ("my SSN is");
//  4. it is exactly nine digits (marks between them allowed, never the 5-4
//     of a ZIP+4) AND the box's words look like an ID box;
//  5. the WHOLE answer is three digits, two, four with any marks between
//     ("123/45/6789", "123_45_6789"). Only a whole answer: inside longer
//     text a slash or an underscore is a link's or a part number's.
// Never: a phone (3-3-4), a ZIP+4, a date, pay, a year, an employee number.
// Digits of other scripts and full-width marks read as plain ones. A scrub
// replaces the number alone: every other character stays as it was.
// PURE (no DOM): unit-tested in test/ssn-092.spec.js.

export const REMOVED = "[removed]";

const WS = String.raw`[ \t\r\n\u00a0]`;
const SP = String.raw`[ \t\u00a0]`;
const HARD = String.raw`[-.\u00b7\u00ad\u2010-\u2015\u2212]`;
const HSEP = `${WS}*${HARD}${WS}*`;
const SSEP = `${WS}+`;
const ANY = `(?:${HSEP}|${SSEP})`;
export const SSN_SHAPE =
  String.raw`(?<![0-9])(?<![0-9][-.])(?<![+])` +
  `(?:[0-9]{3}${HSEP}[0-9]{2}${ANY}[0-9]{4}` +
  `|[0-9]{3}${SSEP}[0-9]{2}${HSEP}[0-9]{4}` +
  `|(?<![0-9]${SP})(?<![+]${SP})` +
  `[0-9]{3}${SSEP}[0-9]{2}${SSEP}[0-9]{4}(?!${SP}[0-9]))` +
  String.raw`(?![0-9])(?![-.][0-9])`;
const M = String.raw`[xX*#\u2022\u25cf]`;
const SSN_MASKED =
  String.raw`(?<![\w*#])(?:` +
  `${M}{3}${HSEP}${M}{2}${HSEP}(?:[0-9]{4}|${M}{4})` +
  `|${M}{3}${SSEP}${M}{2}${SSEP}[0-9]{4}` +
  String.raw`|(?:[xX]{5}|\*{5}|#{5})[0-9]{4})(?![0-9\w*#])`;
// Any marks between the groups of a WHOLE answer.
const LSEP = String.raw`[\s\-./_:,;~|*\u00b7\u00ad\u2010-\u2015\u2212]`;
const SSN_NINE = `^[^0-9A-Za-z]{0,3}(?:[0-9]${LSEP}{0,3}){8}[0-9][^0-9A-Za-z]{0,3}$`;
const SSN_ZIP4 = String.raw`^[^0-9A-Za-z]{0,3}[0-9]{5}[-.][0-9]{4}[^0-9A-Za-z]{0,3}$`;
export const SSN_LOOSE = `^[^0-9A-Za-z]{0,3}[0-9]{3}${LSEP}{1,3}[0-9]{2}${LSEP}{1,3}[0-9]{4}[^0-9A-Za-z]{0,3}$`;
const SSN_NAMED =
  String.raw`(?:(?<![a-z])s\.?s\.?n\b|\bss\s?#|\bsocial\s+security|\bsocial\s+(?:number|no\b|#)` +
  String.raw`|\bseguro\s+social|\bitin\b|\btax\s?payer\s+(?:id|identification|number)` +
  String.raw`|\btax\s+id\b)`;

const shape = () => new RegExp(SSN_SHAPE, "g");
const masked = () => new RegExp(SSN_MASKED, "g");
const NINE = new RegExp(SSN_NINE);
const ZIP4 = new RegExp(SSN_ZIP4);
const LOOSE = new RegExp(SSN_LOOSE);
const nineAfter = () => new RegExp(`(${SSN_NAMED}[^0-9\\n]{0,40})[0-9]{9}(?![0-9])`, "gi");
const nineBefore = () => new RegExp(`(?<![0-9])[0-9]{9}(?=[^0-9\\n]{0,20}${SSN_NAMED})`, "gi");

// ── The words ───────────────────────────────────────────────────────────
const BENIGN =
  "employee|employer|employment|requisition|req|job|posting|position|" +
  "vacancy|student|school|member(?:ship)?|order|reference|ref|" +
  "application|badge|staff|personnel|vendor|supplier|customer|" +
  "client|account|user|login|case|ticket|confirmation|tracking|" +
  "licen[cs]e|certificate|certification|registration|npi|dea|linked\\s?in|" +
  "git\\s?hub|skype|caller|device|transaction|invoice|project|product|" +
  "record|document|form|event|session|team|company|business|store|" +
  "location|office|site|payroll|clock|operator|agent|email|e-mail|" +
  "apple|google|microsoft|facebook|discord|slack|zoom|orcid|referral|" +
  "recruiter|agency|booking|reservation|interview|meeting";
const ID_WORD = String.raw`(?:identification|identificaci[oó]n|identity|identifier|i\.d\.|id)`;
const NUMBER_WORD = String.raw`(?:numbers?\b|num\b|nbr\b|no\b|nr\b|#)`;
const APOS = "(?:['’]s)?";
const benignId = () => new RegExp(String.raw`\b(?:${BENIGN})s?${APOS}[\s-]+${ID_WORD}(?![a-z])`, "gi");
const benignPerson = () =>
  new RegExp(String.raw`\b(?:candidate|applicant)s?${APOS}[\s-]+${ID_WORD}(?![a-z])(?!\s*${NUMBER_WORD})`, "gi");
const THEIRS =
  /\b(?:employee|employer|worked|work(?:ing)?\s+(?:here|for|with)|previous(?:ly)?|former(?:ly)?|rehire|alumni|student|applied|badge|requisition|referr\w+)\b/i;
const ID_NUMBER = new RegExp(
  String.raw`\b${ID_WORD}\s*${NUMBER_WORD}|\bn[uú]mero\s+de\s+identificaci[oó]n|` + String.raw`\bpassport\s*${NUMBER_WORD}|\bpersonal\s+${NUMBER_WORD}`,
  "i",
);
const ID_LABEL = new RegExp(
  String.raw`\bgovernment(?:[\s-]+issued)?(?:[\s-]+photo)?[\s-]+(?:${ID_WORD}(?![a-z])|${NUMBER_WORD})|` +
    // "National identity" by itself is about the person ("Citizenship /
    // national identity"): it needs a number word.
    String.raw`\bnational[\s-]+(?:identity\s*${NUMBER_WORD}|(?!identity)${ID_WORD}(?![a-z]))|` +
    String.raw`\b(?:federal|fed|govt|gov|state|legal|citizen|personal)\.?[\s-]+${ID_WORD}(?![a-z])|` +
    String.raw`\btax\s?payer\b|\b(?:tin|sin)\s*${NUMBER_WORD}|` +
    String.raw`\bc[eé]dula\b|\bcpf\b|\bnif\b|\baadhaa?r\b`,
  "i",
);
const CAPS = /\b(?:TIN|SIN|ITIN|NINO)\b/;
const WHOLE = new RegExp(String.raw`^\W*(?:(?:please\s+)?(?:enter|provide|type)\s+)?(?:your\s+)?(?:tin|sin|social|${ID_WORD})\W*$`, "i");
const ASKING = /^\W*(do|does|did|have|has|are|is|can|could|will|would|how many|how much|how long|describe|what|which|experience)\b/i;
const LABEL_WORDS = 7;
const SOCIAL = String.raw`social(?:\s+security)?(?:\s+(?:number|no\b|#))?(?!\s+[a-z])`;
const STRONG_ID = new RegExp(
  String.raw`(?<![a-z])s\.?s\.?n(?![a-z])|\bss\s?(?:#|number\b|no\b|num\b)|` +
    String.raw`\bsoc(?:ial)?\.?\s+sec(?:urity)?\b|\bsocial\s+insurance\b|` +
    String.raw`\bsocial\s+(?:number|no\b|#)|\bseguro\s+social\b|` +
    String.raw`\blast\s+(?:4|four)(?:\s+digits)?(?:\s+of)?(?:\s+(?:your|the|my))?\s+(?:${SOCIAL}|ssn\b|ss\s?#)|` +
    String.raw`\b(?:social\s+security|ssn|ss\s?#)[^.?!]{0,40}\blast\s+(?:4|four)\b|` +
    String.raw`\bitin\b|\btax\s?payer\s+(?:id|identification|number|no\b)|` +
    String.raw`\btax[\s-]+(?:id\b|identification|number\b|no\b|#|file\s+number)|` +
    String.raw`\bnational[\s-]+(?:id|identification|identity|insurance)\s+(?:number|no\b|#|card)|\bnino\b|\bni\s+number\b`,
  "i",
);
const YES_NO = /^\W*(do|does|did|have|has|are|is|can|could|will|would|should|may)\b/i;
const ZW = /[\u200b-\u200d\u2060\ufeff]/;
const ASCII = /^[\x00-\x7f]*$/;
const MAYBE = /[\p{Nd}xX*#\u2022\u25cf\uff38\uff58\uff0a\uff03]/u;
// Where each script's digits start (zero to nine follow in order).
const DIGIT_ZEROS = [0x660, 0x6f0, 0x7c0, 0x966, 0x9e6, 0xa66, 0xae6, 0xb66, 0xbe6, 0xc66, 0xce6, 0xd66, 0xe50, 0xed0, 0xf20, 0x1040, 0x17e0, 0x1810];

const plain = (v) => (v == null ? "" : String(v));

/** One character as the rule reads it: a digit of any script as 0-9, a full-width or typographic mark as its plain one. */
function foldChar(ch) {
  const cp = ch.codePointAt(0);
  if (cp < 0x80) return ch;
  for (const zero of DIGIT_ZEROS) if (cp >= zero && cp <= zero + 9) return String(cp - zero);
  const n = ch.normalize("NFKC");
  return n.length === 1 && n !== ch && n.charCodeAt(0) < 0x80 ? n : ch;
}

/**
 * The text as the rule reads it, and where each of its characters stands in
 * `text`: zero-width characters out, digits and marks folded one for one.
 * @returns {{text: string, at: number[]|null}}  `at` is null when nothing moved
 */
function fold(t) {
  if (ASCII.test(t)) return { text: t, at: null };
  let out = "";
  const at = [];
  let i = 0;
  for (const ch of t) {
    if (!ZW.test(ch)) {
      const f = foldChar(ch);
      // One unit for one (a pair that folds to one digit keeps its place).
      for (let k = 0; k < f.length; k++) at.push(i);
      out += f;
    }
    i += ch.length;
  }
  at.push(t.length);
  return { text: out, at };
}
const norm = (t) => fold(t).text;

/** Where the numbers are in folded text: [start, end) pairs, merged, in order. */
function spans(folded) {
  const found = [];
  for (const m of folded.matchAll(shape())) found.push([m.index, m.index + m[0].length]);
  for (const m of folded.matchAll(masked())) found.push([m.index, m.index + m[0].length]);
  for (const m of folded.matchAll(nineAfter())) found.push([m.index + m[1].length, m.index + m[0].length]);
  for (const m of folded.matchAll(nineBefore())) found.push([m.index, m.index + m[0].length]);
  found.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = [];
  for (const [s, e] of found) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}
const label = (v) =>
  plain(v)
    .trim()
    .replace(/^@+/, "")
    .replace(/([a-z])(?=[A-Z])/g, "$1 ")
    .replace(/_/g, " ");
const withoutBenign = (t) => t.replace(benignPerson(), " ").replace(benignId(), " ");
const short = (t) => !ASKING.test(t) && t.split(/\s+/).filter(Boolean).length <= LABEL_WORDS;

/** Does this text hold ###-##-#### (any separator), a masked one, or nine digits beside the words for one? */
export function hasSsnShape(text) {
  let t = plain(text);
  if (!t || !MAYBE.test(t)) return false;
  t = norm(t);
  return shape().test(t) || masked().test(t) || nineAfter().test(t) || nineBefore().test(t);
}

/** An SSN or a tax number named outright ("Last 4 of your social"). */
export const strongIdWords = (text) => STRONG_ID.test(label(text));

/**
 * Words that ask for an ID number itself ("Identification Number", "ID No.",
 * "Government ID", "Taxpayer"): the box is private whatever is typed. Never
 * "Employee ID number", never a yes/no question about having an ID, never a
 * sentence about a number the employer gave.
 */
export function idNumberWords(text) {
  const t = label(text);
  if (!t || YES_NO.test(t)) return false;
  const isShort = short(t);
  if (!isShort && THEIRS.test(t)) return false;
  const rest = withoutBenign(t);
  if (ID_NUMBER.test(rest)) return true;
  return isShort && (ID_LABEL.test(rest) || CAPS.test(rest));
}

/** Do a box's words look like an ID box, for the nine-digit rule? */
export function idBoxWords(...words) {
  for (const w of words.flat()) {
    const t = label(w);
    if (!t) continue;
    if (strongIdWords(t) || idNumberWords(t)) return true;
    if (WHOLE.test(withoutBenign(t))) return true;
  }
  return false;
}

function* strings(value, depth = 0) {
  if (value == null || typeof value === "boolean") return;
  if (typeof value === "string") yield value;
  else if (typeof value === "number" || typeof value === "bigint") yield String(value);
  else if (Array.isArray(value)) {
    if (depth < 6) for (const v of value) yield* strings(v, depth + 1);
  } else if (typeof value === "object") {
    if (depth < 6)
      for (const [k, v] of Object.entries(value)) {
        yield k;
        yield* strings(v, depth + 1);
      }
  } else yield String(value);
}

/**
 * Is this answer a Social Security number?
 * @param {*} value  the answer (text, a number, a list)
 * @param {...*} words  what the box said (its label, its question, its key), for the nine-digit rule
 */
export function isSsnValue(value, ...words) {
  if (value == null || value === "" || typeof value === "boolean") return false;
  const texts = [...strings(value)];
  if (texts.some(hasSsnShape)) return true;
  const whole = texts.map((t) => norm(t).trim());
  // What a scrub leaves behind is never an answer either.
  if (whole.some((t) => t === REMOVED || LOOSE.test(t))) return true;
  if (whole.some((t) => NINE.test(t) && !ZIP4.test(t))) return idBoxWords(...words);
  return false;
}

/** `text` with every SSN-shaped run replaced by `mark`; the same text when there is none. */
export function scrubSsn(text, mark = REMOVED) {
  const t = plain(text);
  if (!t || !MAYBE.test(t)) return t;
  const { text: folded, at } = fold(t);
  const found = spans(folded);
  if (!found.length) return t;
  let out = "";
  let last = 0;
  for (const [s, e] of found) {
    // Back to places in `t` (the end: just past the last character taken).
    const from = at ? at[s] : s;
    const to = at ? at[e - 1] + String.fromCodePoint(t.codePointAt(at[e - 1])).length : e;
    out += t.slice(last, from) + mark;
    last = to;
  }
  return out + t.slice(last);
}

/** A JSON value with every string scrubbed (lists and objects walked). The same object when nothing changed. */
export function scrubDeep(value, mark = REMOVED, depth = 0) {
  if (typeof value === "string") return scrubSsn(value, mark);
  if (depth >= 12 || value == null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    let changed = false;
    const out = value.map((v) => {
      const c = scrubDeep(v, mark, depth + 1);
      if (c !== v) changed = true;
      return c;
    });
    return changed ? out : value;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value; // a Blob, a Date: left as it is
  let changed = false;
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    const key = scrubSsn(k, mark);
    const c = scrubDeep(v, mark, depth + 1);
    if (key !== k || c !== v) changed = true;
    out[key] = c;
  }
  return changed ? out : value;
}

/** Does anything in this JSON value hold one? */
export const holdsSsn = (value) => [...strings(value)].some(hasSsnShape);
