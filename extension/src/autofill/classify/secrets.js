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

/** A code the site sends (email, text, an authenticator app). */
const CODE =
  /one[\s-]?time[\s-]?(pass(word|code)?|code|pin|token)|\botp\b|\bpasscode\b|\b(verification|verify|confirmation|security|authenti(cation|cator)|access|log[\s-]?in|sign[\s-]?in|2fa|mfa|two[\s-]?factor|6[\s-]?digit)[\s-]+code\b|\bcode (we|that was|was)? ?sent\b|\bsent (you )?a code\b|\benter (the |your )?code\b/i;
/** A password (any box that says so). */
const PASSWORD = /\bpass[\s-]?word\b|\bpasswd\b|\bpwd\b/i;
/** Other private secrets: a PIN, a security question's answer, a card, an SSN. */
const PRIVATE =
  /\bpin\b(?![\s-]?code)|\bpin[\s-]?number\b|security (question|answer)|secret (question|answer)|mother'?\s?s maiden|card number|credit card|debit card|\bcvv2?\b|\bcvc\b|card (security|verification) (code|value|number)|social security|\bssn\b|social insurance|\bsin\b/i;

/** Any of them, in some words (a question the app or Claude would see). */
export const SECRET = new RegExp(`${CODE.source}|${PASSWORD.source}|${PRIVATE.source}`, "i");

/** Words in a name or id ("otpInput", "verification_code", "pin-1"). */
const NAME_CODE = /\botp\b|one ?time|verif\w* ?code|pass ?code|\b2fa\b|\bmfa\b|auth\w* ?code|security ?code|\bpin\b(?! ?code)|\bpass ?word\b|\bpwd\b|\bssn\b|\bcvv\b|\bcvc\b|card ?number/i;
/** A short code box's own words: "Code", "Enter code", digits, nothing. */
const CODEISH = /\bcode\b|^\W*\d{4,8}\W*$|^[\W_]*$/i;

// Boxes the user types in; a list or a tick box is never a secret.
const TYPED = new Set(["text", "textarea", "editable", "unknown", ""]);

/**
 * What kind of secret some words ask for: "code", "password", "private", or "".
 * @param {string} text  a question, a label, a stored answer's question
 */
export function secretKind(text) {
  const t = String(text || "");
  if (!t) return "";
  // A card's code is the card's, not one the site sent.
  if (PRIVATE.test(t)) return "private";
  if (CODE.test(t)) return "code";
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
 * A remembered answer that is a secret (by its question): never filled,
 * never offered, never sent. Keys look like "question", "site|question",
 * "essay|question" or "@kind".
 * @param {{question_key?: string, question_text?: string}} a
 */
export function secretAnswer(a) {
  if (!a) return false;
  const key = String(a.question_key || "").replace(/^[^|]*\|/, "");
  return !!(secretKind(a.question_text) || secretKind(key));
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
