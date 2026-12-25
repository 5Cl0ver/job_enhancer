// A Social Security number is never learned, kept, filled, shown, sent to
// the app, put in a report or handed to the AI (spec 092, hardened by spec
// 093). A site labelled a box "Identification Number"; the number typed
// there was learned as an ordinary answer, because every rule before this
// one looked only at the box's WORDS (secrets.js). This one looks at the
// ANSWER too. A safety guard: always on, no switch.
//
// The same rule, pattern for pattern, as the app's
// (backend/app/services/ssn_guard.py); both are held to the same cases
// (backend/tests/data/ssn_cases.json, read by test/ssn-092.spec.js and
// test/ssn-093.spec.js).
//
// BY NUMBER (whatever the box is called). A value is one when:
//  1. it holds three digits, two, four with a separator between the groups
//     (any dash, a dot, a bullet, spaces; brackets around a group allowed),
//     not part of a longer number ("+31 612 34 5678" and "1-123-45-6789"
//     are left alone inside text);
//  2. it holds a masked one ("XXX-XX-1234", "123-45-XXXX", "XXXXX1234");
//  3. it holds the words for one ("SSN", "social", "tax id") with nine
//     digits near them, whatever marks sit between the digits, or with a
//     masked number or "last 4: 1234" near them;
//  4. the WHOLE answer is exactly nine digits (marks between them allowed,
//     never the 5-4 of a ZIP+4) UNLESS the box clearly asks for something
//     else: a phone, a ZIP, pay, an employee or order style number. A blank
//     or unknown label means refused (093: it used to be the other way
//     round, and a box called "Number" got through);
//  5. the WHOLE answer is three digits, two, four with any marks between
//     ("123/45/6789"), a mask and four digits, or digits written as words.
// BY NAME: idBoxWords / strongIdWords / idNumberWords say when a box's words
// name a Social Security number or an ID number (English, Spanish, French,
// Portuguese, German; abbreviations and typos). Under such words nothing
// with four or more digits is ever an answer.
// Before anything is matched the text is FOLDED: characters that cannot be
// seen go, every dash reads as "-", every digit script as 0-9. A scrub
// replaces the number alone: every other character stays as it was.
// Never: a phone (3-3-4), a ZIP+4, a date, pay, a year, an employee number.
// PURE (no DOM): unit-tested in test/ssn-092.spec.js and test/ssn-093.spec.js.

export const REMOVED = "[removed]";

// ── The fold (the same tables in ssn_guard.py) ──────────────────────────
const INVISIBLE = [
  [0x00, 0x08], [0x0e, 0x1b], [0x7f, 0x84], [0x86, 0x9f], [0xad, 0xad], [0x0300, 0x036f], [0x0483, 0x0489], [0x061c, 0x061c], [0x115f, 0x1160], [0x17b4, 0x17b5], [0x180b, 0x180f],
  [0x200b, 0x200f], [0x202a, 0x202e], [0x2060, 0x206f], [0x20d0, 0x20ff], [0x3164, 0x3164], [0xfe00, 0xfe0f], [0xfe20, 0xfe2f], [0xfeff, 0xfeff], [0xffa0, 0xffa0], [0xfff9, 0xfffb],
  [0x1bca0, 0x1bca3], [0x1d173, 0x1d17a], [0xe0000, 0xe0fff],
]; // prettier-ignore
const BULLET = String.fromCharCode(0x2022);
const SOFT_HYPHEN = String.fromCharCode(0xad);
const FOLD_TO = [
  // every kind of dash, and the marks drawn like one
  ["-", [0x2010, 0x2011, 0x2012, 0x2013, 0x2014, 0x2015, 0x2212, 0x2e3a, 0x2e3b, 0x2e17, 0x2e1a, 0x2e40, 0x3030, 0x30a0, 0x30fc, 0xfe31, 0xfe32, 0xfe58, 0xfe63, 0xff0d, 0x058a, 0x05be, 0x1400, 0x1806, 0x2043, 0x2500, 0x2501, 0x02d7, 0x2796, 0x207b, 0x208b, 0x00af]],
  [".", [0x2024, 0xff0e, 0xfe52, 0x3002, 0xff61]],
  // dots and bullets: a separator, and what sites draw over a hidden digit
  [BULLET, [0x00b7, 0x2219, 0x22c5, 0x30fb, 0xff65, 0x25cf, 0x25cb, 0x25e6, 0x25a1, 0x25a0, 0x25aa, 0x25ab, 0x2591, 0x2592, 0x2593, 0x2588, 0x2027, 0x2b24, 0x26ab, 0x25c9, 0x25c6, 0x25c7, 0x2981, 0x2023, 0x0387, 0x2e31, 0x2b1b, 0x2b1c]],
  ["*", [0x2217, 0x2731, 0x204e, 0xff0a, 0x2732, 0x2733, 0x066d, 0x2055, 0x229b]],
  ["x", [0x0445, 0x03c7, 0x00d7, 0x2715, 0x2716, 0x2573, 0xff58]],
  ["X", [0x0425, 0x03a7, 0xff38]],
  ["#", [0xff03, 0xfe5f]],
  [" ", [0x00a0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x202f, 0x205f, 0x3000, 0x2800, 0x0b, 0x0c, 0x1c, 0x1d, 0x1e, 0x1f, 0x85]],
  ["~", [0x2053, 0x223c, 0x301c]],
  ["|", [0x2016, 0x2223]],
  [",", [0x3001, 0x060c]],
  ["\n", [0x2028, 0x2029]],
  ["/", [0x2044, 0x2215, 0xff0f]],
  ["_", [0xff3f]],
  ["(", [0xff08, 0x2768, 0x276a, 0xfe59]],
  [")", [0xff09, 0x2769, 0x276b, 0xfe5a]],
]; // prettier-ignore
/** Where each script's digits start (zero to nine follow in order): the same list as ssn_guard.py's. */
export const DIGIT_ZEROS = [
  0x0660, 0x06f0, 0x07c0, 0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6, 0x0c66, 0x0ce6, 0x0d66, 0x0de6, 0x0e50, 0x0ed0, 0x0f20, 0x1040, 0x1090, 0x17e0, 0x1810, 0x1946, 0x19d0, 0x1a80,
  0x1a90, 0x1b50, 0x1bb0, 0x1c40, 0x1c50, 0xa620, 0xa8d0, 0xa900, 0xa9d0, 0xa9f0, 0xaa50, 0xabf0, 0xff10, 0x104a0, 0x10d30, 0x11066, 0x110f0, 0x11136, 0x111d0, 0x112f0, 0x11450, 0x114d0,
  0x11650, 0x116c0, 0x11730, 0x118e0, 0x11950, 0x11c50, 0x11d50, 0x11da0, 0x16a60, 0x16ac0, 0x16b50, 0x1d7ce, 0x1d7d8, 0x1d7e2, 0x1d7ec, 0x1d7f6, 0x1e140, 0x1e2f0, 0x1e950, 0x1fbf0,
]; // prettier-ignore
// Digits drawn inside a mark (one to nine in order; the zero by itself).
const DIGIT_ONES = [0x2474, 0x2488, 0x2776, 0x2780, 0x278a, 0x24f5];
const DIGIT_OTHER = [
  [0x24ff, "0"],
  [0x24ea, "0"],
  [0x3007, "0"],
];

const FOLD = new Map();
for (const zero of DIGIT_ZEROS) for (let d = 0; d < 10; d++) FOLD.set(zero + d, String(d));
for (const one of DIGIT_ONES) for (let d = 0; d < 9; d++) FOLD.set(one + d, String(d + 1));
for (const [cp, to] of DIGIT_OTHER) FOLD.set(cp, to);
for (const [to, cps] of FOLD_TO) for (const cp of cps) FOLD.set(cp, to);
const NFKC = new Map();

const invisible = (cp) => {
  for (const [lo, hi] of INVISIBLE) if (cp >= lo && cp <= hi) return true;
  return false;
};

/** One character as the rule reads it (null: it cannot be seen, so it goes). */
function foldChar(ch, soft) {
  const cp = ch.codePointAt(0);
  if (cp === 0xad && soft != null) return soft;
  if (cp >= 0x20 && cp < 0x7f) return ch;
  if (invisible(cp)) return null;
  const hit = FOLD.get(cp);
  if (hit !== undefined) return hit;
  let n = NFKC.get(cp);
  if (n === undefined) {
    const k = ch.normalize("NFKC");
    n = k.length === 1 && k !== ch && k.charCodeAt(0) < 0x80 ? k : ch;
    if (NFKC.size < 5000) NFKC.set(cp, n);
  }
  return n;
}

const PLAIN_TEXT = /^[\t\n\r\x20-\x7e]*$/;
const ASCII = /^[\x00-\x7f]*$/;

// ── The shape (the same strings in ssn_guard.py) ────────────────────────
// After the fold: white space is " \t\r\n", a dash is "-", a bullet "•".
const WS = String.raw`[ \t\r\n]`;
const SP = String.raw`[ \t]`;
const HARD = String.raw`[-.\u2022]`;
const HSEP = `${WS}*${HARD}${WS}*`;
const SSEP = `${WS}+`;
const ANY = `(?:${HSEP}|${SSEP})`;
const G3 = String.raw`[(\[]?[0-9]{3}[)\]]?`;
const G2 = String.raw`[(\[]?[0-9]{2}[)\]]?`;
const G4 = String.raw`[(\[]?[0-9]{4}[)\]]?`;
export const SSN_SHAPE =
  String.raw`(?<![0-9])(?<![0-9][-.])(?<![+])` +
  `(?:${G3}${HSEP}${G2}${ANY}${G4}` +
  `|${G3}${SSEP}${G2}${HSEP}${G4}` +
  String.raw`|[(\[][0-9]{3}[)\]]` +
  `${G2}${ANY}${G4}` +
  `|(?<![+]${SP})(?<![+][0-9]${SP})(?<![+][0-9]{2}${SP})(?<![+][0-9]{3}${SP})` +
  `${G3}${SSEP}${G2}${SSEP}${G4})` +
  String.raw`(?![0-9])(?![-.][0-9])`;
const SSN_SHAPE_BARE = `(?<![0-9])${G3}${HSEP}${G2}${HSEP}${G4}(?![0-9])`;
// A masked one. M: what hides a digit; P: a digit or a mask.
const M = String.raw`[xX*#\u2022_?nN]`;
const MB = String.raw`[xX*#\u2022]`;
const P = String.raw`[0-9xX*#\u2022_?nN]`;
const S1 = `(?:${SP}*[-./_\u2022]${SP}*|${SP}+)`;
const EDGE_A = String.raw`(?<![0-9A-Za-z_*#\u2022])`;
const EDGE_Z = String.raw`(?![0-9A-Za-z_*#\u2022])`;
export const SSN_MASKED = `${EDGE_A}(?:${M}{3}${S1}${P}{2}${S1}${P}{4}|${P}{3}${S1}${M}{2}${S1}${P}{4}|${P}{3}${S1}${P}{2}${S1}${M}{4}|${M}{3}${S1}${M}{2}[0-9]{4})${EDGE_Z}`;
const SSN_MASK_RUN = `${EDGE_A}(?:${MB}{3}[0-9xX*#\u2022]{2}[0-9]{4}|[0-9]{3}${MB}{2}[0-9]{4}|[0-9]{5}${MB}{4})${EDGE_Z}`;
// Three stars or any "#" before a space are how a heading or bold text is
// written ("### 2026 goals"): those need four marks and no space.
const SSN_MASK_TAIL = `${EDGE_A}(?:[xX\u2022]{3,}[-. _/]?|\\*{4,}[-. _/]?|#{4,}[-._/]?)[0-9]{4}${EDGE_Z}(?![-./][0-9])`;
const SSN_MASK_WHOLE = `^[^0-9A-Za-z]{0,3}${M}{3,}[^0-9A-Za-z]{0,3}[0-9]{4}[^0-9A-Za-z]{0,3}$`;
// Any marks between the groups of a WHOLE answer.
const LSEP = "[ \\t\\r\\n\\-./_:,;~|*+=()\\[\\]\u2022\\\\'\"&@%^!?#<>{}`$]";
const SSN_NINE = `^[^0-9A-Za-z]{0,3}(?:[0-9]${LSEP}{0,3}){8}[0-9][^0-9A-Za-z]{0,3}$`;
const SSN_ZIP4 = String.raw`^[^0-9A-Za-z]{0,3}[0-9]{5}[-. ][0-9]{4}[^0-9A-Za-z]{0,3}$`;
export const SSN_LOOSE = `^[^0-9A-Za-z]{0,3}[0-9]{3}${LSEP}{1,3}[0-9]{2}${LSEP}{1,3}[0-9]{4}[^0-9A-Za-z]{0,3}$`;
const SSN_BARE_NINE = String.raw`(?<![0-9A-Za-z/=#_.%&?:-])[0-9]{9}(?![0-9A-Za-z_]|[-./,][0-9])`;
const SSN_MONEY = String.raw`^[^0-9A-Za-z]{0,3}[0-9]{1,3}(?:,[0-9]{3})+\.[0-9]{2}[^0-9A-Za-z]{0,3}$`;
const LONG_TEXT = 40;

// ── The words for one, inside text ──────────────────────────────────────
const J = String.raw`[ \t._/-]*`;
const SSN_NAMED =
  `(?:(?<![a-z])s${J}s${J}ns?(?![a-z])` +
  `|(?<![a-z])s${J}s${J}(?:#|numbers?(?![a-z])|no(?![a-z])|num(?![a-z])|nbr(?![a-z]))` +
  `|(?<![a-z])soc(?:ial)?${J}sec(?:urity|(?![a-z]))` +
  `|(?<![a-z])s[ocial]{3,6}${J}sec(?=[a-z]*u)[a-z]{2,6}ty(?![a-z])` +
  `|(?<![a-z])s[ocial]{3,6}${J}se[curity]{4,8}(?![a-z])` +
  `|(?<![a-z])social${J}(?:numbers?(?![a-z])|no(?![a-z])|#|id(?![a-z])|insurance)` +
  `|(?<![a-z])social(?=${SP}*(?:is(?![a-z])|[:=#]|[0-9]))` +
  `|(?<![a-z])soc${J}(?:#|no(?![a-z])|num(?![a-z]))` +
  `|seguro[ _-]+social|seguridad[ _-]+social|seguran[c\u00e7]a[ _-]+social` +
  `|s[e\u00e9]curit[e\u00e9][ _-]+sociale|assurance[ _-]+sociale` +
  `|sozialversicherung|(?<![a-z])sv[ -]?nummer` +
  `|(?<![a-z])itin(?![a-z])|(?<![a-z])tin(?=(?:${SP}*(?:numbers?|no|#|is))?${SP}*[:=#]?${SP}*[0-9])` +
  `|(?<![a-z])tax${J}payer${J}(?:id|identification|numbers?)` +
  `|(?<![a-z])tax${J}(?:id(?![a-z])|identification|numbers?(?![a-z])|no(?![a-z]))` +
  `|(?<![a-z])(?:national|government|gov|govt)${J}(?:id(?![a-z])|identification|insurance)` +
  `|(?<![a-z])identification${J}(?:numbers?|no)(?![a-z])` +
  `|(?<![a-z])id${J}(?:numbers?|no)(?![a-z])(?=${SP}*[:=#]?${SP}*[0-9]))`;
const NAMED_REACH = 80;
const NAMED_BACK = 20;
const KEEP_REACH = 32;
const named = () => new RegExp(SSN_NAMED, "gi");
const cluster = () => /(?<![0-9])[0-9](?:[^0-9A-Za-z\n]{0,3}[0-9])*/g;
const namedTail = () =>
  new RegExp(
    `${M}{2,}[^0-9A-Za-z\\n]{0,3}([0-9]{4})(?![0-9])` +
      String.raw`|(?:ending|ends)[ \t]+(?:in|with)[ \t:]*([0-9]{4})(?![0-9])` +
      String.raw`|(?:last|final)[ \t]+(?:4|four)(?:[ \t]+digits?)?(?:[ \t]+of[^0-9\n]{0,30}?)?[ \t:=#-]*(?:is[ \t]+|are[ \t]+)?([0-9]{4})(?![0-9])`,
    "gi",
  );
// Right before a number: it is that, never a Social Security number.
const KEEPS = new RegExp(
  String.raw`(?:phone|(?<![a-z])tel(?![a-z])|t[e\u00e9]l[e\u00e9]|mobile|m[o\u00f3]vil|celular|(?<![a-z])cell(?![a-z])|(?<![a-z])call(?![a-z])|fax|whats ?app|zip|postal|postcode|` +
    String.raw`employee|requisition|(?<![a-z])req(?![a-z])|order|invoice|tracking|reference|(?<![a-z])ref(?![a-z])|ticket|confirmation|member|` +
    String.raw`job|badge|student|customer|(?<![a-z])ext(?![a-z])|extension|serial|model|(?<![a-z])part|sku)[a-z]*[^0-9A-Za-z]{0,3}` +
    String.raw`(?:(?:no|num|nbr|number|id|#|code|is)[^0-9A-Za-z]{0,3}){0,3}$`,
  "i",
);
// Before a mask and four digits: a card's or an account's ending.
const KEEPS_MASK = new RegExp(
  String.raw`(?:card|acc(?:oun)?t|member(?:ship)?|order|invoice|phone|policy|loan)[a-z]*[^0-9A-Za-z]{0,3}(?:(?:no|num|nbr|number|id|#|ending|ends|in|with)[^0-9A-Za-z]{0,3}){0,3}$`,
  "i",
);

const shape = () => new RegExp(SSN_SHAPE, "g");
const SHAPE_BARE = new RegExp(SSN_SHAPE_BARE);
const masked = () => new RegExp(SSN_MASKED, "g");
const maskTail = () => new RegExp(SSN_MASK_TAIL, "g");
const maskRun = () => new RegExp(SSN_MASK_RUN, "g");
const MASKED_FULL = new RegExp(`^(?:${SSN_MASKED})$`);
const MASK_RUN_FULL = new RegExp(`^(?:${SSN_MASK_RUN})$`);
const MASK_WHOLE = new RegExp(SSN_MASK_WHOLE);
const NINE = new RegExp(SSN_NINE);
const ZIP4 = new RegExp(SSN_ZIP4);
const LOOSE = new RegExp(SSN_LOOSE);
const MONEY = new RegExp(SSN_MONEY);
const bareNine = () => new RegExp(SSN_BARE_NINE, "g");
// Exactly nine digits in a row with only marks around them, never a letter
// (a short answer only): "ID:123456789", "123456789.00". "A123456789" is an
// ID of some other kind, and "wren.123456789" is a handle.
const gluedNine = () => /(?<![0-9A-Za-z._-])[0-9]{9}(?![0-9A-Za-z])/g;
// A link or an e-mail address: its own digits are never read as a number.
const LINKISH = /[/@]|www\.|\.[A-Za-z]{2,}(?![A-Za-z])/;
// A letter typed for a digit inside a number ("l23-45-6789", "123-45-67O9").
const LOOKALIKE = /(?<![0-9A-Za-z])(?:[0-9oOlI]{3}[-. ][0-9oOlI]{2}[-. ][0-9oOlI]{4}|[0-9oOlI]{9})(?![0-9A-Za-z])/g;
const LOOK_TO = { o: "0", O: "0", l: "1", I: "1" };
// Text written in a code: "%2D", "&#45;", "&ndash;", "-", "\-".
const encoded = () => /%[0-9A-Fa-f]{2}|&#[0-9]{1,7};|&#[xX][0-9A-Fa-f]{1,6};|&[A-Za-z][A-Za-z0-9]{1,10};|\\u[0-9A-Fa-f]{4}|\\[-.]/g;
const ENTITIES = {
  ndash: 0x2013, mdash: 0x2014, minus: 0x2212, hyphen: 0x2010, dash: 0x2010, nbsp: 0xa0, ensp: 0x2002, emsp: 0x2003, thinsp: 0x2009, middot: 0xb7, bull: 0x2022, period: 0x2e, sol: 0x2f,
  lowbar: 0x5f, num: 0x23, ast: 0x2a, colon: 0x3a, comma: 0x2c, lpar: 0x28, rpar: 0x29, plus: 0x2b, equals: 0x3d, amp: 0x26, quot: 0x22, apos: 0x27, lt: 0x3c, gt: 0x3e, shy: 0xad,
  zwnj: 0x200c, zwj: 0x200d, lrm: 0x200e, rlm: 0x200f,
}; // prettier-ignore
const DIGIT_WORDS = { zero: "0", oh: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9" };
const digitWord = () => new RegExp(`(?<![a-z])(?:${Object.keys(DIGIT_WORDS).join("|")})(?![a-z])`, "gi");

// ── The words on a box ──────────────────────────────────────────────────
const BENIGN =
  "employee|employer|employment|requisition|req|job|posting|position|" +
  "vacancy|student|school|member(?:ship)?|order|reference|ref|" +
  "application|badge|staff|personnel|vendor|supplier|customer|" +
  "client|account|user|login|case|ticket|confirmation|tracking|" +
  "licen[cs]e|certificate|certification|registration|npi|dea|linked ?in|" +
  "git ?hub|skype|caller|device|transaction|invoice|project|product|" +
  "record|document|form|event|session|team|company|business|store|" +
  "location|office|site|payroll|clock|operator|agent|email|e ?mail|" +
  "apple|google|microsoft|facebook|discord|slack|zoom|orcid|referral|" +
  "recruiter|agency|booking|reservation|interview|meeting|vehicle|provider|" +
  "opening|source|role|listing|workday|opportunity|campus|university|alumni|union";
const ID_WORD = String.raw`(?:identification|identificaci[o\u00f3]n|identity|identifier|i d(?![a-z])|id)`;
const NUMBER_WORD = String.raw`(?:numbers?(?![a-z])|num(?![a-z])|nbr(?![a-z])|no(?![a-z])|nr(?![a-z])|#)`;
const APOS = "(?:['\u2019]s)?";
const benignId = () => new RegExp(`(?<![a-z])(?:${BENIGN})s?${APOS}[ ]+${ID_WORD}(?![a-z])`, "gi");
const benignPerson = () => new RegExp(`(?<![a-z])(?:candidate|applicant)s?${APOS}[ ]+${ID_WORD}(?![a-z])(?![ ]*${NUMBER_WORD})`, "gi");
const THEIRS = /(?<![a-z])(?:employee|employer|worked|work(?:ing)? (?:here|for|with)|previous(?:ly)?|former(?:ly)?|rehire|alumni|student|applied|badge|requisition|referr[a-z]+)(?![a-z])/i;
const ID_NUMBER = new RegExp(
  `(?<![a-z])${ID_WORD}[ ]*${NUMBER_WORD}` +
    `|(?<![a-z])(?:n[u\u00fa]mero|num[e\u00e9]ro|no|n[\u00b0\u00ba]|num) d[e ' \u2019]{1,2} ?identifica(?:ci[o\u00f3]n|tion|[c\u00e7][a\u00e3]o)` +
    `|identifikationsnummer|ausweisnummer` +
    `|(?<![a-z])personal[ ]+${NUMBER_WORD}(?![ ]*\\(?(?:mobile|cell|phone|tel))` +
    `|(?<![a-z])passport[ ]*${NUMBER_WORD}` +
    `|(?<![a-z])(?:document|alien|uscis)[ ]+${NUMBER_WORD}|(?<![a-z])alien registration`,
  "i",
);
const ID_LABEL = new RegExp(
  `(?<![a-z])government(?:[ ]+issued)?(?:[ ]+photo)?[ ]+(?:${ID_WORD}(?![a-z])|${NUMBER_WORD})|` +
    // "National identity" by itself is about the person ("Citizenship /
    // national identity"): it needs a number word.
    `(?<![a-z])national[ ]+(?:identity[ ]*${NUMBER_WORD}|(?!identity)${ID_WORD}(?![a-z])|${NUMBER_WORD})|` +
    `(?<![a-z])(?:federal|fed|govt|gov|gov t|state|legal|citizen|personal|unique|other|confirm|civil|voter|emirates)[ ]+${ID_WORD}(?![a-z])|` +
    `(?<![a-z])(?:${ID_WORD})[ ]+card(?![a-z])|` +
    `(?<![a-z])tax ?payer(?![a-z])|(?<![a-z])(?:tin|sin)[ ]*${NUMBER_WORD}|` +
    `(?<![a-z])c[e\u00e9]dula(?![a-z])|(?<![a-z])cpf(?![a-z])|(?<![a-z])nif(?![a-z])|(?<![a-z])aadhaa?r(?![a-z])|` +
    String.raw`documento (?:nacional )?de identidad|n[u\u00fa]mero de documento|rentenversicherungsnummer|(?<![a-z])svnr(?![a-z])|(?<![a-z])ahv(?![a-z])|burgerservicenummer|(?<![a-z])cpr nummer|f[o\u00f8]dselsnummer|henkil[o\u00f6]tunnus|rijksregisternummer|resident registration|(?<![a-z])iqama(?![a-z])|carte d['\u2019 ]?identit[e\u00e9]|identificatienummer|(?<![a-z])(?:health )?insurance (?:number|no(?![a-z])|#)|(?<![a-z])i 94(?![0-9])|(?<![a-z])(?:visa|work permit|residence permit|permit|birth certificate|selective service|twic|known traveler|global entry|redress|citizen|federal|fiscal|vat) (?:number|no(?![a-z])|#|id(?![a-z])|code)|(?<![a-z])(?:military|dod) id|(?<![a-z])tax (?:identifier|reference)|(?<![a-z])personal code|n[\u00b0\u00ba] s[e\u00e9]cu|num[e\u00e9]ro de s[e\u00e9]cu|(?<![a-z])nuss(?![a-z])|(?<![a-z])fein(?![a-z])|(?<![a-z])uidai|(?<![a-z])ird number|(?<![a-z])n i (?:number|no(?![a-z]))|` +
    `(?<![a-z])(?:tax ?id|national ?id|gov(?:ernment)? ?id|id ?number|ident(?: no)?)(?![a-z])|` +
    `codice fiscale|personnummer|(?<![a-z])(?:nhs|medicare|pan)[ ]+(?:number|no|#)`,
  "i",
);
const CAPS = /(?<![A-Za-z])(?:TIN|SIN|ITIN|NINO|NSS|NISS|NAS|NIR|EIN|TFN|UTR|CURP|RFC|DNI|NIE|CUIL|CUIT|RUT|PESEL|BSN|NRIC|HKID|SSAN|SSA|PAN|FEIN|NUSS|SVNR|AHV|CNH|S I N|T I N|I T I N)(?![A-Za-z])/;
const WHOLE = new RegExp(`^[^0-9A-Za-z]*(?:(?:please )?(?:enter|provide|type) )?(?:your )?(?:tin|sin|ss|social|${ID_WORD})[^0-9A-Za-z]*$`, "i");
const ASKING = /^[^0-9A-Za-z]*(do|does|did|have|has|are|is|can|could|will|would|how many|how much|how long|describe|what|which|experience)(?![a-z])/i;
const LABEL_WORDS = 7;
const SOCIAL = String.raw`social(?: security)?(?: (?:number|no(?![a-z])|#))?(?! +[a-z])`;
const LAST4 = String.raw`(?:last|final) (?:4|four)(?: digits?)?`;
const STRONG_ID = new RegExp(
  String.raw`(?<![a-z])(?:applicant|candidate|user|full|partial|masked|emp(?:loyee)?|confirm|verify|re)? ?s ?s ?ns?(?![a-z])|` +
    String.raw`(?<![a-z])ssn ?(?:last|first|no|num|number|digits?|field|input|value|confirm|masked|full)|` +
    String.raw`(?<![a-z])s ?s ?(?:#|numbers?(?![a-z])|no(?![a-z])|num(?![a-z])|nbr(?![a-z])|id(?![a-z]))|` +
    String.raw`(?<![a-z])ssan(?![a-z])|(?<![a-z])ssa (?:number|no(?![a-z])|#)|` +
    String.raw`(?<![a-z])soc(?:ial)? ?sec(?:urity|(?![a-z]))|` +
    String.raw`(?<![a-z])s[ocial]{3,6} ?sec(?=[a-z]*u)[a-z]{2,6}ty(?![a-z])|` +
    String.raw`(?<![a-z])s[ocial]{3,6} ?se[curity]{4,8}(?![a-z])|` +
    String.raw`(?<![a-z])social insurance(?![a-z])|` +
    String.raw`(?<![a-z])social (?:numbers?(?![a-z])|no(?![a-z])|#|id(?![a-z])|nbr(?![a-z])|num(?![a-z]))|` +
    String.raw`(?<![a-z])(?:full|us|u s|my|your|9 digit|nine digit) social(?! +[a-z])|` +
    String.raw`(?<![a-z])soc ?(?:#|no(?![a-z])|num(?![a-z])|numbers?(?![a-z])|nbr(?![a-z]))|` +
    String.raw`seguro social|seguridad social|seguran[c\u00e7]a social|` +
    String.raw`s[e\u00e9]curit[e\u00e9] sociale|assurance sociale|sozialversicherung|` +
    String.raw`(?<![a-z])sv ?nummer(?![a-z])|steuer ?id(?![a-z])|steuer(?:identifikations)?nummer|` +
    String.raw`num[e\u00e9]ro fiscal|n[u\u00fa]mero (?:fiscal|de contribuinte|tributario)|` +
    `(?<![a-z])${LAST4}(?: of)?(?: (?:your|the|my))? (?:${SOCIAL}|ssn(?![a-z])|s ?s(?![a-z])|ss ?#|id(?![a-z])|identification|tax)|` +
    `^[^0-9A-Za-z]*(?:the |your )?${LAST4}[^0-9A-Za-z]*$|` +
    String.raw`(?<![a-z])first (?:5|five)(?: digits?)? of (?:your |the |my )?(?:social|ssn|ss(?![a-z]))|` +
    String.raw`(?<![a-z])(?:social security|ssn|ss ?#)[^.?!]{0,40}(?<![a-z])(?:last|final) (?:4|four)(?![a-z])|` +
    String.raw`(?<![a-z])(?:last|final) (?:4|four)[^.?!]{0,40}(?<![a-z])(?:social(?! +[a-z])|ssn(?![a-z]))|` +
    String.raw`(?<![a-z])verification digits(?![a-z])|4 derniers chiffres|` +
    String.raw`[u\u00fa]ltimos (?:4|cuatro|quatro) d[i\u00ed]gitos|letzten (?:4|vier) ziffern|` +
    String.raw`(?<![a-z])i ?tin(?![a-z])|(?<![a-z])tax ?payer (?:id|identification|number|no(?![a-z]))|` +
    String.raw`(?<![a-z])tax (?:id(?![a-z])|identification|numbers?(?![a-z])|no(?![a-z])|#|file number)|` +
    String.raw`(?<![a-z])national (?:id|identification|identity|insurance) (?:number|no(?![a-z])|#|card)|(?<![a-z])national insurance(?![a-z])|(?<![a-z])nino(?![a-z])|(?<![a-z])ni (?:number|no(?![a-z]))`,
  "i",
);
const YES_NO = /^[^0-9A-Za-z]*(do|does|did|have|has|are|is|can|could|will|would|should|may)(?![a-z])/i;
// "Are you receiving Social Security?", "Social Security benefits": the
// programme, never the number (no word for a number anywhere in it).
const benefits = () => /(?<![a-z])social security (?:benefits?|income|disability|administration|payments?|retirement)(?![a-z])/gi;
const A_NUMBER = /numbers?(?![a-z])|(?<![a-z])(?:no|num|nbr|nr|digits?|ssn|itin|tin|tax|card|id)(?![a-z])|#|(?:last|final) (?:4|four)/i;
// ── When nine plain digits may stay (spec 093, second round) ────────────
// Only the box's OWN label or question can say "this is something else",
// and only in one of these ways:
// - it names a phone, or a ZIP or postal code (PHONE, ZIP; read by the
//   word's stem, so "Telefonnummer", "Telemóvel" and "Numéro de portable"
//   are phones too);
// - it names pay, and asks for no "number" (PAY);
// - an ordinary word stands RIGHT BEFORE "ID", "number", "no", "#" or
//   "code" in one line of at most twelve words ("Employee ID", "Order
//   number"). The word by itself, in a sentence or between brackets, says
//   nothing ("Number (for payroll)", "Number required for this job").
// Never when the same words hold "social", "background check", "federal" or
// "tax" (NEVER_BESIDE), and never when they name an ID.
//
// A section, a legend, a group, an HTML name, an id or a test id can never
// say it: those only ever add a reason to refuse. The one thing a name, an
// id or an autocomplete hint may say is a whole phone or ZIP token
// (NAME_OK). type="tel" proves nothing: many sites use it for any number
// box, a Social Security number's included. The same lists, word for word,
// in the app's ssn_guard.py.
const PHONE =
  "phone|(?<![a-z])t[eé]l(?![a-z])|(?<![a-z])tel[eé]fo+n[a-z]*" +
  "|(?<![a-z])telem[oó]vel|(?<![a-z])tlf(?![a-z])" +
  "|(?<![a-z])mobil(?!it)[a-z]*|(?<![a-z])mob(?![a-z])|(?<![a-z])m[oó]vil(?![a-z])" +
  "|(?<![a-z])cell(?:ular|ulare|phone)?(?![a-z])|(?<![a-z])celular(?![a-z])" +
  "|(?<![a-z])handy(?:nummer)?(?![a-z])|(?<![a-z])rufnummer|(?<![a-z])portable(?![a-z])" +
  "|(?<![a-z])puhelin[a-z]*|(?<![a-z])gsm(?![a-z])|(?<![a-z])fax(?![a-z])|whats ?app" +
  // "Contact number", "Emergency contact no.": a phone by another name.
  "|(?<![a-z])contact ?(?:numbers?(?![a-z])|no(?![a-z])|num(?![a-z])|nbr(?![a-z])|#)";
const ZIP_WORDS = "(?<![a-z])zip(?: ?code)?(?![a-z])|(?<![a-z])post(?:al)? ?(?:code|leitzahl)(?![a-z])|(?<![a-z])postal(?![a-z])|(?<![a-z])plz(?![a-z])|c[oó]digo postal|code postal";
const PAY = "(?<![a-z])(?:salary|salario|salaire|sueldo|gehalt|wages?|compensation|income|earnings|bonus|budget|revenue|quota|pay|rate|amount)(?![a-z])";
const ORDINARY =
  "(?:employee|emp|employer|requisition|req|job|posting|position|vacancy|student|school|membership|member|order|reference|ref|application|" +
  "badge|staff|personnel|vendor|supplier|customer|client|ticket|confirmation|tracking|npi|linked ?in|git ?hub|invoice|transaction|" +
  "payroll|clock|purchase|part|serial|model|sku|extension)";
const PHONE_ZIP_RE = new RegExp(`${PHONE}|${ZIP_WORDS}`, "i");
const PAY_RE = new RegExp(PAY, "i");
const ORDINARY_RE = new RegExp(`(?<![a-z])${ORDINARY}s?(?:['’]s)?(?:[ ]+(?:${ID_WORD}(?![a-z])|numbers?(?![a-z])|num(?![a-z])|nbr(?![a-z])|no(?![a-z])|nr(?![a-z])|code(?![a-z]))|[ ]*#)`, "i");
const ASKS_A_NUMBER = new RegExp(`${NUMBER_WORD}|(?<![a-z])digits?(?![a-z])`, "i");
const NEVER_BESIDE = /(?<![a-z])(?:social|ssn|background ?checks?|federal|tax(?:es|payer)?)(?![a-z])/i;
const ORDINARY_WORDS = 12;
// From a box's HTML name, id, test id or autocomplete hint: only these whole
// words say the box is a phone or a ZIP box.
const NAME_OK = new Set(["phone", "telephone", "tel", "mobile", "cell", "cellphone", "fax", "zip", "zipcode", "postal", "postcode", "postalcode", "phonenumber"]);

const plain = (v) => (v == null ? "" : String(v));
const digitsOf = (t) => t.replace(/[^0-9]/g, "");

/** A letter typed for a digit, read as the digit. */
function look(folded) {
  return folded.replace(LOOKALIKE, (t) => (digitsOf(t).length >= 6 ? t.replace(/[oOlI]/g, (c) => LOOK_TO[c]) : t));
}

/** The whole text folded (no places kept): for a label, for a whole answer. */
function foldText(t) {
  if (PLAIN_TEXT.test(t)) return t;
  let out = "";
  for (const ch of t) {
    const f = foldChar(ch);
    if (f != null) out += f;
  }
  return out;
}
const norm = (t) => look(foldText(t));

/** A box's words, ready to read: "nationalId", "national_id" and "national-id" all say "national id". */
export function label(v) {
  let t = plain(v).trim().replace(/^@+/, "");
  if (!t) return "";
  if (!ASCII.test(t)) t = foldText(t.normalize("NFKC"));
  t = t
    .replace(/([a-z])(?=[A-Z])/g, "$1 ")
    .replace(/([A-Za-z])(?=[0-9])/g, "$1 ")
    .replace(/[_\-./\\|]+/g, " ");
  return t.replace(/\s+/g, " ").trim();
}

function decodeOne(tok) {
  try {
    if (tok[0] === "%") return String.fromCharCode(parseInt(tok.slice(1), 16));
    if (tok[0] === "\\") return tok[1] === "u" ? String.fromCharCode(parseInt(tok.slice(2), 16)) : tok[1];
    if (tok[1] === "#") {
      const n = /[xX]/.test(tok[2]) ? parseInt(tok.slice(3, -1), 16) : parseInt(tok.slice(2, -1), 10);
      return n > 0 && n < 0x110000 && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : tok;
    }
    const code = ENTITIES[tok.slice(1, -1)];
    if (code !== undefined && Object.hasOwn(ENTITIES, tok.slice(1, -1))) return String.fromCodePoint(code);
  } catch {
    return tok;
  }
  return tok;
}

/**
 * One reading of `text` as [character, start, end] items (places in `text`).
 * `decode`: "%2D", "&#45;", "-" read as what they stand for (null when
 * the text holds none).
 */
function items(text, decode) {
  const out = [];
  const each = (from, to) => {
    let i = from;
    while (i < to) {
      const cp = text.codePointAt(i);
      const len = cp > 0xffff ? 2 : 1;
      out.push([text.slice(i, i + len), i, i + len]);
      i += len;
    }
  };
  if (!decode) {
    each(0, text.length);
    return out;
  }
  let last = 0;
  let any = false;
  for (const m of text.matchAll(encoded())) {
    any = true;
    each(last, m.index);
    const got = decodeOne(m[0]);
    if ([...got].length === 1) out.push([got, m.index, m.index + m[0].length]);
    else each(m.index, m.index + m[0].length);
    last = m.index + m[0].length;
  }
  if (!any) return null;
  each(last, text.length);
  return out;
}

/** A reading, folded: the text, and where each of its characters starts and ends in the first text. */
function folded(list, soft) {
  let text = "";
  const starts = [];
  const ends = [];
  for (const [ch, s, e] of list) {
    const f = foldChar(ch, soft);
    if (f == null) continue;
    for (let k = 0; k < f.length; k++) {
      starts.push(s);
      ends.push(e);
    }
    text += f;
  }
  return { text: look(text), starts, ends };
}

/** The text folded with no place moved (nothing taken out, no character of two units), or null. */
function sameLength(text) {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 0x20 && c < 0x7f) out += text[i];
    else if (c >= 0xd800 && c <= 0xdfff) return null;
    else {
      const f = foldChar(text[i]);
      if (f == null) return null;
      out += f;
    }
  }
  return out;
}

function readings(text) {
  const out = [];
  const plainText = PLAIN_TEXT.test(text);
  const quick = plainText ? text : sameLength(text);
  let base = null;
  if (quick != null) out.push({ text: look(quick), starts: null, ends: null });
  else out.push(folded((base = items(text, false)), null));
  // A soft hyphen between the groups reads as a dash too.
  if (!plainText && text.includes(SOFT_HYPHEN)) out.push(folded(base || items(text, false), "-"));
  const dec = items(text, true);
  if (dec) out.push(folded(dec, null));
  return out;
}

const keptByContext = (text, start) => KEEPS.test(text.slice(Math.max(0, start - KEEP_REACH), start));

/** Could these nine digits be one at all? Area 000 and 666, group 00 and serial 0000 are never given out. */
export function validSsnDigits(d) {
  return d.length === 9 && d.slice(0, 3) !== "000" && d.slice(0, 3) !== "666" && d.slice(3, 5) !== "00" && d.slice(5) !== "0000";
}

// How nine digits near the words are written when they are one number.
const NINE_WAYS = new Set(["9", "3,2,4", "3,3,3", "3,6", "6,3", "5,4", "4,5", "2,7", "7,2", "1,1,1,1,1,1,1,1,1"]);

/** Inside one run of digits near the words: the nine digits themselves, or the three-two-four groups in it. */
function clusterSpans(m) {
  const groups = [...m[0].matchAll(/[0-9]+/g)];
  const lens = groups.map((g) => g[0].length);
  if (lens.reduce((a, b) => a + b, 0) === 9 && NINE_WAYS.has(lens.join(","))) return [[m.index, m.index + m[0].length]];
  const out = [];
  groups.forEach((g, i) => {
    if (lens[i] === 9) out.push([m.index + g.index, m.index + g.index + 9]);
    if (lens[i] === 3 && lens[i + 1] === 2 && lens[i + 2] === 4) out.push([m.index + g.index, m.index + groups[i + 2].index + 4]);
  });
  return out;
}

/** Numbers that stand near the words for a Social Security number. */
function namedSpans(text) {
  const names = [...text.matchAll(named())].map((m) => [m.index, m.index + m[0].length]);
  if (!names.length) return [];
  const out = [];
  for (const c of text.matchAll(cluster())) {
    if (digitsOf(c[0]).length < 9) continue;
    const cs = c.index;
    const ce = c.index + c[0].length;
    for (const [ns, ne] of names) {
      const after = ne <= cs && cs <= ne + NAMED_REACH;
      const before = ce <= ns && ns <= ce + NAMED_BACK && !text.slice(ce, ns).includes("\n\n");
      if (!after && !before) continue;
      // The words for something else between them, or right before.
      if (after && KEEPS.test(text.slice(ne, cs))) continue;
      if (before && keptByContext(text, cs)) continue;
      out.push(...clusterSpans(c));
      break;
    }
  }
  const tails = [...text.matchAll(namedTail())];
  for (const [ns, ne] of names) {
    const lo = Math.max(0, ns - 40);
    const hi = Math.min(text.length, ne + NAMED_REACH);
    for (const t of tails) {
      const end = t.index + t[0].length;
      if (t.index < lo || end > hi) continue;
      if (t[1] != null) out.push([t.index, end]);
      else out.push([end - 4, end]);
    }
  }
  return out;
}

/** Where the numbers are in one folded reading: [start, end) pairs. */
function spansIn(text, out) {
  const found = [];
  for (const m of text.matchAll(shape())) found.push([m.index, m.index + m[0].length]);
  for (const m of text.matchAll(masked())) found.push([m.index, m.index + m[0].length]);
  for (const rule of [maskTail(), maskRun()])
    for (const m of text.matchAll(rule)) if (!KEEPS_MASK.test(text.slice(Math.max(0, m.index - KEEP_REACH), m.index))) found.push([m.index, m.index + m[0].length]);
  found.push(...namedSpans(text));
  if (out) for (const m of text.matchAll(bareNine())) if (validSsnDigits(m[0]) && !keptByContext(text, m.index)) found.push([m.index, m.index + 9]);
  return found;
}

/** Where the numbers are in `text` (merged, in order). */
function spans(text, out = false) {
  const found = [];
  for (const r of readings(text)) {
    for (const [s, e] of spansIn(r.text, out)) {
      if (e <= s) continue;
      found.push(r.starts ? [r.starts[s], r.ends[e - 1]] : [s, e]);
    }
  }
  found.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [];
  for (const [s, e] of found) {
    const last = merged[merged.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else merged.push([s, e]);
  }
  return merged;
}

const MAYBE = /[0-9]|[^\x00-\x7f]|[xX*#_?]{2}|(?:zero|one|two|three|four|five|six|seven|eight|nine)/i;

/** Text long enough to be prose that mentions a number, not a number. */
export const isLongText = (value) => typeof value === "string" && value.trim().length > LONG_TEXT;

/** Does this text hold ###-##-#### (any separator), a masked one, or a number beside the words for one? */
export function hasSsnShape(text) {
  const t = plain(text);
  if (!t || !MAYBE.test(t)) return false;
  return spans(t).length > 0;
}

const withoutBenign = (t) => t.replace(benignPerson(), " ").replace(benignId(), " ");
const short = (t) => !ASKING.test(t) && t.split(/\s+/).filter(Boolean).length <= LABEL_WORDS;

// About the ID, never its number ("Government ID type", "ID expiry date").
const NOT_ITS_NUMBER = /(?<![a-z])(?:id|identification|identity|passport|licen[cs]e)[ ]+(?:type|expir[a-z]*|issu[a-z]*|state|country|name|photo|upload|document)(?![a-z])/i;
const HAS_NUMBER_WORD = new RegExp(NUMBER_WORD, "i");
// About the subject, never the person's own number ("Describe your experience with SSN verification systems").
const TOPIC = /(?<![a-z])(?:experience|experienced|familiar|familiarity|knowledge|describe|explain|how (?:many|much|long)|benefits?|receiving|received|claims?)(?![a-z])/i;
const ASKS_FOR_IT =
  /(?<![a-z])(?:last|final|first) (?:4|four|5|five)(?![a-z])|(?<![a-z])(?:enter|provide|type|give|share|what is|what s)(?![a-z])[^.?!]{0,30}(?<![a-z])(?:ssn|social|numbers?|tin|itin|id)(?![a-z])/i;

/** The words are ABOUT an ID (its type, its expiry, the subject), and never ask for the number itself. */
const aboutIt = (t) => (NOT_ITS_NUMBER.test(t) && !HAS_NUMBER_WORD.test(t)) || (TOPIC.test(t) && !ASKS_FOR_IT.test(t));

/** An SSN or a tax number named outright ("Last 4 of your social"). */
export function strongIdWords(text) {
  const t = label(text);
  if (!STRONG_ID.test(t) || aboutIt(t)) return false;
  if (A_NUMBER.test(t)) return true;
  if (benefits().test(t)) return STRONG_ID.test(t.replace(benefits(), " "));
  return !YES_NO.test(t);
}

/**
 * Words that ask for an ID number itself ("Identification Number", "ID No.",
 * "Government ID", "Taxpayer"): the box is private whatever is typed. Never
 * "Employee ID number", never a yes/no question about having an ID, never a
 * sentence about a number the employer gave.
 */
export function idNumberWords(text) {
  const t = label(text);
  if (!t || YES_NO.test(t) || aboutIt(t)) return false;
  const isShort = short(t);
  if (!isShort && THEIRS.test(t)) return false;
  const rest = withoutBenign(t);
  if (ID_NUMBER.test(rest)) return true;
  return isShort && (ID_LABEL.test(rest) || CAPS.test(rest));
}

// What a box's HTML name or id says, written as one word ("applicantssn",
// "taxid", "tin"). Only ever asked of a name or an id, never of a label.
const NAME_IDS = new Set("ssn ssan tin itin sin nino cpf curp dni nie nif pesel bsn nric tfn utr nss niss".split(" "));
const NAME_PARTS = ["socialsec", "taxid", "taxpayer", "nationalid", "govid", "govtid", "socialinsurance"];

/** Does a box's HTML name or id say it is an ID box ("ssn4", "applicantssn", "tax_id", "socialSecurityNumber", "tin")? */
export function idNameWords(...names) {
  for (const w of flat(names)) {
    const t = label(w);
    if (!t) continue;
    if (strongIdWords(t) || idNumberWords(t)) return true;
    for (const tok of t.toLowerCase().split(" ")) {
      if (NAME_IDS.has(tok) || tok.startsWith("ssn") || tok.endsWith("ssn")) return true;
      if (NAME_PARTS.some((p) => tok.includes(p))) return true;
    }
  }
  return false;
}

function* flat(words) {
  for (const w of words) {
    if (Array.isArray(w)) yield* flat(w);
    else if (w && typeof w === "object") yield* flat(Object.values(w));
    else if (w != null && typeof w !== "boolean") yield w;
  }
}

/** Do a box's words (its label, its question, its key, its name or id) say it is an ID box? */
export function idBoxWords(...words) {
  for (const w of flat(words)) {
    const t = label(w);
    if (!t) continue;
    if (strongIdWords(t) || idNumberWords(t)) return true;
    if (WHOLE.test(withoutBenign(t))) return true;
  }
  return false;
}

/** One line of a box's own words (already read by label()): does it clearly ask for a phone, a ZIP, pay, or an employee or order style number? */
function saysOther(t) {
  if (PHONE_ZIP_RE.test(t)) return true;
  if (PAY_RE.test(t) && !ASKS_A_NUMBER.test(t)) return true;
  return t.split(" ").length <= ORDINARY_WORDS && ORDINARY_RE.test(t);
}

/**
 * Do the box's OWN words clearly ask for something else that can be nine
 * digits long: a phone, a ZIP or postal code, pay, an employee, requisition
 * or order style number? Never when they also name an ID, and never beside
 * "social", "background check", "federal" or "tax".
 */
export function nineOkWords(...words) {
  let ok = false;
  for (const w of flat(words)) {
    const t = label(w);
    if (!t) continue;
    if (NEVER_BESIDE.test(t)) return false;
    if (saysOther(t)) ok = true;
  }
  return ok && !idBoxWords(...words);
}

/**
 * Does a box's HTML name, id, test id or autocomplete hint say, as a whole
 * word, that it is a phone or a ZIP box ("phone", "home_tel", "postal-code",
 * "tel-national")? Nothing else in a name says anything.
 */
export function namesOk(...names) {
  for (const w of flat(names)) {
    if (typeof w === "string" && label(w).toLowerCase().split(" ").some((tok) => NAME_OK.has(tok))) return true;
  }
  return false;
}

/** A number as its digits (123456789.0 reads as 123456789). */
const numberText = (v) => String(v);

const asStored = (value) => {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
};

function* strings(value, depth = 0) {
  if (value == null || typeof value === "boolean") return;
  if (typeof value === "string") yield value;
  else if (typeof value === "number" || typeof value === "bigint") yield numberText(value);
  else if (Array.isArray(value)) {
    if (depth < 6) for (const v of value) yield* strings(v, depth + 1);
    else yield asStored(value);
  } else if (typeof value === "object") {
    if (depth < 6)
      for (const [k, v] of Object.entries(value)) {
        yield k;
        yield* strings(v, depth + 1);
      }
    else yield asStored(value);
  } else yield String(value);
}

/** The values alone (never an object's keys), in order. */
function* leaves(value, depth = 0) {
  if (value == null || typeof value === "boolean") return;
  if (typeof value === "string") yield value;
  else if (typeof value === "number" || typeof value === "bigint") yield numberText(value);
  else if (Array.isArray(value)) {
    if (depth < 6) for (const v of value) yield* leaves(v, depth + 1);
  } else if (typeof value === "object" && depth < 6) for (const v of Object.values(value)) yield* leaves(v, depth + 1);
}

/** A value as JSON with a space after each mark, the way the database prints one. */
function spacedJson(v) {
  if (Array.isArray(v)) return `[${v.map(spacedJson).join(", ")}]`;
  if (v && typeof v === "object") {
    return `{${Object.entries(v)
      .map(([k, x]) => `${JSON.stringify(k)}: ${spacedJson(x)}`)
      .join(", ")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

/** Digits written as words read as digits ("one two three..."). */
function spoken(text) {
  if ((text.match(digitWord()) || []).length < 4) return text;
  return text.replace(digitWord(), (w) => DIGIT_WORDS[w.toLowerCase()]);
}

/** One whole answer, by the rules that need the WHOLE answer. */
function wholeIsOne(text, ok, isNamed) {
  const t = spoken(norm(text).trim());
  if (!t) return false;
  if (t === REMOVED || LOOSE.test(t) || MASK_WHOLE.test(t)) return true;
  if (t.includes(" ") || t.includes("\t")) {
    // "X X X - X X - 6 7 8 9": the same answer with its spaces out.
    const tight = t.replace(/[ \t]/g, "");
    if (MASK_WHOLE.test(tight) || MASKED_FULL.test(tight) || MASK_RUN_FULL.test(tight)) return true;
  }
  if (isNamed && digitsOf(t).length >= 4) return true; // under an ID box's words: the last four are never kept
  if (ok) return false;
  if (NINE.test(t) && !ZIP4.test(t) && !MONEY.test(t)) return validSsnDigits(digitsOf(t));
  if (t.length > LONG_TEXT) return false;
  // A short answer with the three groups in it and something hanging on,
  // or with nine digits standing by themselves ("my number is 123456789").
  if (SHAPE_BARE.test(t)) return true;
  for (const m of t.matchAll(bareNine())) if (validSsnDigits(m[0]) && !keptByContext(t, m.index)) return true;
  // ...or with nine digits glued to a mark ("ID:123456789", "#123456789",
  // "123456789.00"). Never inside a link or an address.
  if (LINKISH.test(t)) return false;
  for (const m of t.matchAll(gluedNine())) if (validSsnDigits(m[0]) && !keptByContext(t, m.index)) return true;
  return false;
}

// The fields of an entry that say what was asked, and the ones that hold
// what was answered (an answer on its way somewhere, a line of a report).
export const LABEL_KEYS = ["question_text", "question", "q", "label", "wording", "name", "key", "id", "field", "question_key"];
export const VALUE_KEYS = ["answer", "a", "value", "val", "now", "text", "shown_value", "filled", "earlier", "new_value", "old_value", "v"];
// Asked-and-answered pairs: the whole nine-digit rule applies to these.
const PAIR_LABELS = ["question_text", "question", "q", "wording", "label"];
const PAIR_VALUES = ["answer", "a", "value", "now", "val", "shown_value", "filled"];
const isObj = (v) => {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};
const isLeaf = (v) => typeof v === "string" || typeof v === "number" || typeof v === "bigint";

// A taught box's fingerprint (fingerprint.js): its own words, what its HTML
// calls it, its autocomplete hint and the section it sits in. A hint is
// only ever a reason to refuse ("cc-number", "one-time-code"): in a
// fingerprint it is one more thing the sender says, so "tel" there never
// lets nine digits through.
export const FP_OWN = ["label", "placeholder", "aria"];
export const FP_NAMES = ["name", "id", "testid"];
export const FP_HINTS = ["autocomplete"];
export const FP_AROUND = ["section"];

/** The filled-in fields of an entry's fingerprint, by name. */
export function fpOf(entry, keys) {
  const fp = entry?.fingerprint;
  return isObj(fp) ? keys.filter((k) => typeof fp[k] === "string" && fp[k]).map((k) => fp[k]) : [];
}

/** What an entry says was asked, in the box's own words (a taught box keeps them in its fingerprint). */
function labelsOf(entry, keys) {
  return [...keys.filter((k) => typeof entry[k] === "string").map((k) => entry[k]), ...fpOf(entry, FP_OWN)];
}

/** Do an entry's words, its box's HTML names or its section name an ID? */
const entryNamed = (entry, labels) => idBoxWords(...labels) || idBoxWords(fpOf(entry, FP_AROUND)) || idNameWords(fpOf(entry, [...FP_NAMES, ...FP_HINTS]));

// A field NAME that says its value is an ID. Short on purpose: a name like
// "other_id" or "unique_id" is a row's own id, never a person's.
const KEY_IDS = new Set(["national id", "government id", "gov id", "govt id", "id number", "identification number", "passport number", "tax id", "taxpayer id"]);

/** A field NAME that says the value is one ("ssn", "tax_id", "national_id"). Never a bare "id" or "other_id": that is a row's own. */
function keyIsId(key) {
  if (typeof key !== "string" || !key) return false;
  const t = label(key).toLowerCase();
  if (strongIdWords(key) || KEY_IDS.has(t)) return true;
  const joined = t.replace(/ /g, "");
  return t.split(" ").some((tok) => NAME_IDS.has(tok)) || NAME_PARTS.some((p) => joined.includes(p));
}
const has4 = (v) => {
  const p = typeof v === "string" ? v : numberText(v);
  return p.length <= LONG_TEXT && digitsOf(norm(p)).length >= 4;
};

/** Does an object (or a list of them) hold digits under a key that names an ID, or beside a label that does? */
function keyNamesOne(value, depth = 0) {
  if (depth > 6) return false;
  if (isObj(value)) {
    const isNamed = entryNamed(value, labelsOf(value, LABEL_KEYS));
    for (const [k, v] of Object.entries(value)) {
      if (isLeaf(v)) {
        if (has4(v) && (keyIsId(k) || (isNamed && VALUE_KEYS.includes(k)))) return true;
      } else if (keyNamesOne(v, depth + 1)) return true;
    }
    return false;
  }
  if (Array.isArray(value)) {
    // ["SSN", "123456789"]: a label and then its value.
    for (let i = 1; i < value.length; i++) if (typeof value[i - 1] === "string" && isLeaf(value[i]) && idBoxWords(value[i - 1]) && has4(value[i])) return true;
    return value.some((v) => keyNamesOne(v, depth + 1));
  }
  return false;
}

/**
 * Is this answer a Social Security number?
 * @param {*} value  the answer (text, a number, a list)
 * @param {Array} words  what the box ITSELF said (its label, its question, its key). With none at all, nine plain digits ARE one.
 * @param {*} [kind]  Job Catcher's OWN name for what the box is (a profile field's key; "tel" from an autocomplete hint): read by the same rule as a label, never as an ID box's words
 * @param {{names?: *, around?: *}} [more]  names: the box's HTML name, id, test id and autocomplete hint (they can name an ID, and can say "phone" or "zip" as a whole word, nothing else); around: its section, legend or group (they can name an ID, and never let anything through)
 */
export function isSsnValueOf(value, words = [], kind = null, more = null) {
  if (value == null || value === "" || typeof value === "boolean") return false;
  const texts = [...strings(value)];
  if (texts.some(hasSsnShape)) return true;
  if (typeof value === "object") {
    // The pieces of a number split over a list ("123", "45", "6789").
    const pieces = [...leaves(value)];
    if ([asStored(value), pieces.join(""), pieces.join("-")].some(hasSsnShape)) return true;
    if (keyNamesOne(value)) return true;
  }
  const names = more?.names ?? null;
  const around = more?.around ?? null;
  const isNamed = idBoxWords(...words) || (around != null && idBoxWords(around)) || (names != null && idNameWords(names));
  let ok = !isNamed && (nineOkWords(...words) || (kind != null && [...flat([kind])].some((w) => saysOther(label(w)))) || (names != null && namesOk(names)));
  if (ok && [...flat(words)].some((w) => NEVER_BESIDE.test(label(w)))) ok = false;
  // A list of numbers, as the database reads it ("[1, 2, 3, ...]").
  if (typeof value === "object") texts.push(spacedJson(value));
  return texts.some((t) => wholeIsOne(t, ok, isNamed));
}

/**
 * Is this answer a Social Security number?
 * @param {*} value  the answer (text, a number, a list)
 * @param {...*} words  what the box said (its label, its question, its key)
 */
export const isSsnValue = (value, ...words) => isSsnValueOf(value, words);

function replaceSpans(t, found, mark) {
  if (!found.length) return t;
  let out = "";
  let last = 0;
  for (const [s, e] of found) {
    out += t.slice(last, s) + mark;
    last = e;
  }
  return out + t.slice(last);
}

/** `text` with every SSN-shaped run replaced by `mark` (what is kept, and what is sent); the same text when there is none. */
export function scrubSsn(text, mark = REMOVED) {
  const t = plain(text);
  if (!t || !MAYBE.test(t)) return t;
  return replaceSpans(t, spans(t), mark);
}

/**
 * `scrubSsn` and, on top of it, any nine digits standing by themselves: for
 * what goes OUT (a report, a saved page, what the AI reads). A phone or ZIP
 * word right before the digits keeps them.
 */
export function scrubOut(text, mark = REMOVED) {
  const t = plain(text);
  if (!t || !MAYBE.test(t)) return t;
  return replaceSpans(t, spans(t, true), mark);
}

// Field names whose value is never nine stand-alone digits of a person's.
const PLAIN_KEY = /(?:^|_)(?:id|ids|uuid|url|uri|href|link|links|src|path|slug|host|phone|tel|mobile|zip|postal|postal_code|salary|pay|amount|count|total|size|bytes|ms|ts|time|timestamp|at|version|external_id|ref|hash|token|key)$/i;

/**
 * A JSON value with every string scrubbed (lists and objects walked, to any
 * depth). A value that sits under a key naming an ID ({ssn: ...}), beside a
 * label that does ({label: "SSN", value: ...}), or that is the answer of an
 * asked-and-answered pair whose answer is one, is replaced whole. The same
 * object when nothing changed.
 * @param {boolean} [out]  also nine digits standing by themselves (scrubOut)
 */
export function scrubDeep(value, mark = REMOVED, depth = 0, out = false) {
  const text = out ? scrubOut : scrubSsn;
  if (typeof value === "string") return text(value, mark);
  if (value == null || typeof value !== "object") return value;
  if (depth >= 40) return text(asStored(value), mark); // deeper than anything Job Catcher makes: as text
  if (Array.isArray(value)) {
    let changed = false;
    const res = value.map((v, i) => {
      const prev = i ? value[i - 1] : null;
      const c = typeof prev === "string" && isLeaf(v) && idBoxWords(prev) && has4(v) ? mark : scrubDeep(v, mark, depth + 1, out);
      if (c !== v) changed = true;
      return c;
    });
    return changed ? res : value;
  }
  if (!isObj(value)) return value; // a Blob, a Date: left as it is
  const labels = labelsOf(value, LABEL_KEYS);
  const isNamed = entryNamed(value, labels);
  const pair = labelsOf(value, PAIR_LABELS);
  const fp = { names: fpOf(value, FP_NAMES), around: fpOf(value, FP_AROUND) };
  // Its own words say a phone or an order number, or its box's HTML name says a phone or a ZIP.
  const saidOk = (labels.length > 0 && nineOkWords(...labels)) || (!isNamed && fp.names.length > 0 && namesOk(fp.names));
  let changed = false;
  const res = {};
  for (const [k, v] of Object.entries(value)) {
    const key = scrubSsn(k, mark);
    let c;
    if (isLeaf(v)) {
      if (has4(v) && (keyIsId(k) || (isNamed && VALUE_KEYS.includes(k)))) c = mark;
      else if (pair.length && PAIR_VALUES.includes(k) && isSsnValueOf(v, pair, null, { names: fp.names.length ? fp.names : null, around: fp.around.length ? fp.around : null })) c = mark;
      else if (typeof v === "string") c = saidOk || PLAIN_KEY.test(k) || nineOkWords(k) ? scrubSsn(v, mark) : text(v, mark);
      else c = v;
    } else c = scrubDeep(v, mark, depth + 1, out);
    if (key !== k || c !== v) changed = true;
    res[key] = c;
  }
  return changed ? res : value;
}

/** Does anything in this JSON value hold one (as scrubDeep sees it)? */
export const holdsSsn = (value) => scrubDeep(value) !== value;

// ── HTML (a saved page) ─────────────────────────────────────────────────
const tagRe = () => /<[^>]{0,2000}>/g;
const INPUT_VALUE = /(<(?:input|textarea)\b[^>]{0,2000}?\svalue\s*=\s*)("[^"]*"|'[^']*'|[^\s>]+)/gi;
// What a box's HTML calls it. Never its type: type="tel" proves nothing.
const tagNames = () => /\s(?:name|id|autocomplete|data-testid|data-automation-id)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi;
const undo = (text) => {
  const list = items(text, true);
  return list ? list.map((i) => i[0]).join("") : text;
};

/**
 * A saved page with no number in it: the page as it is written (the exact
 * scrub, so the page's own ids and links stay whole), a box's typed value
 * (nine digits, unless the box's name says a phone or an order number;
 * anything at all when its name says "ssn"), and the page as it READS with
 * its tags taken out (a number split over three tags, a label and its value
 * in two cells, nine digits standing alone in the text).
 */
export function scrubHtml(page, mark = REMOVED) {
  let t = scrubSsn(page, mark);
  if (!t.includes("<") || !/[0-9]/.test(t)) return scrubOut(t, mark);
  t = t.replace(INPUT_VALUE, (all, head, raw, at, whole) => {
    const q = raw[0] === '"' || raw[0] === "'";
    const inner = undo(q ? raw.slice(1, -1) : raw);
    if (!inner || inner === mark) return all;
    const end = whole.indexOf(">", at + all.length);
    const tag = whole.slice(at, end !== -1 ? end : at + all.length);
    const names = [...tag.matchAll(tagNames())].map((m) => m[1].replace(/^["']|["']$/g, ""));
    return idNameWords(names) || isSsnValueOf(inner, [], null, { names: names.length ? names : null }) ? `${head}"${mark}"` : all;
  });
  // The page as it reads: each tag is one blank, so places stay the same.
  const flatText = t.replace(tagRe(), (m) => " ".repeat(m.length));
  if (flatText === t) return t;
  const found = [];
  for (const [s, e] of spans(flatText, true)) {
    // Never cut a tag in two: the digits go, the tags between them stay.
    const piece = t.slice(s, e);
    if (!piece.includes("<")) {
      found.push([s, e]);
      continue;
    }
    let at = s;
    for (const tag of piece.matchAll(tagRe())) {
      if (tag.index) found.push([at, s + tag.index]);
      at = s + tag.index + tag[0].length;
    }
    if (at < e) found.push([at, e]);
  }
  return replaceSpans(
    t,
    found.filter(([s, e]) => e > s && t.slice(s, e).trim()),
    mark,
  );
}
