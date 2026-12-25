// Spec 091, Prove run 3 (fresh live pages): "What is your desired total
// compensation?" and "What is your expected total base pay compensation for
// your next role" were bare new questions though the profile keeps the pay
// the user wants: they are the desired-pay question (its card, never a fill
// by itself where the job's pay isn't known). A range's one end, the pay the
// user has now, and a bare "Salary Range" are not. Made-up applicant.
import { describe, expect, it } from "vitest";
import { profileKeyFor, profileValues } from "../src/autofill/classify/profileKeys.js";
import { resolve } from "../src/autofill/resolve.js";

const values = profileValues({ first_name: "Wren", last_name: "Calloway", desired_salary: 75000 }, "wren@example.com", new Date("2026-12-25T12:00:00"));
const box = (question) => ({ id: "b", key: question.toLowerCase(), question, kind: "text", options: [], hints: {} });

describe("the pay you want, in a site's own words", () => {
  it.each([
    "What is your desired total compensation?",
    "What is your expected total base pay compensation for your next role. Please do not disclose current or past compensation.",
    "Desired annual base salary",
    "Target total cash compensation",
    "Expected gross annual salary",
  ])("%s: the desired-pay question, offered and never filled by itself", (q) => {
    expect(profileKeyFor(box(q))).toBe("desired_salary");
    const d = resolve(box(q), { values, answers: [], taught: [] });
    expect(d.values).toBeUndefined();
    expect(d.offer).toBe("75000");
  });

  it.each([
    "What is the beginning of your desired annual base salary range? (please format with no commas, i.e. $50000)",
    "What is the end of your desired annual base salary range?",
    "Salary Range",
    "What is your current total compensation?",
    "Desired total compensation range minimum",
  ])("%s: not it", (q) => {
    expect(profileKeyFor(box(q))).not.toBe("desired_salary");
  });
});
