// Spec 087 T209: what the page says about a box, sent with its words.
import { describe, expect, it } from "vitest";
import { autocompleteOf, boxContext, cleanNeighbours, rowOf } from "../src/autofill/boxContext.js";
import { rowFor } from "../src/autofill/answerOnce.js";

describe("boxContext (087 T209)", () => {
  it("reads the section heading and a repeated block's row", () => {
    expect(rowOf("Work Experience 2")).toBe(2);
    expect(rowOf("Education (1)")).toBe(1);
    expect(rowOf("Employment history #3")).toBe(3);
    expect(rowOf("Voluntary disclosures")).toBeNull();
    expect(rowOf("Experience")).toBeNull();
    const c = boxContext({ hints: { section: "Work Experience 2" } });
    expect(c).toMatchObject({ section: "Work Experience 2", row: 2, repeatable: true });
    expect(boxContext({ hints: { section: "My information" } }).repeatable).toBe(false);
  });

  it("keeps the autocomplete token that names the box", () => {
    expect(autocompleteOf("given-name")).toBe("given-name");
    expect(autocompleteOf("section-apply shipping tel")).toBe("tel");
    expect(autocompleteOf("on")).toBe("");
    expect(autocompleteOf("off")).toBe("");
    expect(autocompleteOf("")).toBe("");
  });

  it("flags a dial-code picker (+1 choices, or a code beside a phone box)", () => {
    expect(boxContext({ options: ["United States +1", "Canada +1"] }).dial).toBe(true);
    expect(boxContext({ hints: { dialCode: "+1" } }).dial).toBe(true);
    expect(boxContext({ options: ["United States", "Canada"] }).dial).toBe(false);
  });

  it("sends neighbour labels only when they hold no value", () => {
    expect(cleanNeighbours(["Phone", "jane@x.example", "555 0100", "https://site.example", "resume_final.pdf", "Email", "Phone"])).toEqual(["Phone", "Email"]);
    expect(cleanNeighbours(["A", "B", "C", "D", "E"])).toHaveLength(4);
    expect(cleanNeighbours([{ question: "Country" }])).toEqual(["Country"]);
  });

  it("never carries a value", () => {
    const f = { question: "Phone", kind: "text", hints: { section: "Contact", autocomplete: "tel" }, value: "555-0100", el: {} };
    const c = boxContext(f, { neighbours: ["Email", "555-0100"] });
    expect(JSON.stringify(c)).not.toContain("555");
    expect(Object.keys(c).sort()).toEqual(["autocomplete", "dial", "hidden", "neighbours", "repeatable", "row", "section"]);
  });

  it("rides on the answer-once row", () => {
    const row = rowFor({ id: "f1", question: "Country", kind: "select", hints: { section: "Contact", autocomplete: "country" } }, ["United States +1"], ["Phone"]);
    expect(row.ctx).toMatchObject({ autocomplete: "country", dial: true, neighbours: ["Phone"], repeatable: false });
  });
});

// ── 091 FR-103: a résumé entry's own boxes never go to answer once ─────────
import { entryLabel, inEntry } from "../src/autofill/boxContext.js";

describe("091: résumé entry boxes", () => {
  it("knows an entry's own labels, and a question about the person is not one", () => {
    for (const t of ["Title", "Job title", "Job Title*", "Position", "Role", "Position/Title", "Company", "Company name", "Employer", "Present", "Start", "Start date", "To", "Description", "Experience", "School", "Degree", "I currently work here"]) expect(entryLabel(t), t).toBe(true);
    for (const t of ["Current company", "Desired salary", "Location", "Company website", "Why this role?", "How did you hear about this position?"]) expect(entryLabel(t), t).toBe(false);
  });

  it("a Title under an un-numbered Experience heading is the entry's (SBT Global's card)", () => {
    expect(inEntry("Title", "Experience", [])).toBe(true);
    expect(boxContext({ question: "Title", hints: { section: "Experience" } }).repeatable).toBe(true);
    expect(boxContext({ question: "Position", hints: { section: "Work history" } }).repeatable).toBe(true);
  });

  it("with no heading, a neighbour that is an entry label says so", () => {
    expect(boxContext({ question: "Title", hints: {} }, { neighbours: ["Company", "Start date"] }).repeatable).toBe(true);
    expect(boxContext({ question: "Start date", hints: {} }, { neighbours: ["Email", "Phone"] }).repeatable).toBe(false);
  });

  it("a question about the person under Experience still goes", () => {
    expect(boxContext({ question: "How many years of IT support experience do you have?", hints: { section: "Experience" } }).repeatable).toBe(false);
    expect(boxContext({ question: "Current company", hints: { section: "Experience" } }).repeatable).toBe(false);
  });
});
