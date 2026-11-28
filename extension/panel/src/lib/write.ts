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

/** Why a letter shouldn't be saved as it is (empty: fine). */
export function letterProblems(text: string): string[] {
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
