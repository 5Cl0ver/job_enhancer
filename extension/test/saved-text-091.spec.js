// @vitest-environment happy-dom
// Spec 091 FR-109 (T109): text written for one employer is never offered at
// another. A cover letter or a "why us" essay saved before shows no "Use
// saved answer" here; an essay about the person still does. Made-up data.
import { describe, expect, it, vi } from "vitest";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { answerKey } from "../src/autofill/classify/answers.js";
import { ONE_APPLICATION, createSession } from "../src/autofill/session.js";

const parse = (html) => new DOMParser().parseFromString(html, "text/html");
const LETTER = "Dear Northwind team, I would love to join Northwind because…";

async function needFor(label) {
  const doc = parse(`<form><label for="t">${label}</label><textarea id="t"></textarea></form>`);
  const session = createSession({ doc, send: vi.fn(async () => ({})), visible: () => true, userEdited: () => false });
  const field = session.scan().find((f) => f.el.id === "t");
  const copy = {
    values: profileValues({ first_name: "Wren" }, "wren@example.com", new Date("2026-12-24T12:00:00")),
    answers: [{ question_key: answerKey("essay", "", field.key), question_text: label, answer: LETTER }],
    taught: [],
  };
  await session.fillKnown(copy);
  return { doc, need: session.report().need_you.find((n) => n.id === field.id) };
}

describe("saved text across companies (091 FR-109)", () => {
  it.each(["Cover letter", "Why do you want to work here?", "Why are you interested in this role?", "What interests you about joining our team?"])("%s: nothing saved is offered, the box stays empty", async (label) => {
    const { doc, need } = await needFor(label);
    expect(doc.querySelector("#t").value).toBe("");
    expect(need?.saved).toBeUndefined();
    expect(JSON.stringify(need || {})).not.toContain("Northwind");
  });

  it("an essay about the person is still offered (never filled)", async () => {
    const { doc, need } = await needFor("Tell us about a project you are proud of");
    expect(doc.querySelector("#t").value).toBe("");
    expect(need?.saved).toBe(LETTER);
  });

  it("the wordings that belong to one application", () => {
    for (const q of ["Cover Letter", "Motivation letter", "Why us?", "Why this company?", "Why are you interested in working at Larkspur?", "What excites you about this opportunity?"]) expect(ONE_APPLICATION.test(q), q).toBe(true);
    for (const q of ["Describe your experience with Python", "Tell us about yourself", "What is your greatest strength?"]) expect(ONE_APPLICATION.test(q), q).toBe(false);
  });
});
