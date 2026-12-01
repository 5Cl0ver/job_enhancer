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
export const RESUME_PIECES = ME.resumes;
/** Where Smart boost is switched on. */
export const MY_AI = `${ME.ai}#boost`;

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
      link: { to: RESUME_PIECES, label: "Add résumé" },
    };
  if (reason === "no_titles")
    return {
      text: "I couldn't read job titles from your main résumé — check Résumé pieces.",
      link: { to: RESUME_PIECES, label: "Check Résumé pieces" },
    };
  return {
    text: "Your résumé's titles didn't lead to other titles to suggest. Add skills you have and look again.",
    link: { to: `${ME.resumes}#skills`, label: "Add skills" },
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
export const MAX_LOOKS = 10;

/** The results a Second look asks about: the top ones on screen without a
 * note yet, never long shots, top first. */
export function lookIds(
  items: { id: string; band?: string; ai_note?: string | null }[],
  max = MAX_LOOKS,
): string[] {
  return items
    .filter((i) => i.band !== "long_shot" && !i.ai_note)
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
    return { ok: false, text: "Turn on Smart boost in Me → My AI first." };
  if (out.reason === "all_noted")
    return { ok: true, text: "These already have a second look." };
  if (!out.available || out.noted === 0)
    return {
      ok: false,
      text: "No second look right now (today's limit, or the AI didn't answer). Try later.",
    };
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

/** Does it read like an application question? A known opener, or any text
 * ending in "?" (the Ask bar checks its own commands first). */
export function isAppQuestion(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/[‘’]/g, "'");
  if (t.split(/\s+/).length < 3) return false;
  return QUESTION_STARTS.test(t) || t.endsWith("?");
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
