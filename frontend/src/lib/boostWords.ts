/**
 * Titles and Smart boost you can find (spec 050 F): the pure parts.
 *
 *   titleReason      why there are no "Titles you'd be good at", plainly,
 *                    with where to fix it
 *   aiTitleReason    why Smart boost added no titles (only the ones worth
 *                    saying; a failure stays quiet)
 *   lookIds/lookText which results a "Second look" asks about, and what to
 *                    say after
 *   questionKey      an application question's key in your saved answers
 *                    (the same as Job Catcher's and the server's)
 *   isAppQuestion    does the Ask bar's text read like an application
 *                    question ("Why do you want to work here?")
 *   savedFor         your saved answers that fit a question
 *   newBotLink       a new bot with picked titles filled in (and back)
 *
 * No AI here: everything works with Smart boost off.
 */
import { ME } from "@/lib/me";

/** Where your résumé and its pieces are. */
export const RESUME_PIECES = `${ME.resumeSkills}#pieces`;
/** Where Smart boost is switched on. */
export const MY_AI = `${ME.boost}#boost`;

export interface ReasonLine {
  text: string;
  link: { to: string; label: string };
}

/** Why there are no title ideas, or null when there are some. */
export function titleReason(
  reason: string | null | undefined,
  hasResume: boolean,
): ReasonLine | null {
  if (!reason && hasResume) return null;
  if (!hasResume || reason === "no_resume")
    return {
      text: "Add your résumé and you'll get title ideas here.",
      link: { to: ME.resumes, label: "Add résumé" },
    };
  if (reason === "no_titles")
    return {
      text: "I couldn't read job titles from your main résumé — check Résumé pieces.",
      link: { to: RESUME_PIECES, label: "Check Résumé pieces" },
    };
  return {
    text: "Your résumé's titles didn't lead to other titles to suggest. Add skills you have and look again.",
    link: { to: `${ME.resumeSkills}#skills`, label: "Add skills" },
  };
}

/** Why Smart boost added no titles, worth saying; null stays quiet. */
export function aiTitleReason(
  reason: string | null | undefined,
): string | null {
  if (reason === "nothing_read")
    return "Smart boost had nothing to read: no job titles or skills from your résumé yet.";
  if (reason === "none_new") return "Smart boost found no titles beyond these.";
  return null;
}

/** The most a Second look asks about in one press (the server's cap too). */
export const MAX_LOOKS = 5;
/** How far under its bar a result still gets a look (the server's
 * POSSIBLE_GAP): further down is a long shot, never looked at. */
const POSSIBLE_GAP = 2;

/** The results a Second look asks about: the top ones on screen without a
 * note yet that the server would look at (never long shots), top first. */
export function lookIds(
  items: {
    id: string;
    band?: string;
    ai_note?: string | null;
    fit?: number;
    min_fit?: number | null;
  }[],
  max = MAX_LOOKS,
): string[] {
  return items
    .filter((i) => {
      if (i.band === "long_shot" || i.ai_note) return false;
      if (i.fit == null) return true;
      return i.fit >= Math.max(1, (i.min_fit ?? 6) - POSSIBLE_GAP);
    })
    .slice(0, max)
    .map((i) => i.id);
}

/** What to say after a Second look. */
export function lookText(out: {
  available: boolean;
  noted: number;
  reason: string | null;
}): {
  ok: boolean;
  text: string;
} {
  if (out.reason === "off")
    return { ok: false, text: "Turn on Smart boost in Me → Smart boost first." };
  if (out.reason === "all_noted")
    return {
      ok: true,
      text: "Nothing left to look at: the top results already have a second look.",
    };
  if (!out.available || out.noted === 0)
    return {
      ok: false,
      text: "No second look right now (today's limit, or the AI didn't answer). Try later.",
    };
  if (out.reason === "more")
    return { ok: true, text: `Did ${out.noted} — press again for more.` };
  const n = `${out.noted} job${out.noted === 1 ? "" : "s"}`;
  if (out.reason === "unavailable")
    return {
      ok: true,
      text: `Second look on ${n}. The rest can wait for tomorrow's limit.`,
    };
  return { ok: true, text: `Second look on ${n}. Open one to read "AI says".` };
}

/** A question's key, exactly as Job Catcher and the server make it
 * (apply_learn.normalize). */
export function questionKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/\(required\)|\(optional\)|required|optional/g, " ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 255);
}

const QUESTION_STARTS =
  /^(why (do|did|would|are) you|why (this|our|us)\b|tell (me|us) about|what('?s| is| are| was) your (greatest|biggest|main|best)|what (makes|interests|excites|motivates) you|describe (a time|yourself|your)|how (would|do) you (handle|describe|deal)|where do you see yourself|what can you (bring|offer)|give an example)/;

/** Asked of you ("Are you willing to travel?"), not by you ("Can I…",
 * "my bots"). */
const TO_YOU = /\byou(r|rs|rself)?\b/;
const BY_ME = /\b(i|i'm|i've|me|my|mine)\b/;

/** Does it read like an application question? A known opener ("Why do you
 * want…", "Tell me about…", "What's your greatest…"), or a question asked
 * of you with no I or my in it. The Ask bar checks its own commands first. */
export function isAppQuestion(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/[‘’]/g, "'");
  if (t.split(/\s+/).length < 3) return false;
  if (QUESTION_STARTS.test(t)) return true;
  return t.endsWith("?") && TO_YOU.test(t) && !BY_ME.test(t);
}

const SMALL = new Set([
  "a",
  "an",
  "the",
  "you",
  "your",
  "do",
  "to",
  "for",
  "of",
  "in",
  "at",
  "is",
  "are",
  "and",
  "or",
  "this",
  "that",
  "with",
  "what",
  "why",
  "how",
  "me",
  "us",
  "our",
  "we",
  "i",
  "my",
  "about",
  "here",
]);

function meaningful(key: string): Set<string> {
  return new Set(key.split(" ").filter((w) => w.length > 2 && !SMALL.has(w)));
}

/** Your saved answers that fit the question: the same key first, then the
 * ones sharing most of its words. */
export function savedFor<
  T extends { question_key: string; question_text: string; answer: string },
>(question: string, answers: T[], limit = 3): T[] {
  const key = questionKey(question);
  if (!key) return [];
  const want = meaningful(key);
  const scored: { a: T; s: number }[] = [];
  for (const a of answers) {
    if (!a.answer?.trim()) continue;
    if (a.question_key === key) {
      scored.push({ a, s: 2 });
      continue;
    }
    if (!want.size) continue;
    const have = meaningful(questionKey(a.question_text || a.question_key));
    const shared = [...want].filter((w) => have.has(w)).length;
    const s = shared / Math.max(want.size, have.size || 1);
    if (shared >= 2 && s >= 0.5) scored.push({ a, s });
  }
  return scored
    .sort((x, y) => y.s - x.s)
    .slice(0, limit)
    .map((x) => x.a);
}

/** The most titles a bot keeps (the server's limit). */
export const BOT_TITLES = 30;

/** A new bot with these titles filled in. */
export function newBotLink(titles: string[]): string {
  return titles.length
    ? `/bots/new?titles=${encodeURIComponent(titles.join("|"))}`
    : "/bots/new";
}

/** The titles a "?titles=" link carries (newBotLink's), cleaned. */
export function titlesFromLink(value: string | null): string[] {
  if (!value) return [];
  const seen = new Set<string>();
  return value
    .split("|")
    .map((t) => t.trim().slice(0, 120))
    .filter((t) => t && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()))
    .slice(0, BOT_TITLES);
}
