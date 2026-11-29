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
const words = (s: string) => (s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** A company's name without "Inc", "LLC"…, when it says something. */
function coreOf(company: string): string {
  const w = words(company)
    .split(" ")
    .filter((x) => x && !COMMON.has(x));
  const core = w.join(" ");
  return core.length >= 3 ? core : "";
}
const names = (text: string, company: string) => {
  const core = coreOf(company);
  return !!core && ` ${words(text)} `.includes(` ${core} `);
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
  if (mine && !names(text, ctx.company || "")) {
    const other = (ctx.others || []).find((c) => {
      const core = coreOf(c);
      return core && core !== mine && !` ${mine} `.includes(` ${core} `) && names(text, c);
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

/** Who can write it: the free AI only while it's on; "Myself" for a cover letter. */
export function enginesFor(docType: DocType, aiWriting: boolean): Engine[] {
  return [...(aiWriting ? (["nvidia"] as const) : []), "claude" as const, ...(docType === "cover_letter" ? (["self"] as const) : [])];
}
