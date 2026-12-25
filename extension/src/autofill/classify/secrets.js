// What Job Catcher never fills, never offers, never learns and never sends to
// the app (spec 055): one-time codes a site sends ("Enter the Verification
// Code"), passwords, PINs, security questions' answers, card numbers and
// Social Security numbers. ONE rule, used by the fill engine, the learning
// path, the panel's lists and the answers read back from storage. PURE (no
// DOM): unit-tested in test/secrets-055.spec.js. The app keeps the same rule
// (backend/app/services/secret_answers.py) so a code is refused there too.
//
// 0.60.0: a code typed into a site's code pop-up was learned as an answer
// and typed into the next site's code box. A box's words are the signal on
// any site; the HTML (autocomplete="one-time-code", a name like "otp", a
// short number box under a "code" heading) catches the boxes with no words.
//
// 0.98.1 (spec 092): a Social Security number typed into a box a site called
// "Identification Number" was learned as an ordinary answer. A Social
// Security number is now refused by its own SHAPE too, whatever the box was
// called (ssn.js: the box it sits in is a secret box, a remembered answer
// that is one is a secret answer), and the words for an ID box are wider
// ("Identification Number", "ID No.", "National ID", "Tax ID", "ITIN").
//
// 0.98.2 (spec 093): "never again, by name, by number, by anything".
// BY NUMBER: a box holding exactly nine digits is private unless it clearly
// asks for a phone, a ZIP, pay or an order style number (ssn.js).
// BY NAME: ALL of a box's words are read, not only its label: its
// aria-label, title, placeholder, name, id, test id, its group's legend, its
// section's heading and its help text; a placeholder or pattern drawn like
// ###-##-####; three short boxes side by side (3, 2, 4). And the sibling
// secrets are named in five languages (a passport, a driving licence, a bank
// account, a card, a password, a security question).
import { hasSsnShape, idNameWords, idNumberWords, isSsnValueOf, label, strongIdWords } from "./ssn.js";

// STRONG signals: a secret whatever the length or first word ("Please enter
// the 6-digit code sent to your phone…", "What is your mother's maiden name?").
// ("…security code review", "…2FA code apps": a skill, never a code to type.)
const NOT_A_CODE = String.raw`(?![\s-]+(reviews?|apps?|tools?|generators?|scanning|analysis)\b)`;
const STRONG_CODE = new RegExp(
  String.raw`\bcode (we|that was|was|you were)? ?(sent|e-?mailed|texted)\b|\bcode\b[^.?!]*\b(sent|e-?mailed|texted) to\b|\bsent (you )?a code\b|\b\d+[\s-]?digit[\s-]+code\b|one[\s-]?time[\s-]?(pass(word|code)?|code|pin|token)|\botp\b|\bpasscode\b|\b(verification|security|authenti(cation|cator)|2fa|mfa|two[\s-]?factor)[\s-]+code\b` + NOT_A_CODE,
  "i",
);
const STRONG_PRIVATE = new RegExp(
  [
    String.raw`mother'?\s?s maiden|\bsecurity (question|answer)\b|\bsecret (question|answer)\b|(?<!business )(?<!library )(?<!loyalty )(?<!gift )card number|credit card number|debit card number|\bcvv2?\b|\bcvc\b|card (security|verification) (code|value|number)`,
    // Spec 093: the sibling secrets, named in five languages. The same
    // list, word for word, in the app's secret_answers.py.
    // a card
    String.raw`\bcard (no\b|#|num\b|code\b)|\bcc ?(#|number\b|num\b|no\b)|\bcsc\b|\bcvn\b|\bcvc2\b`,
    String.raw`n[u\u00fa]mero d[eo] (la )?(tarjeta|cart[a\u00e3]o)|kartennummer|num[e\u00e9]ro de (la )?carte`,
    // a bank account
    String.raw`\biban\b|\bswift ?(/ ?bic|code)\b|\bsort code\b|\bifsc\b|\bclabe\b`,
    String.raw`\brouting ?(number|no\b|#|num\b)|\b(bank )?account ?(number|no\b|#|num\b)`,
    String.raw`\bacct\.? ?(#|no\b|number|num\b)|\bbank account\b|kontonummer|bankleitzahl`,
    String.raw`n[u\u00fa]mero d[ea] (la )?(cuenta|conta)|num[e\u00e9]ro de compte`,
    // a passport, a driving licence
    String.raw`\bpassport ?(number|no\b|#|num\b)|num[e\u00e9]ro de passeport|n[u\u00fa]mero d[eo] pasaporte`,
    String.raw`reisepass ?nummer|\btravel document (number|no\b|#)`,
    String.raw`\bdriver'?s?['\u2019]? ?licen[cs]e ?(number|no\b|#|num\b)|\bdriving licen[cs]e ?(number|no\b|#)`,
    String.raw`\bdl ?(#|number\b|no\b|num\b)|\bdln\b|f[u\u00fc]hrerschein ?nummer`,
    String.raw`n[u\u00fa]mero de (la )?(licencia|carnet|permiso) de conducir|num[e\u00e9]ro de permis`,
    String.raw`\bd\.?l\.? ?(#|number\b|no\b|num\b)|\boperator'?s licen[cs]e (number|no\b|#)|\bpassnummer\b|\bcnh\b`,
    String.raw`n[u\u00fa]mero d[eoa] (la )?(passaporte|carteira de motorista|carteira de habilita[c\u00e7][a\u00e3]o)`,
    String.raw`\b(transit|institution) (number|no\b|#)|cuenta bancaria|bankverbindung|compte bancaire|conta banc[a\u00e1]ria`,
    String.raw`tarjeta de (cr[e\u00e9]dito|d[e\u00e9]bito)|carte (bancaire|de cr[e\u00e9]dit)|cart[a\u00e3]o de (cr[e\u00e9]dito|d[e\u00e9]bito)`,
    String.raw`c[o\u00f3]digo de seguridad|code de s[e\u00e9]curit[e\u00e9]|pr[u\u00fc]fziffer|kartenpr[u\u00fc]fnummer|\bname on card\b|\bcard ?holder\b`,
    String.raw`\bgeheimzahl\b|palavra[ -]passe|\b(security|memorable) (word|information)\b|\bapi token\b|\b(recovery|seed) phrase\b`,
    String.raw`\bchallenge (answer|response)\b|\bhint answer\b|mother\u2019\s?s maiden|maiden name of your mother`,
    // (A security question's answer is a secret by the words "security
    // question" / "secret answer" above, or by its section's heading, never
    // by its subject: "the name of your first pet" is also an ordinary question.)
  ].join("|"),
  "i",
);
// A password or a PIN asked for in a sentence, however long it is.
const STRONG_PASSWORD =
  /\bwhat(('| i)s| was) your (password|pin|pass ?code|pass ?phrase)\b|\b(choose|create|enter|confirm|retype|re-?enter|set|type|provide) (an? |your |the |new )*(password|pass ?phrase|pin\b)/i;
// WEAK words: a secret only in a short label ("Password", "PIN", "Enter code",
// "Access code from your email"); never in a screening question.
const WEAK_CODE =
  /\b(verify|log[\s-]?in|sign[\s-]?in)[\s-]+code\b|\b(access|confirmation)[\s-]+code\b(?=.*\b(sent|e-?mail(ed)?|text(ed)?|phone|sms)\b)|\b(sent|e-?mail(ed)?|text(ed)?|phone|sms)\b.*\b(access|confirmation)[\s-]+code\b|\benter (the |your )?code\b(?! of\b)/i;
const PASSWORD = /\bpass[\s-]?word\b|\bpasswd\b|\bpwd\b|\bpass[\s-]?phrase\b|contrase[n\u00f1]a|\bmot de passe\b|\bsenha\b|\bpasswort\b|\bkennwort\b|\bwachtwoord\b|\bclave\b/i;
const WEAK_PRIVATE =
  /(?<!postal )\bpin\b(?![\s-]?code)|\bpin[\s-]?number\b|credit card|debit card|\b(secret|memorable) word\b|\b(security|api|private|secret) key\b|\baccess token\b|\bpassport\b|\bpasaporte\b|\bpasseport\b|\breisepass\b|\baba\b|\brtn\b|\bbsb\b|^\W*(swift|bic)\W*$|\bcard expir|^\W*expiry( date)?\W*$|\brib\b|\bblz\b|\bnip\b|\bcid\b|^\W*routing\W*$|\bdirect deposit (account|information|details)\b|\bbank details\b|\bcurp\b|\bpesel\b|\b(emirates|civil|voter) id\b|\b(backup|recovery) codes?\b/i;
// "SIN" (Canada's number) in capitals, or with a number word: never the
// Spanish "sin" ("Sin experiencia").
const SIN = /\bSIN\b|\b[Ss]in (?:[Nn]umber|[Nn]o\b|#)/;

// A screening question ("Do you have experience with password resets?", "How
// many years in security code review?") is about the person: weak words in
// it never make it a secret.
const ASKING = /^\W*(do|does|did|have|has|are|is|can|could|will|would|how many|how much|how long|describe|what|which|experience)\b/i;
const LABEL_WORDS = 7;

/** A short label ("Enter the Verification Code"), not a question about the person. */
export function labelLike(text) {
  const t = String(text || "").trim();
  return !!t && !ASKING.test(t) && t.split(/\s+/).length <= LABEL_WORDS;
}

/** Do these words (a question the app or Claude would see) ask for a secret? */
export const secretText = (text) => !!secretKind(text);

/** Words in a name or id ("otpInput", "verification_code", "pin-1"). */
const NAME_CODE = /\botp\b|one ?time|verif\w* ?code|pass ?code|\b2fa\b|\bmfa\b|authenti\w* ?code|security ?code|\bpin\b(?! ?code)|\bpass ?word\b|\bpwd\b|\bssn\b|\bcvv\b|\bcvc\b|card ?number/i;
/** A short code box's own words: "Code", "Enter code", digits, nothing. */
const CODEISH = /\bcode\b|^\W*\d{4,8}\W*$|^[\W_]*$/i;

// Boxes the user types in; a list or a tick box is never a secret.
const TYPED = new Set(["text", "textarea", "editable", "unknown", ""]);

/**
 * What kind of secret some words ask for: "code", "password", "private", or "".
 * Strong signals count anywhere; weak words only in a short label (labelLike).
 * @param {string} text  a question, a label, a stored answer's question
 */
export function secretKind(text) {
  const t = String(text || "");
  if (!t) return "";
  // A card's code is the card's, not one the site sent.
  if (STRONG_PRIVATE.test(t)) return "private";
  // An SSN, a tax number or an ID number by name (spec 092).
  if (strongIdWords(t) || idNumberWords(t)) return "private";
  if (STRONG_CODE.test(t)) return "code";
  if (STRONG_PASSWORD.test(t)) return /\bpin\b/i.test(t) ? "private" : "password";
  if (!labelLike(t)) return "";
  if (WEAK_PRIVATE.test(t) || SIN.test(t)) return "private";
  if (WEAK_CODE.test(t)) return "code";
  if (PASSWORD.test(t)) return "password";
  return "";
}

/** secretKind, also read the way a name or a key is written ("cardNumber", "confirm_password", "S.S.N."). */
export function asksForSecret(text) {
  if (secretKind(text)) return true;
  const plain = label(text);
  return plain !== String(text || "").trim() && !!secretKind(plain);
}

/** Does a box's HTML name or id ask for a secret ("ssn4", "tax_id", "password2", "cardNumber")? Only for names and ids. */
export function namesASecret(...names) {
  return names
    .flat(3)
    .filter((w) => typeof w === "string" && w.trim())
    .some((w) => idNameWords(w) || asksForSecret(w));
}

/** A name, an id or a test id as words: "socialSecurityNumber", "ssn-4" and "tax_id" read "social Security Number", "ssn 4", "tax id". */
const words = (s) =>
  String(s || "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Za-z])([0-9])/g, "$1 $2")
    .replace(/[_\-.[\]:]+/g, " ");

// A placeholder, a pattern or a mask drawn like a Social Security number:
// "###-##-####", "XXX-XX-XXXX", "000-00-0000", "___-__-____", "AAA-GG-SSSS".
const MASK_DRAWN = /^\W{0,2}[#xX0_*9nNaAdDgGsS\u2022]{3}[-\s.\u2013\u2014][#xX0_*9nNaAdDgGsS\u2022]{2}[-\s.\u2013\u2014][#xX0_*9nNaAdDgGsS\u2022]{4}\W{0,2}$/;
const PATTERN_DRAWN = /\{3\}.{0,8}\{2\}.{0,8}\{4\}/;
// A part of a number typed in pieces: "Area", "Group", "Serial", "First 3", "Last 4 digits", nothing.
const PART_WORDS = /^\W*(?:area|group|serial|part ?\d|(?:first|middle|last|final) ?(?:\d|two|three|four|five)(?: digits?)?|digits?|\d{1,4}|[-\u2013\u2014\u2022*#xX_ ]*)\W*$/i;
const DIGITS_ONLY = /^\D{0,2}(?:\d\D{0,2}){2,11}$/;

/**
 * EVERY word a box has (spec 093): what the page shows for it and what its
 * HTML calls it. One place, so the learning path, the photo, the review
 * list, the saved page and the typed-box memory all read the same words.
 * @param {{question?: string, hints?: object}} field
 * @returns {{own: string[], named: string, around: string[], help: string, kind: string[]}}
 */
export function fieldWords(field) {
  const h = field?.hints || {};
  const own = [field?.question, h.placeholder, h.ariaLabel, h.title].map((w) => String(w || "").trim()).filter(Boolean);
  const named = words(`${h.name || ""} ${h.id || ""} ${h.testId || ""}`).trim();
  const around = [h.legend, h.group, h.section].map((w) => String(w || "").trim()).filter(Boolean);
  // What the HTML says the box is: only ever a reason to let nine digits be.
  const kind = [];
  if (/^tel$/i.test(h.type || "") || /\btel\b/i.test(h.autocomplete || "")) kind.push("tel");
  if (/postal-code/i.test(h.autocomplete || "")) kind.push("postal code");
  return { own, named, around, help: String(h.help || "").trim(), kind };
}

/** Is the box a short number box, or one with no words of its own (a part of a number typed in pieces)? */
function numberBox(field, value) {
  const h = field.hints || {};
  if (PART_WORDS.test(String(field.question || "").trim())) return true;
  if (h.maxLength > 0 && h.maxLength <= 11) return true;
  if (/^(numeric|decimal|tel)$/i.test(h.inputMode || "") || /^(tel|number)$/i.test(h.type || "")) return true;
  return !!value && DIGITS_ONLY.test(value);
}

/**
 * Is this scanned box a secret, and which kind ("" when not)? ALL of its
 * words (spec 093): its label, placeholder, aria-label and title; its name,
 * id and test id; its fieldset's legend; its section and its help text when
 * the box is a number box; a mask drawn like ###-##-####; three short boxes
 * side by side. Then its HTML: a password box, autocomplete="one-time-code",
 * a short number box under a "code" heading. And whatever it is called: a
 * box that HOLDS a Social Security number.
 * @param {{kind?: string, question?: string, hints?: object}} field
 */
export function secretField(field) {
  if (!field) return "";
  const h = field.hints || {};
  if (h.type === "password") return "password";
  if (/one-time-code/i.test(h.autocomplete || "")) return "code";
  if (/current-password|new-password/i.test(h.autocomplete || "")) return "password";
  if (/\bcc-(number|csc|exp(-month|-year)?)\b/i.test(h.autocomplete || "")) return "private";
  // Whatever the box is called: one that HOLDS a Social Security number is
  // private (spec 092), so nothing typed there is learned, shown or sent.
  const value = heldValue(field);
  if (value && value.length <= 20000 && secretValueIn(field, value)) return "private";
  if (!TYPED.has(field.kind || "")) return "";
  const w = fieldWords(field);
  for (const t of w.own) {
    // "Personal number" on a phone box (type=tel) is a phone number.
    if (w.kind.includes("tel") && /^\W*personal (number|no|nr|#)/i.test(t)) continue;
    const own = secretKind(t);
    if (own) return own;
  }
  // A mask drawn like a Social Security number.
  if (MASK_DRAWN.test(h.placeholder || "") || PATTERN_DRAWN.test(h.pattern || "") || hasSsnShape(h.placeholder || "")) return "private";
  if (w.named) {
    if (NAME_CODE.test(w.named)) return secretKind(w.named) || "code";
    // "socialSecurityNumber", "tax_id", "national_id", "iban", "routingNumber".
    if (PASSWORD.test(w.named)) return "password";
    if (namesASecret(h.name, h.id, h.testId) || STRONG_PRIVATE.test(w.named)) return "private";
  }
  // A class that names it outright ("ssn-field").
  if (h.className && strongIdWords(words(h.className))) return "private";
  // Its fieldset says "Social Security Number": every typed box in it.
  if (h.legend && (strongIdWords(h.legend) || idNumberWords(h.legend))) return "private";
  // Its section or its help text does: a number box in it, or a box with no
  // words of its own ("Legal name" under "Tax information (SSN)" is a name).
  const said = [...w.around, w.help].some((t) => t && strongIdWords(t));
  if ((said || [h.group, h.section].some((t) => t && idNumberWords(t))) && numberBox(field, value)) return "private";
  // A box under a "Security question" heading: its answer, whatever it asks.
  if ([h.legend, h.group, h.section].some((t) => t && /\b(security|secret) (questions?|answers?)\b/i.test(t))) return "private";
  // Three short boxes side by side (3, 2, 4), whatever they are called.
  if (splitPart(field)) return "private";
  // A box with no words of its own under "Enter the Verification Code": a
  // short box (a few characters, or numbers only) whose own words say only
  // "code", digits or nothing.
  const around = `${h.group || ""} ${h.section || ""}`;
  const short = (h.maxLength > 0 && h.maxLength <= 10) || /^(numeric|decimal)$/i.test(h.inputMode || "");
  if (secretKind(around) === "code" && (short || CODEISH.test(String(field.question || "").trim()))) return "code";
  return "";
}

/**
 * Is this box one of three short boxes side by side that take a Social
 * Security number in pieces (max lengths 3, 2, 4, or values that join to
 * three-two-four digits)? Read from the page itself; false with no page.
 */
function splitPart(field) {
  const el = field?.el;
  try {
    if (!el || el.tagName !== "INPUT" || !el.parentElement) return false;
    const typed = (n) => n.tagName === "INPUT" && !/^(hidden|checkbox|radio|file|submit|button)$/i.test(n.getAttribute("type") || "");
    // The boxes beside it: in its parent, or in its parent's parent (each box in a wrapper of its own).
    for (const box of [el.parentElement, el.parentElement.parentElement]) {
      if (!box) continue;
      const row = [...box.querySelectorAll("input")].filter(typed);
      if (row.length < 3 || row.length > 4 || !row.includes(el)) continue;
      const max = row.map((n) => Number(n.getAttribute("maxlength")) || 0);
      const held = row.map((n) => String(n.value || "").trim());
      for (let i = 0; i + 2 < row.length; i++) {
        const mine = i <= row.indexOf(el) && row.indexOf(el) <= i + 2;
        if (!mine) continue;
        if (max[i] === 3 && max[i + 1] === 2 && max[i + 2] === 4) return true;
        if (/^\d{3}$/.test(held[i]) && /^\d{2}$/.test(held[i + 1]) && /^\d{4}$/.test(held[i + 2])) return true;
      }
    }
  } catch {
    /* a detached or foreign element */
  }
  return false;
}

/**
 * THE one check every path asks before it keeps, shows or sends an answer
 * (spec 093): may this answer, given under these words, ever be kept? No
 * when any of the words asks for a secret, when the words themselves hold a
 * Social Security number, or when the answer is one.
 * @param {*} answer
 * @param {...*} said  what the box said (its label, its question, its key)
 */
export function neverKeep(answer, ...said) {
  const list = said.flat(3).filter((w) => typeof w === "string" && w.trim());
  if (list.some((w) => asksForSecret(w) || hasSsnShape(w))) return true;
  return isSsnValueOf(answer, list);
}

/**
 * A remembered answer that is a secret, by its question or (spec 092)
 * because the answer itself is a Social Security number: never filled,
 * never offered, never sent. Keys look like "question", "site|question",
 * "essay|question" or "@kind".
 * @param {{question_key?: string, question_text?: string, answer?: *, value?: *}} a
 */
export function secretAnswer(a) {
  if (!a) return false;
  const key = String(a.question_key || "").replace(/^[^|]*\|/, "");
  const fp = a.fingerprint && typeof a.fingerprint === "object" ? a.fingerprint : {};
  const said = [a.question_text, a.question, a.q, a.wording, a.label, fp.label, fp.placeholder, key];
  const named = words(`${fp.name || ""} ${fp.id || ""}`).trim();
  if (named && (namesASecret(fp.name, fp.id) || STRONG_PRIVATE.test(named))) return true;
  const given = [a.answer, a.value, a.text, a.a, a.now, a.shown_value];
  if (given.every((v) => v == null || v === "")) return !!(secretKind(a.question_text) || secretKind(key));
  return given.some((v) => v != null && v !== "" && neverKeep(v, said));
}

/**
 * Is this value a Social Security number (by its shape, or nine digits in a
 * box that does not clearly ask for a phone, a ZIP, pay or an order style
 * number)? What every learning, showing and sending path asks before it
 * touches a value (spec 092). With no words at all, nine digits ARE one.
 */
export const secretValue = (value, ...said) => isSsnValueOf(value, said);

/** The same, for a scanned box: all of its words, and what its HTML says it is (type=tel, a postal code). */
export function secretValueIn(field, value) {
  const w = fieldWords(field);
  // A name or an id can say "phone" (so nine digits may stay); it is never
  // read as an ID box's words here ("id", "field_id" name nothing).
  return isSsnValueOf(value, [...w.own, ...w.around], [...w.kind, w.named]);
}

/** What a scanned box holds right now (its element's own value, or its inner typing box's), or "". */
function heldValue(field) {
  const el = field?.el;
  if (!el) return "";
  try {
    if (typeof el.value === "string") return el.value;
    if (el.isContentEditable) return String(el.textContent || "");
    // A wrapper or a drawn box: the typing box inside it.
    const inner = el.querySelector?.('input:not([type="hidden"]):not([type="password"]):not([type="checkbox"]):not([type="radio"]), textarea, [contenteditable]:not([contenteditable="false"])');
    if (inner) return typeof inner.value === "string" ? inner.value : String(inner.textContent || "");
  } catch {
    /* a detached or foreign element: nothing to read */
  }
  return "";
}

/** Remembered answers without any secret (read from storage, sent to the app). */
export function withoutSecrets(answers) {
  return (Array.isArray(answers) ? answers : []).filter((a) => !secretAnswer(a));
}

/** Why a secret box is left for the user, in a few words (the panel's note). */
export const SECRET_NOTE = {
  code: "A code the site sent you. Job Catcher never fills or keeps codes.",
  password: "A password. Job Catcher never fills or keeps passwords.",
  private: "Private. Job Catcher never fills or keeps it.",
};
