// Who writes a document in the Write tab (spec 041). Pure: unit-tested in
// test/job-on-apply-pages-041.spec.js.

export type DocType = "cover_letter" | "resume";
export type Engine = "nvidia" | "claude" | "self";

// What must not go onto a real application unseen (spec 041): a
// [placeholder], an AI's own note before or after the letter, markdown marks.
const PLACEHOLDER = /\[[^\]\n]{2,40}\]|\{\{[^}\n]{1,40}\}\}/;
const AI_START = /^((sure|certainly|of course|absolutely)[!,.].{0,80}|(here['’]?s|here is|below is)\b.*)$/i;
const AI_END = /^(let me know|i hope this helps|feel free to|would you like)\b/i;
const MARKS = /\*\*|^#{1,6}\s/m;

// Words in many company names: never proof of which company a letter is for.
const COMMON = new Set(["inc", "llc", "ltd", "corp", "corporation", "co", "company", "group", "the", "and", "of", "services", "solutions", "systems", "technologies", "technology", "labs", "health", "careers", "global", "international", "national", "remote"]);
// Accents off ("Société" = "Societe"), then words.
const fold = (s: string) => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const tokens = (s: string) => fold(s).split(/[^A-Za-z0-9]+/).filter(Boolean);
const lower = (s: string) => ` ${tokens(s).join(" ").toLowerCase()} `;
/** A company's own words: no "Inc", "LLC"…; 2-letter names only in capitals (HP, EY, 3M). */
const mainWords = (company: string) => tokens(company).filter((t) => !COMMON.has(t.toLowerCase()) && (t.length >= 3 || /^[A-Z0-9]{2}$/.test(t)));
const coreOf = (company: string) => mainWords(company).join(" ").toLowerCase();
/** A word as a whole word: a short capitals name only as it's written. */
const hasWord = (text: string, w: string) => (w.length <= 2 ? ` ${tokens(text).join(" ")} `.includes(` ${w} `) : lower(text).includes(` ${w.toLowerCase()} `));
/** A word written as a name: with its capital, or in capitals ("Target", "TARGET", never "target"). */
const asName = (text: string, w: string) => {
  if (w.length <= 2) return hasWord(text, w);
  const cap = w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
  return tokens(text).some((t) => t === cap || t === w || t === w.toUpperCase());
};
/**
 * This job's company is named: its first own word, written as a name, is
 * enough ("Northwind" for Northwind Labs Holdings; never "general" in prose
 * for General Gadgetry).
 */
const namesThis = (text: string, company: string) => {
  const first = mainWords(company)[0];
  return !!first && asName(text, first);
};
/**
 * Another company is surely named: all its own words, in order; a one-word
 * name only written with its capital ("Target", never "target role").
 */
const namesOther = (text: string, company: string) => {
  const own = mainWords(company);
  if (!own.length) return false;
  if (own.length > 1) return lower(text).includes(` ${own.join(" ").toLowerCase()} `);
  return asName(text, own[0]);
};

/**
 * Why a letter shouldn't be saved as it is (empty: fine). `company`: the
 * job's; `others`: the other saved jobs' — a letter that names one of them
 * and not this job's company was likely written for that one (spec 041).
 */
export function letterProblems(text: string, ctx: { company?: string; others?: string[] } = {}): string[] {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const out: string[] = [];
  const ph = PLACEHOLDER.exec(text);
  if (ph) out.push(`It still has a placeholder: ${ph[0]}.`);
  if (lines[0] && AI_START.test(lines[0])) out.push("Its first line is a note from the AI, not the letter.");
  if (lines.length > 1 && AI_END.test(lines[lines.length - 1])) out.push("Its last line is a note from the AI, not the letter.");
  if (MARKS.test(text)) out.push("It has ** or # marks that would show in the letter.");
  const mine = coreOf(ctx.company || "");
  if (mine && !namesThis(text, ctx.company || "")) {
    const other = (ctx.others || []).find((c) => {
      const core = coreOf(c);
      return core && core !== mine && !` ${mine} `.includes(` ${core} `) && namesOther(text, c);
    });
    const plain = (c: string) => c.trim().replace(/\.+$/, "");
    if (other) out.push(`This letter mentions ${plain(other)}, not ${plain(ctx.company || "")}.`);
  }
  return out;
}

/** The way picked until the user picks one: the free AI while it's on, else "Myself" for a letter, else My Claude. */
export function defaultEngine(engines: Engine[]): Engine {
  return engines.includes("nvidia") ? "nvidia" : engines.includes("self") ? "self" : "claude";
}

/**
 * The app's job page with "Build my résumé" open (spec 047 B): a résumé for
 * the job from the user's own résumé pieces, no AI. "" without the app's address.
 */
export function buildResumeUrl(appUrl: string, jobListingId: string): string {
  if (!appUrl || !jobListingId) return "";
  return `${appUrl.replace(/\/+$/, "")}/jobs/${encodeURIComponent(jobListingId)}?build=resume`;
}

/**
 * The free AI in Write (069 C): "paused" (the app's writer is off for
 * everyone: not shown), "locked" (on, but this person's Smart boost is off:
 * shown turned off, with how to turn it on) or "ready". Unknown (null) is
 * never ready.
 */
export type FreeAi = "paused" | "locked" | "ready";
export function freeAiState(opts: { aiWriting?: boolean; smartBoost?: boolean } | null | undefined): FreeAi {
  if (opts?.aiWriting !== true) return "paused";
  return opts.smartBoost === true ? "ready" : "locked";
}

/** What Write says under a locked free AI, with a link to the app's Smart boost page. */
export const BOOST_OFF = "Turn on Smart boost in the app to use this.";
/** The server's refusal while Smart boost is off (ai.py generate). */
export const BOOST_REFUSED = /turn on smart boost/i;

/** The app's Smart boost page (Me › Smart boost). "" without the app's address. */
export function boostUrl(appUrl: string): string {
  return appUrl ? `${appUrl.replace(/\/+$/, "")}/me/boost` : "";
}

/** Who can write it: the free AI only while it's on; "Myself" for a cover letter. */
export function enginesFor(docType: DocType, aiWriting: boolean): Engine[] {
  return [...(aiWriting ? (["nvidia"] as const) : []), "claude" as const, ...(docType === "cover_letter" ? (["self"] as const) : [])];
}
