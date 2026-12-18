// Spec 090 FR-205 / FR-209: one AI refusal list, the same as the app's.
//
// - background/aiAnswer.js `refusedTopic` / `refusedForAi`: the shared
//   fixture specs/090-grok-097/ai-refuse-cases.json at 100% (the backend runs
//   the same file in tests/test_090_use_ai.py).
// - panel quickCards `aiAction`: no "Use AI" on "How did you hear",
//   acknowledgements (Weston's and Vercel's wordings), tick boxes, or a row
//   that already offers the user's own answer.
// Made-up wordings only.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createAiAnswer, refusedForAi, refusedTopic } from "../src/background/aiAnswer.js";
import { aiAction } from "../panel/src/lib/quickCards.ts";

const CASES = JSON.parse(readFileSync(new URL("../../specs/090-grok-097/ai-refuse-cases.json", import.meta.url), "utf8"));

describe("the shared refusal fixture (FR-205)", () => {
  it("has about 100 must-refuse and 60 must-allow wordings", () => {
    expect(CASES.refuse.length).toBeGreaterThanOrEqual(100);
    expect(CASES.allow.length).toBeGreaterThanOrEqual(60);
  });
  it.each(CASES.refuse.map((c) => [c.q, c]))("refuses %s", (_q, c) => {
    expect(refusedForAi(c.q, c.options || [])).toBe(true);
  });
  it.each(CASES.allow.map((c) => [c.q, c]))("allows %s", (_q, c) => {
    expect(refusedTopic(c.q, c.options || [])).toBe(null);
  });
});

describe("refusals name their topic (FR-206)", () => {
  it.each([
    ["What are your salary expectations?", "pay"],
    ["How did you hear about us?", "how_heard"],
    ["Please double-check all the information provided above", "acknowledgement"],
    ["Are you authorized to work in the US?", "work_rights"],
  ])("%s → %s", (q, topic) => {
    expect(refusedTopic(q)).toBe(topic);
  });
  it("a refused question never asks the app and says its topic", async () => {
    const calls = [];
    const ai = createAiAnswer({ post: async (...a) => (calls.push(a), { status: "ok" }) });
    const r = await ai.answer({ saved_job_id: "s-1" }, { question: "How did you hear about us?" });
    expect(r).toEqual({ status: "refused", topic: "how_heard" });
    expect(calls).toEqual([]);
  });
  it("the app's why and topic come through", async () => {
    const ai = createAiAnswer({ post: async () => ({ status: "ai_failed", why: "no_resume_text" }) });
    const r = await ai.answer({ saved_job_id: "s-1" }, { question: "Headline" });
    expect(r.status).toBe("ai_failed");
    expect(r.why).toBe("no_resume_text");
  });
});

const row = (over) => ({ id: "q", frameId: 0, label: "Headline", kind: "text", reason: "unknown", options: [], personal: false, ...over });

describe("Use AI is hidden where it can't help (FR-209)", () => {
  it("is offered on an everyday question", () => {
    expect(aiAction(row())).toBe(true);
    expect(aiAction(row({ label: "Let the company know about your interest", kind: "textarea" }))).toBe(true);
  });
  it.each([
    ["Weston's how-heard list", row({ label: "How did you hear about us?", kind: "select", options: ["Job board", "Company Website", "Social media"] })],
    ["Vercel's acknowledgement", row({ label: "Please double-check all the information provided above", kind: "text" })],
    ["a tick box", row({ label: "Remote", kind: "checkbox" })],
    ["a row with a saved answer", row({ saved: "4 days" })],
    ["a row with the user's kept answer", row({ hint: { how: "kept", answer: "4" } })],
  ])("not on %s", (_name, need) => {
    expect(aiAction(need)).toBe(false);
  });
});
