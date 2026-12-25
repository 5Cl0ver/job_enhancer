// @vitest-environment happy-dom
// "Write it for me" (spec 086 B): an essay box's AI draft in the panel.
//
// - background/essayDraft.js: the job is the one the fill was for (none:
//   "no_job", no request); refused boxes never ask; the box's limit, the
//   tapped résumé and "Try again" go with the request; the text used is kept.
// - the panel: the draft action is on an essay row and never on a pay,
//   diversity or signature box; "Write a draft" → an editable draft with its
//   count and where it came from; "Use it" fills through the frame's own
//   `useText` with origin "ai_draft" (or "ai_draft_edited"); a résumé the job
//   doesn't have needs the user's tap first.
// - the frame: `useText` marks the entry's origin; an essay row carries its
//   box's own limit.
//
// The essay boxes are cut from a real recorded Greenhouse page (Figma's
// Customer Support Specialist application, live-085), every value and
// personal detail taken out.
import { afterEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createEssayDraft, refusedQuestion } from "../src/background/essayDraft.js";
import { draftAction } from "../panel/src/lib/quickCards.ts";
import { DEFAULT_MAX, ESSAY_SAYS, EssayDraft, forgetEssaySwitch, fromLine } from "../panel/src/components/EssayDraft.tsx";
import { collectFields } from "../src/autofill/scan.js";
import { guardReason } from "../src/autofill/classify/profileKeys.js";
import { createSession } from "../src/autofill/session.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const here = dirname(fileURLToPath(import.meta.url));
const background = readFileSync(join(here, "..", "src", "background.entry.js"), "utf8");
const frame = readFileSync(join(here, "..", "src", "autofill.entry.js"), "utf8");

// Figma's two essay boxes (Greenhouse), as recorded; nothing personal in them.
const FIGMA_ESSAYS = `
<div class="field-wrapper field-wrapper--multiline"><div class="text-input-wrapper"><div class="input-wrapper input-wrapper__multi-line"><label id="question_20895265004-label" for="question_20895265004" class="label label">Why do you want to join Figma?<span aria-hidden="true">*</span></label><textarea id="question_20895265004" class="input input__multi-line" aria-label="Why do you want to join Figma?" aria-describedby="question_20895265004-description" aria-invalid="false" aria-required="true" rows="4" maxlength="2000"></textarea></div></div><div class="body body__secondary"><div id="question_20895265004-description" class="question-description"><p>Please share 3-4 sentences on why you want to join Figma</p></div></div></div>
<div class="field-wrapper field-wrapper--multiline"><div class="text-input-wrapper"><div class="input-wrapper input-wrapper__multi-line"><label id="question_20895266004-label" for="question_20895266004" class="label label">Additional Information</label><textarea id="question_20895266004" class="input input__multi-line" aria-label="Additional Information" aria-describedby="question_20895266004-description" aria-invalid="false" aria-required="false" rows="4"></textarea></div></div><div class="body body__secondary"><div id="question_20895266004-description" class="question-description"><p>Add a cover letter or anything else you'd like to share</p></div></div></div>`;
const parse = (html) => new DOMParser().parseFromString(`<!doctype html><html><body><form>${html}</form></body></html>`, "text/html");

const ESSAY = { id: "f1", frameId: 0, label: "Why do you want to join Figma?", kind: "textarea", reason: "essay", options: [], max: 2000 };

describe("which boxes get a draft", () => {
  it("an essay row gets the draft action", () => {
    expect(draftAction(ESSAY)).toBe(true);
    expect(draftAction({ ...ESSAY, label: "Tell us about a project you're proud of" })).toBe(true);
  });

  it.each([
    "Describe your salary expectations for this role",
    "Why are you interested in this role, and what pay range do you expect?",
    "Tell us how you would contribute to diversity at Figma",
    "Describe your gender identity, if you'd like to",
    "Please explain the gap in your employment history",
    "Describe any accommodations you will need",
    "Type your full name as your signature",
    "Why do you want to join? I certify the above is true and complete",
    "Will you require visa sponsorship? Tell us why.",
    // Review (086 B): a gap in other words, an attestation by typed name, "H1-B".
    "Please explain any periods of unemployment longer than 6 months",
    "Explain any time off between jobs",
    "Explain why you have been out of the workforce",
    "Tell us about your career break",
    "By typing your name below you agree to the terms above",
    "Do you require H1-B? Explain.",
  ])("never on %s", (label) => {
    expect(refusedQuestion(label)).toBe(true);
    expect(draftAction({ ...ESSAY, label })).toBe(false);
  });

  it("never on a row that isn't an essay (a no-data box, a file)", () => {
    expect(draftAction({ ...ESSAY, reason: "no_data" })).toBe(false);
    expect(draftAction({ ...ESSAY, kind: "file" })).toBe(false);
  });
});

describe("background/essayDraft.js", () => {
  const job = { saved_job_id: "job-1", job_confidence: "asked" };

  it("no job picked: no_job, and nothing is asked", async () => {
    const post = vi.fn();
    const e = createEssayDraft({ post });
    expect(await e.draft(null, { question: ESSAY.label })).toEqual({ status: "no_job" });
    expect(post).not.toHaveBeenCalled();
  });

  it("a refused box is never asked", async () => {
    const post = vi.fn();
    const e = createEssayDraft({ post });
    expect((await e.draft(job, { question: "Describe your salary expectations" })).status).toBe("refused");
    expect(post).not.toHaveBeenCalled();
  });

  it("asks for that job, with the box's limit, the tapped résumé and Try again", async () => {
    const post = vi.fn(async () => ({ status: "ok", draft: "A draft.", flags: ["45%"], used: { job_title: "Support", company: "Figma", resume_name: "cv.pdf" } }));
    const e = createEssayDraft({ post });
    const r = await e.draft(job, { question: ESSAY.label, max: 2000, resume_id: "r-1", resume_tapped: true, again: true });
    expect(post).toHaveBeenCalledWith(
      "/v1/answers/essay-draft",
      { saved_job_id: "job-1", question: ESSAY.label, box_limit_chars: 2000, resume_id: "r-1", resume_tapped: true, again: true },
      expect.anything(),
    );
    expect(r).toMatchObject({ status: "ok", draft: "A draft.", flags: ["45%"] });
  });

  it("a failed request is ai_failed, never a throw", async () => {
    const e = createEssayDraft({ post: async () => { throw new Error("offline"); } });
    expect((await e.draft(job, { question: ESSAY.label })).status).toBe("ai_failed");
    const junk = createEssayDraft({ post: async () => ({ status: "weird" }) });
    expect((await junk.draft(job, { question: ESSAY.label })).status).toBe("ai_failed");
  });

  it("the text used is kept for that job; the switch is the app's answer", async () => {
    const post = vi.fn(async () => ({ status: "saved" }));
    const get = vi.fn(async () => ({ on: true }));
    const e = createEssayDraft({ post, get });
    expect(await e.used(job, { question: ESSAY.label, text: "Mine", edited: true })).toEqual({ ok: true, status: "saved" });
    expect(post).toHaveBeenCalledWith("/v1/answers/essay-used", { saved_job_id: "job-1", question: ESSAY.label, text: "Mine", edited: true });
    expect(await e.isOn()).toBe(true);
    expect(get).toHaveBeenCalledWith("/v1/answers/essay/switch");
    expect(await createEssayDraft({ post, get: async () => null }).isOn()).toBe(false);
  });

  it("the background takes the job from this tab's fill, only for the panel, and relays the origin", () => {
    expect(background).toMatch(/msg\.type === "essayDraft" \|\| msg\.type === "essayUsed"/);
    // 090 FR-208: the job from this tab's fill, its page or the user's pick (never a suggestion).
    // 091 FR-502: the look-up sits inside the press's one deadline, still only for the panel.
    expect(background).toMatch(/if \(!fromPanel\) sendResponse\(\{ ok: false, error: "unknown message" \}\);\s+else if \(msg\.type === "essayDraft"\) sendResponse\(\{ ok: true, \.\.\.\(await withAiDeadline\(async \(\) => essayDraft\.draft\(await aiJobFor\(msg\.tabId\)/);
    expect(background).toMatch(/msg\.origin === "ai_draft" \|\| msg\.origin === "ai_draft_edited" \? \{ origin: msg\.origin \}/);
    expect(frame).toMatch(/session\.useText\(msg\.id, msg\.value, msg\.origin\)/);
  });
});

describe("the frame: a draft goes in only through useText, marked as the AI's draft", () => {
  it("the Figma essay is an essay box, left for the user with its own limit", async () => {
    const doc = parse(FIGMA_ESSAYS);
    const fields = collectFields(doc);
    const why = fields.find((f) => /join Figma/.test(f.question));
    expect(guardReason(why.question, why.kind)).toBe("essay");
    const s = createSession({ doc, send: vi.fn(async () => ({ ok: true })), visible: () => true, userEdited: () => false });
    s.leaveField(why, "essay");
    const need = s.report().need_you.find((n) => n.id === why.id);
    expect(need).toMatchObject({ reason: "essay", max: 2000 });
  });

  it.each(["ai_draft", "ai_draft_edited"])("useText with origin %s", async (origin) => {
    const doc = parse(FIGMA_ESSAYS);
    const why = collectFields(doc).find((f) => /join Figma/.test(f.question));
    const s = createSession({ doc, send: vi.fn(async () => ({ ok: true })), visible: () => true, userEdited: () => false });
    const r = await s.useText(why.id, "I want to help Figma's customers.", origin);
    expect(r.ok).toBe(true);
    expect(doc.getElementById("question_20895265004").value).toBe("I want to help Figma's customers.");
    expect(s.filledEntry(why.id).origin).toEqual({ kind: origin });
  });

  it("no origin (Use saved answer) stays as it was", async () => {
    const doc = parse(FIGMA_ESSAYS);
    const why = collectFields(doc).find((f) => /join Figma/.test(f.question));
    const s = createSession({ doc, send: vi.fn(async () => ({ ok: true })), visible: () => true, userEdited: () => false });
    await s.useText(why.id, "Saved.", "your_answer_made_up");
    expect(s.filledEntry(why.id).origin).toBeUndefined();
  });
});

describe("the panel's draft card", () => {
  let root = null;
  let host = null;
  afterEach(() => {
    act(() => root?.unmount());
    host?.remove();
    delete globalThis.chrome;
    forgetEssaySwitch();
  });

  async function show(replies, need = ESSAY) {
    const sendMessage = vi.fn(async (msg) => (typeof replies === "function" ? replies(msg) : replies[msg.type] ?? { ok: true }));
    globalThis.chrome = { runtime: { sendMessage } };
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(React.createElement(EssayDraft, { need, tabId: 9 })));
    const button = (text) => [...host.querySelectorAll("button")].find((b) => b.textContent.includes(text));
    const click = async (text) => act(async () => button(text).dispatchEvent(new MouseEvent("click", { bubbles: true })));
    return { sendMessage, button, click };
  }

  const OK = { ok: true, status: "ok", draft: "I want to help Figma's customers. [add your example]", flags: ["45%"], used: { job_title: "Customer Support Specialist", company: "Figma", resume_name: "support-cv.pdf" } };

  it("Write a draft → the draft to edit, its count, where it came from and what to check", async () => {
    const { sendMessage, click } = await show({ essayDraft: OK });
    await click("Write a draft");
    expect(sendMessage).toHaveBeenCalledWith({ type: "essayDraft", tabId: 9, question: ESSAY.label, max: 2000 });
    const box = host.querySelector("textarea");
    expect(box.value).toBe(OK.draft);
    expect(host.querySelector('[data-testid="essay-count"]').textContent).toBe(`${OK.draft.length}/2000`);
    expect(host.querySelector('[data-testid="essay-from"]').textContent).toBe("From: Customer Support Specialist at Figma posting + support-cv.pdf");
    expect(host.querySelector('[data-testid="essay-flags"]').textContent).toContain("45%");
  });

  it("Use it fills through useText with origin ai_draft, and keeps it for that job", async () => {
    const { sendMessage, click } = await show({ essayDraft: OK, fillAction: { ok: true } });
    await click("Write a draft");
    await click("Use it");
    expect(sendMessage).toHaveBeenCalledWith({ type: "fillAction", tabId: 9, frameId: 0, action: "useText", id: "f1", value: OK.draft, origin: "ai_draft" });
    expect(sendMessage).toHaveBeenCalledWith({ type: "essayUsed", tabId: 9, question: ESSAY.label, text: OK.draft, edited: false });
    expect(host.querySelector('[data-testid="essay-used"]')).not.toBeNull();
  });

  it("an edited draft goes in as ai_draft_edited", async () => {
    const { sendMessage, click } = await show({ essayDraft: OK, fillAction: { ok: true } });
    await click("Write a draft");
    const box = host.querySelector("textarea");
    const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), "value").set;
    await act(async () => {
      set.call(box, "My own words.");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("Use it");
    expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ action: "useText", value: "My own words.", origin: "ai_draft_edited" }));
    expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: "essayUsed", edited: true }));
  });

  it("a résumé the job doesn't have is used only after the tap", async () => {
    let n = 0;
    const { sendMessage, click } = await show((msg) => {
      if (msg.type !== "essayDraft") return { ok: true };
      n += 1;
      return n === 1 ? { ok: true, status: "needs_tap", offer: { resume_id: "r-main", resume_name: "main.pdf" } } : OK;
    });
    await click("Write a draft");
    expect(host.querySelector('[data-testid="essay-tap"]').textContent).toContain("Write it from main.pdf?");
    await click("Use main.pdf");
    expect(sendMessage).toHaveBeenLastCalledWith({ type: "essayDraft", tabId: 9, question: ESSAY.label, max: 2000, resume_id: "r-main", resume_tapped: true });
    expect(host.querySelector("textarea").value).toBe(OK.draft);
  });

  it.each(Object.entries(ESSAY_SAYS).filter(([s]) => s !== "no_job"))("%s is said in plain words", async (status, says) => {
    const { click } = await show({ essayDraft: { ok: true, status } });
    await click("Write a draft");
    expect(host.querySelector('[data-testid="essay-said"]').textContent).toBe(says);
    expect(host.querySelector("textarea")).toBeNull();
  });

  it("a box with no limit of its own gets the default, and the from line reads plainly", async () => {
    const { sendMessage, click } = await show({ essayDraft: OK }, { ...ESSAY, max: undefined });
    await click("Write a draft");
    expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ max: DEFAULT_MAX }));
    expect(fromLine(null)).toBe("");
    expect(fromLine({ resume_name: "cv.pdf" })).toBe("From: this job posting + cv.pdf");
  });
});
