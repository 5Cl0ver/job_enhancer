// @vitest-environment happy-dom
// Spec 091, Prove run: a live page never used before asked "How did you hear
// about us?" and, under it, "If you selected Other please tell us how you
// learned about this job." The second box is only for someone who picked
// Other: it was filled with the profile's usual source. Made-up applicant.
import { describe, expect, it } from "vitest";
import { questionKind } from "../src/autofill/classify/kinds.js";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { resolve } from "../src/autofill/resolve.js";

const values = profileValues({ first_name: "Wren", last_name: "Calloway", how_heard: "Company website" }, "wren@example.com", new Date("2026-12-25T12:00:00"));
const box = (question, kind = "text", options = []) => ({ id: "b", key: question.toLowerCase(), question, kind, options, hints: {} });
const copy = { values, answers: [], taught: [] };

const FOLLOW_UPS = [
  "If you selected Other please tell us how you learned about this job.",
  "If other, please specify how you heard about us",
  "If you answered 'Other' above, where did you hear about this role?",
  "If referral or other, please tell us how you found this job",
  "If you chose Job Board, which one? (How did you hear about us)",
];

describe("a box only for those who picked Other is not 'How did you hear'", () => {
  it.each(FOLLOW_UPS)("%s: not the how-heard kind", (q) => {
    expect(questionKind(q, "text")).toBe("");
  });

  it.each(FOLLOW_UPS)("%s: never filled or offered from the profile's usual source", (q) => {
    const d = resolve(box(q), copy);
    expect(d.values).toBeUndefined();
    expect(d.offer).toBeUndefined();
    expect(d.hint).toBeUndefined();
  });

  it("the question itself is still how-heard", () => {
    expect(questionKind("How did you hear about us?", "select")).toBe("how_heard");
    expect(questionKind("Please tell us how you learned about this job.", "text")).toBe("how_heard");
    expect(resolve(box("How did you hear about this job?"), copy).values).toEqual(["Company website"]);
  });
});
