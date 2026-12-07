// "Have you worked here before?" answered from the job history (spec 034).
// PURE (no DOM): unit-tested in test/workday-034.spec.js.
//
// The company is the one the question names ("…employed by Northwind
// Labs?"), else the one the application is for (the saved job linked to the
// page, the Workday job's company, the Workday site's own name). Not in the
// job history → No; in it → Yes; no company or no job history → left for
// the user, as before.
import { cleanQuestion } from "./question.js";

// Words a company's name ends with that don't tell two companies apart.
const SUFFIXES = new Set([
  "inc", "incorporated", "corp", "corporation", "co", "company", "llc", "ltd", "limited",
  "plc", "gmbh", "lp", "llp", "ag", "sa", "bv", "pty", "group", "holdings",
]);

/** A company's name, compared loosely: lower case, no punctuation, no "Inc"/"Corp"… on the end. */
export function companyCore(name) {
  const words = String(name || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  while (words.length > 1 && SUFFIXES.has(words[words.length - 1])) words.pop();
  return words.join(" ");
}

const flat = (s) => s.replace(/ /g, "");

/**
 * Are these the same company? Whole names, compared loosely: "Cascadia" =
 * "Cascadia Corporation", "acmecorp" (a Workday site's name) = "Acme Corp",
 * "Northwind" = "Northwind Labs". Never by a word inside another name:
 * "Apple" is not "Pineapple Labs", "Nova" is not "Novaline Systems".
 */
export function sameCompany(a, b) {
  const ca = companyCore(a);
  const cb = companyCore(b);
  if (!ca || !cb) return false;
  if (ca === cb || flat(ca) === flat(cb)) return true;
  // A Workday site's name is the company squashed together ("acmecorp").
  const fullA = flat(String(a || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ""));
  const fullB = flat(String(b || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ""));
  if (fullA === flat(cb) || fullB === flat(ca) || fullA === fullB) return true;
  // One whole name starting the other: "northwind" / "northwind labs".
  const [short, long] = ca.length <= cb.length ? [ca, cb] : [cb, ca];
  return short.length >= 3 && long.startsWith(`${short} `);
}

// Self-employed or freelance work isn't any company's.
const SELF = /\bself[\s-]?employed\b|\bfreelanc|\bindependent (contractor|consultant)\b|^(contract|contractor|consulting|various|n\/?a|none)$/i;

/** Is this company in the user's job history? */
export function inHistory(company, history) {
  return (history?.work || []).some((w) => w?.company && !SELF.test(String(w.company).trim()) && sameCompany(w.company, company));
}

// "Previously / ever / before / former … employed / worked / contractor".
const FORMER =
  /\b(previously|formerly|ever|before|in the past|prior)\b[^?]*\b(employed|worked|work|contractor|contracted|intern(?:ed)?)\b|\b(employed|worked|contractor|intern(?:ed)?)\b[^?]*\b(previously|formerly|before|in the past|prior)\b|\bformer (employee|contractor|intern|worker|team member|staff)\b|\b(former|previous|past) [A-Z][\w&.'’-]*(\s+[A-Z][\w&.'’-]*){0,3} (employee|contractor|intern|team member)\b|\bcurrent or former\b/i;
// About someone else, or about applying (not working) there.
// (Spec 057 review: someone in the household, a firing, a time window, a
// "never", a stint only as a contractor or intern: never from the résumé.)
const NOT_WORK =
  /\brelatives?\b|\bfamily\b|\bfriends?\b|\bspouse\b|\bhusband\b|\bwife\b|\bpartner\b|\bhousehold\b|\banyone\b|\bsomeone\b|\bknow anyone\b|\breferr|\bapplied\b|\binterviewed\b|\bdifferent name\b|\bother name\b|\bgovernment\b|\bmilitary\b|\bterminat\w*|\bfired\b|\bresign\w*|\bdismiss\w*|\blast \d+|\bpast \d+|\bwithin\b|\bnever\b|\bnot\b|n['’]t\b|(?<!\bincluding\s|\bor\s)\bas an? (contractor|consultant|intern|temp\w*|freelancer|vendor)\b/i;
// "us", "this company", "here": the company the application is for.
const THIS_COMPANY = /^(us|this (company|organi[sz]ation|employer|firm|business)|our (company|organi[sz]ation|firm|business)|the company)\b/i;
// A company's name as written: capitalized words, "of"/"and"/"&" between them.
const NAME = /^([A-Z0-9][\w&.'’-]*(?:\s+(?:(?:of|and|&|the|de)\s+)?[A-Z0-9][\w&.'’-]*)*)/;
// Employment wording with the company right after it (spec 034 review):
// "employed by", "employee of", "worked for / at", "been a contractor for",
// "interned at". Never "worked with" (a tool: "worked with Python").
const EMPLOYED_BY =
  /\b(?:employed\s+by|employee\s+of|(?:worked|work|working)\s+(?:for|at)|contractor\s+(?:for|at|with)|contracted\s+(?:for|at|with|by)|intern(?:ed)?\s+(?:for|at))\s+(.+)$/i;
// Working here, said plainly.
const HERE = /\b(?:worked|work|employed|been)\s+(?:here|for us)\b|\bwith us\b|\b(?:for|at|by)\s+(?:this|our)\s+(?:company|organi[sz]ation|employer|firm)\b/i;
// More than one company, or a company's family: not a yes/no about one name.
const NOT_ONE = /,|\bor\b|\band\b|subsidiar|affiliat|\bparent\b|\bany of its\b|\bcompetitor/i;

/**
 * Is this a "have you worked for this company before?" question, and which
 * company does it ask about? `{company}`: a name it says itself; `{ours:
 * true}`: "us", "this company", "here" (the application's company). Null:
 * not that question — a tool ("worked with Python"), a list of companies,
 * "any of its subsidiaries", a kind of place ("a government agency").
 */
export function formerEmployerQuestion(question) {
  const q = cleanQuestion(question);
  if (!q || !FORMER.test(q) || NOT_WORK.test(q)) return null;
  // "…for us, including as a contractor?" is still one company; "…here, or
  // at any of our affiliates?" isn't.
  if (HERE.test(q)) return /\bor\b|subsidiar|affiliat|\bparent\b|any of (its|our)|competitor/i.test(q.replace(/\bcurrent or former\b/i, "")) ? null : { ours: true };
  // "Are you a former Northwind employee?"
  const named = /\b(?:former|previous|past) ([A-Z][\w&.'’-]*(?:\s+[A-Z][\w&.'’-]*){0,3}) (?:employee|contractor|intern|team member)\b/.exec(q);
  if (named && !STOP_FIRST.has(named[1].split(/\s+/)[0].toLowerCase())) return { company: named[1] };
  // "Have you ever been a Northwind employee or contractor?" (spec 057).
  const been = /\b(?:been|are you|were you) (?:an? )?([A-Z][\w&.'’-]*(?:\s+[A-Z][\w&.'’-]*){0,3}) (?:employee|contractor|intern|team member)s?\b/.exec(q);
  if (been && !STOP_FIRST.has(been[1].split(/\s+/)[0].toLowerCase())) return { company: been[1] };
  const m = EMPLOYED_BY.exec(q);
  if (!m) return null;
  let { target, family } = companyPart(m[1]);
  if (THIS_COMPANY.test(target)) return { ours: true };
  // "…an Acme company": one of that company's group (spec 057).
  if (ARTICLE_NAME.test(target)) {
    target = target.replace(ARTICLE_NAME, "");
    const kind = GROUP_WORD.exec(target);
    if (kind) {
      target = target.slice(0, kind.index).trim();
      family = true;
    }
  }
  if (NOT_ONE.test(target)) return null;
  // A kind of place or role, not a company: "Level 3 support", "Tier 1 Help
  // Desk", "Big 4 accounting firms", "Remote companies" (spec 034 review).
  if (/\d|\b(tier|level)\b/i.test(target)) return null;
  if (KIND_OF_PLACE.test(target)) return null;
  const name = NAME.exec(target)?.[1]?.replace(/[.,'’]+$/, "").trim();
  if (!name || STOP_FIRST.has(name.split(/\s+/)[0].toLowerCase())) return null;
  return { company: name, ...(family ? { family: true } : {}) };
}

// "…or any of its subsidiaries", "…or an Acme subsidiary", "…and its affiliates".
const FAMILY =
  /\s*,?\s*\b(?:or|and|including)\s+(?:any\s+(?:of\s+)?(?:its|their)\s+|its\s+|their\s+|one of its\s+|an?\s+(?:[A-Z][\w&.'’-]*\s+){0,3})?(?:subsidiar(?:y|ies)|affiliat(?:e|es|ed (?:companies|entities))|related (?:companies|entities)|parent(?: company)?|sister compan(?:y|ies))\b.*$/i;
const ARTICLE_NAME = /^(?:an?|the)\s+(?=[A-Z])/;
const GROUP_WORD = /\s+(?:company|subsidiary|affiliate|business|entity|group company)\b.*$/i;

/**
 * The company part of "…employed by <this>" (spec 057): the second verb's
 * company ("worked at or consulted for Northwind"), without "before", ", as an
 * employee or contractor" or a family clause ("or any of its subsidiaries",
 * which makes `family`: the company and its group).
 * @returns {{target: string, family: boolean}}
 */
function companyPart(text) {
  let t = String(text || "").replace(/\?.*$/, "");
  t = t.replace(/^or\s+(?:have\s+you\s+)?(?:consulted|contracted|worked|interned|been employed)\s+(?:for|at|with|by)\s+/i, "");
  // "Northwind or consulted for Northwind": one company, asked twice.
  const twice = /^(.+?)\s+or\s+(?:consulted|contracted|worked|interned|been employed)\s+(?:for|at|with|by)\s+(.+)$/i.exec(t);
  if (twice && twice[1].trim().toLowerCase() === twice[2].trim().toLowerCase()) t = twice[1];
  t = t.replace(/[,;]\s*(?:as|including|either|whether|directly|in any capacity)\b.*$/i, "");
  t = t.replace(/\s+(?:as an? |in any capacity|at any time).*$/i, "");
  let family = false;
  if (FAMILY.test(t)) {
    t = t.replace(FAMILY, "");
    family = true;
  }
  t = t.replace(/[,\s]+(?:before|previously|in the past)\s*$/i, "").trim();
  return { target: t, family };
}

// Words after a name that make it a kind of place or job, not a company.
const KIND_OF_PLACE = /\b(support|desk|teams?|firms?|compan(y|ies)|roles?|positions?|environments?|startups?|agenc(y|ies)|industr(y|ies)|sectors?|settings?|shifts?|departments?|organi[sz]ations|businesses|projects?)\b/i;
// First words that start a description, not a company's name.
const STOP_FIRST = new Set([
  "a", "an", "any", "the", "some", "all", "other", "another", "several", "multiple", "various", "previous", "prior",
  "remote", "big", "small", "large", "local", "global", "fortune", "night", "day", "public", "private", "startup", "startups",
  "government", "federal", "state", "nonprofit", "non-profit", "retail", "corporate", "help", "tier", "level",
]);

/**
 * "Yes" / "No" for a former-employer question, from the job history; null
 * when it isn't one, the company can't be worked out, or there's no history.
 * @param {string} question
 * @param {{company?: string, history?: {work?: Array<{company?: string}>}}} copy
 */
export function formerEmployerAnswer(question, copy) {
  const asks = formerEmployerQuestion(question);
  if (!asks) return null;
  const company = asks.company || (asks.ours ? copy?.company : "") || "";
  if (!companyCore(company) || !copy?.history?.work?.length) return null;
  return inHistory(company, copy.history) ? "Yes" : "No";
}
