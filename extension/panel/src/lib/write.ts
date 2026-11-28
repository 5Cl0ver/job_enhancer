// Who writes a document in the Write tab (spec 041). Pure: unit-tested in
// test/job-on-apply-pages-041.spec.js.

export type DocType = "cover_letter" | "resume";
export type Engine = "nvidia" | "claude" | "self";

/** The way picked until the user picks one: the free AI while it's on, else "Myself" for a letter, else My Claude. */
export function defaultEngine(engines: Engine[]): Engine {
  return engines.includes("nvidia") ? "nvidia" : engines.includes("self") ? "self" : "claude";
}

/** Who can write it: the free AI only while it's on; "Myself" for a cover letter. */
export function enginesFor(docType: DocType, aiWriting: boolean): Engine[] {
  return [...(aiWriting ? (["nvidia"] as const) : []), "claude" as const, ...(docType === "cover_letter" ? (["self"] as const) : [])];
}
