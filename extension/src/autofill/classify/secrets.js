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
import { idNumberWords, isSsnValue, strongIdWords } from "./ssn.js";

// STRONG signals: a secret whatever the length or first word ("Please enter
// the 6-digit code sent to your phone…", "What is your mother's maiden name?").
// ("…security code review", "…2FA code apps": a skill, never a code to type.)
const NOT_A_CODE = String.raw`(?![\s-]+(reviews?|apps?|tools?|generators?|scanning|analysis)\b)`;
const STRONG_CODE = new RegExp(
  String.raw`\bcode (we|that was|was|you were)? ?(sent|e-?mailed|texted)\b|\bcode\b[^.?!]*\b(sent|e-?mailed|texted) to\b|\bsent (you )?a code\b|\b\d+[\s-]?digit[\s-]+code\b|one[\s-]?time[\s-]?(pass(word|code)?|code|pin|token)|\botp\b|\bpasscode\b|\b(verification|security|authenti(cation|cator)|2fa|mfa|two[\s-]?factor)[\s-]+code\b` + NOT_A_CODE,
  "i",
);
const STRONG_PRIVATE =
  /mother'?\s?s maiden|\bsecurity (question|answer)\b|\bsecret (question|answer)\b|social security|\bssn\b|social insurance|card number|credit card number|debit card number|\bcvv2?\b|\bcvc\b|card (security|verification) (code|value|number)/i;
// WEAK words: a secret only in a short label ("Password", "PIN", "Enter code",
// "Access code from your email"); never in a screening question.
const WEAK_CODE =
  /\b(verify|log[\s-]?in|sign[\s-]?in)[\s-]+code\b|\b(access|confirmation)[\s-]+code\b(?=.*\b(sent|e-?mail(ed)?|text(ed)?|phone|sms)\b)|\b(sent|e-?mail(ed)?|text(ed)?|phone|sms)\b.*\b(access|confirmation)[\s-]+code\b|\benter (the |your )?code\b(?! of\b)/i;
const PASSWORD = /\bpass[\s-]?word\b|\bpasswd\b|\bpwd\b/i;
const WEAK_PRIVATE = /\bpin\b(?![\s-]?code)|\bpin[\s-]?number\b|credit card|debit card|\bsin\b/i;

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
  if (!labelLike(t)) return "";
  if (WEAK_PRIVATE.test(t)) return "private";
  if (WEAK_CODE.test(t)) return "code";
  if (PASSWORD.test(t)) return "password";
  return "";
}

const words = (s) =>
  String(s || "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_\-.[\]]+/g, " ");

/**
 * Is this scanned box a secret, and which kind ("" when not)? Its own words
 * first, then its HTML: a password box, autocomplete="one-time-code", a name
 * or id that says so, or a short number box under a "code" heading.
 * @param {{kind?: string, question?: string, hints?: object}} field
 */
export function secretField(field) {
  if (!field) return "";
  const h = field.hints || {};
  if (h.type === "password") return "password";
  if (/one-time-code/i.test(h.autocomplete || "")) return "code";
  if (/current-password|new-password/i.test(h.autocomplete || "")) return "password";
  if (/\bcc-(number|csc)\b/i.test(h.autocomplete || "")) return "private";
  // Whatever the box is called: one that HOLDS a Social Security number is
  // private (spec 092), so nothing typed there is learned, shown or sent.
  if (holdsSsn(field)) return "private";
  if (!TYPED.has(field.kind || "")) return "";
  const own = secretKind(field.question) || secretKind(h.placeholder);
  if (own) return own;
  const named = words(`${h.name || ""} ${h.id || ""}`);
  if (NAME_CODE.test(named)) return secretKind(named) || "code";
  // A box with no words of its own under "Enter the Verification Code": a
  // short box (a few characters, or numbers only) whose own words say only
  // "code", digits or nothing.
  const around = `${h.group || ""} ${h.section || ""}`;
  const short = (h.maxLength > 0 && h.maxLength <= 10) || /^(numeric|decimal)$/i.test(h.inputMode || "");
  if (secretKind(around) === "code" && (short || CODEISH.test(String(field.question || "").trim()))) return "code";
  return "";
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
  if (secretKind(a.question_text) || secretKind(key)) return true;
  const label = a.question_text || a.question || a.wording || a.label || a.fingerprint?.label;
  return [a.answer, a.value, a.text].some((v) => isSsnValue(v, label, key));
}

/**
 * Is this value a Social Security number (by its shape, or nine digits
 * under an ID box's words)? What every learning, showing and sending path
 * asks before it touches a value (spec 092).
 */
export const secretValue = (value, ...words) => isSsnValue(value, ...words);

/** What a scanned box holds right now (its element's own value, or its inner typing box's), or "". */
function heldValue(field) {
  const el = field?.el;
  if (!el) return "";
  try {
    if (typeof el.value === "string") return el.value;
    if (el.isContentEditable) return String(el.textContent || "");
    // A wrapper or a drawn box: the typing box inside it.
    const inner = el.querySelector?.('input:not([type="hidden"]):not([type="password"]):not([type="checkbox"]):not([type="radio"]), textarea, [contenteditable="true"]');
    if (inner) return typeof inner.value === "string" ? inner.value : String(inner.textContent || "");
  } catch {
    /* a detached or foreign element: nothing to read */
  }
  return "";
}

/** A box that holds a Social Security number right now. */
function holdsSsn(field) {
  const v = heldValue(field);
  return !!v && v.length <= 20000 && isSsnValue(v, field.question, field.hints?.placeholder);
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
