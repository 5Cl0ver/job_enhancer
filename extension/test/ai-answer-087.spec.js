// @vitest-environment happy-dom
// "Use AI" on any question (spec 087 US8) and the résumé help (US9).
//
// - background/aiAnswer.js: refused boxes (pay, work rights, checks, age,
//   self-ID, health, secrets, contact details, a personal choice list) never
//   ask; no job: "no_job", no request; a pick is one of the box's own
//   choices; a failure is a status. The résumé help's outline holds handle,
//   label, kind, section, block, limit and a list's own choices: never what a
//   box holds, never a type-ahead's matches, never a secret or file box.
// - the panel: "Use AI" on a short row, never on an essay (it has "Write a
//   draft"), a personal or a refused row; "Use it" is the only write, through
//   useText with origin "ai_answer" (or "ai_answer_edited"). The résumé help
//   lists each proposal; "Use" and "Use all" write with origin "ai_history".
// - the frame: a box left in a job or school block says which; useText keeps
//   the AI origins.
// Invented applicant and pages only.
import { afterEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { createAiAnswer, outlineBox, refusedForAi } from "../src/background/aiAnswer.js";
import { aiAction, historyNeeds } from "../panel/src/lib/quickCards.ts";
import { AI_SAYS, HistoryHelp, UseAi } from "../panel/src/components/UseAi.tsx";
import { forgetEssaySwitch } from "../panel/src/components/EssayDraft.tsx";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { collectFields } from "../src/autofill/scan.js";
import { createSession } from "../src/autofill/session.js";

const parse = (html) => new DOMParser().parseFromString(html, "text/html");
const JOB = { saved_job_id: "s-1" };

const REFUSED = [
  ["What are your salary expectations?", []],
  ["Desired hourly rate", []],
  ["Are you legally authorized to work in the US?", ["Yes", "No"]],
  ["Will you require visa sponsorship?", ["Yes", "No"]],
  ["Have you ever been convicted of a felony?", ["Yes", "No"]],
  ["Are you at least 18 years of age?", ["Yes", "No"]],
  ["Date of birth", []],
  ["Which best describes you?", ["Male", "Female", "Non-binary"]],
  ["Do you have a disability?", ["Yes", "No"]],
  ["Social Security Number", []],
  ["Create a password", []],
  ["Bank routing number", []],
  ["Email address", []],
  ["Phone number", []],
  ["Type your full legal name as your signature", []],
  ["Expected pay", ["$40k-$50k", "$50k-$60k"]],
];

describe("which boxes get Use AI", () => {
  it.each(REFUSED)("refused: %s", (q, opts) => {
    expect(refusedForAi(q, opts)).toBe(true);
  });

  it("ordinary questions are not refused", () => {
    for (const q of ["How many years of experience do you have with SAP?", "Do you have a forklift certification?", "Which shift do you prefer?"]) expect(refusedForAi(q, ["Day", "Night"])).toBe(false);
  });

  it("'rate your' is a verb; a pay rate is still refused", () => {
    expect(refusedForAi("How would you rate your proficiency in Microsoft Excel?", ["Beginner", "Expert"])).toBe(false);
    expect(refusedForAi("Rate yourself on SQL")).toBe(false);
    expect(refusedForAi("What is your desired hourly rate?")).toBe(true);
    expect(refusedForAi("Rate your salary expectations")).toBe(true);
  });

  const row = (extra) => ({ id: "f1", frameId: 0, label: "Which shift do you prefer?", kind: "select", reason: "no_option", options: ["Day", "Night"], personal: false, ...extra });
  it("a short row gets it; an essay, a personal, a self-ID, a secret or an unsaid-personal row never", () => {
    expect(aiAction(row())).toBe(true);
    expect(aiAction(row({ kind: "text", reason: "unknown", options: [] }))).toBe(true);
    expect(aiAction(row({ kind: "textarea", reason: "essay", label: "Why do you want to work here?" }))).toBe(false);
    expect(aiAction(row({ personal: true }))).toBe(false);
    expect(aiAction(row({ personal: undefined }))).toBe(false);
    expect(aiAction(row({ only_you: true }))).toBe(false);
    expect(aiAction(row({ reason: "secret" }))).toBe(false);
    expect(aiAction(row({ reason: "sensitive" }))).toBe(false);
    expect(aiAction(row({ kind: "file" }))).toBe(false);
    expect(aiAction(row({ label: "Desired salary" }))).toBe(false);
    expect(aiAction(row({ label: "Pick one", options: ["Male", "Female"] }))).toBe(false);
  });

  it("the résumé help: a box in a job or school block, or two that read as one", () => {
    const n = (label, extra = {}) => ({ id: label, frameId: 0, label, kind: "text", reason: "unknown", options: [], ...extra });
    expect(historyNeeds([n("Bullet 1", { section: "job", block: 0 })]).map((x) => x.id)).toEqual(["Bullet 1"]);
    expect(historyNeeds([n("Employer"), n("Degree"), n("Favourite colour")]).map((x) => x.id)).toEqual(["Employer", "Degree"]);
    expect(historyNeeds([n("Employer")])).toEqual([]);
    // Never a secret, a file, a checkbox or a self-ID box.
    expect(historyNeeds([n("Employer", { section: "job", reason: "secret" }), n("Résumé", { section: "job", kind: "file" }), n("I work here", { section: "job", kind: "checkbox" })])).toEqual([]);
  });
});

describe("background/aiAnswer.js", () => {
  it("a refused box or no job: no request", async () => {
    const post = vi.fn();
    const a = createAiAnswer({ post });
    expect(await a.answer(JOB, { question: "Desired salary" })).toEqual({ status: "refused", topic: "pay" });
    expect(await a.answer(null, { question: "Which shift?" })).toEqual({ status: "no_job" });
    expect(await a.placeHistory(null, { needs: [{ id: "a", label: "Employer", kind: "text" }] })).toEqual({ status: "no_job", proposals: [] });
    expect(post).not.toHaveBeenCalled();
  });

  it("asks for this job with the box's choices; a pick is one of them", async () => {
    const post = vi.fn(async () => ({ status: "ok", pick: "Night", text: "", flags: [] }));
    const a = createAiAnswer({ post });
    const r = await a.answer(JOB, { question: "Which shift do you prefer?", options: ["Day", "Night"] });
    expect(post).toHaveBeenCalledWith("/v1/answers/ai-answer", { saved_job_id: "s-1", question: "Which shift do you prefer?", options: ["Day", "Night"] }, expect.anything());
    expect(r).toMatchObject({ status: "ok", pick: "Night" });
    const made = createAiAnswer({ post: async () => ({ status: "ok", pick: "Evening" }) });
    expect((await made.answer(JOB, { question: "Which shift?", options: ["Day", "Night"] })).status).toBe("ai_failed");
  });

  it("a typed box sends its limit, a tapped résumé and Try again", async () => {
    const post = vi.fn(async () => ({ status: "ok", text: "Five years.", flags: ["Five"] }));
    const a = createAiAnswer({ post });
    await a.answer(JOB, { question: "Years with SAP?", max: 50, resume_id: "r-main", resume_tapped: true, again: true });
    expect(post.mock.calls[0][1]).toEqual({ saved_job_id: "s-1", question: "Years with SAP?", box_limit_chars: 50, resume_id: "r-main", resume_tapped: true, again: true });
  });

  it("a failure is a status, never a throw", async () => {
    const off = createAiAnswer({ post: async () => { throw new Error("offline"); } });
    expect((await off.answer(JOB, { question: "Which shift?" })).status).toBe("ai_failed");
    const junk = createAiAnswer({ post: async () => ({ status: "weird" }) });
    expect((await junk.answer(JOB, { question: "Which shift?" })).status).toBe("ai_failed");
    expect((await junk.placeHistory(JOB, { needs: [{ id: "a", label: "Employer", kind: "text" }] })).status).toBe("ai_failed");
  });

  it("the outline: never a value, a hint, a type-ahead's matches, a secret or a file box", () => {
    const need = { id: "f1", frameId: 2, label: "Employer", kind: "text", reason: "unknown", options: [], value: "Northwind", saved: "x", hint: { how: "near", answer: "y" }, earlier: "z", note: "n", section: "job", block: 1, max: 80 };
    expect(outlineBox(need)).toEqual({ handle: "f1", label: "Employer", kind: "text", section: "job", block: 1, max: 80 });
    expect(outlineBox({ id: "c", label: "School", kind: "combobox", options: ["Springfield College"] })).toEqual({ handle: "c", label: "School", kind: "combobox" });
    expect(outlineBox({ id: "s", label: "From month", kind: "select", options: ["Jan", "Feb"] })).toMatchObject({ options: ["Jan", "Feb"] });
    expect(outlineBox({ id: "c", label: "Company name", kind: "text" })).toMatchObject({ label: "Company name" });
    expect(outlineBox({ id: "x", label: "Social Security Number", kind: "text" })).toBeNull();
    expect(outlineBox({ id: "x", label: "Salary at this job", kind: "text" })).toBeNull();
    expect(outlineBox({ id: "x", label: "Transcript", kind: "file" })).toBeNull();
  });

  it("the résumé help keeps only proposals for boxes it sent", async () => {
    const post = vi.fn(async () => ({ status: "ok", proposals: [{ handle: "a", value: "Northwind Freight", entry: "Job 1: Lead at Northwind Freight" }, { handle: "zz", value: "x", entry: "" }] }));
    const a = createAiAnswer({ post });
    const r = await a.placeHistory(JOB, { needs: [{ id: "a", label: "Employer", kind: "text", section: "job", block: 0 }] });
    expect(post.mock.calls[0][1]).toEqual({ saved_job_id: "s-1", boxes: [{ handle: "a", label: "Employer", kind: "text", section: "job", block: 0 }] });
    expect(r.proposals).toEqual([{ handle: "a", value: "Northwind Freight", entry: "Job 1: Lead at Northwind Freight" }]);
  });
});

describe("the frame", () => {
  const HISTORY = {
    work: [{ title: "Warehouse Lead", company: "Northwind Freight", location: "", start_month: 3, start_year: 2019, end_month: 6, end_year: 2023, current: false, description: "" }],
    education: [{ school: "Springfield College", degree: "Associate", field_of_study: "Logistics", start_year: null, end_year: 2017 }],
  };
  const PAGE = `<form>
    <h2>Education History</h2>
    <label for="sc">School</label><input id="sc">
    <label for="es">Start Date</label><input id="es" type="date" aria-required="true">
    <h2>Employment History</h2>
    <label for="pt">Position Title</label><input id="pt">
    <label for="en">Employer Name</label><input id="en">
  </form>`;

  it("a box left in a school block says its section and block", async () => {
    const doc = parse(PAGE);
    const s = createSession({ doc, send: async () => ({}), visible: () => true });
    await s.fillKnown({ values: profileValues({ first_name: "Sam", last_name: "Rivera" }, "sam@example.com"), answers: [], history: HISTORY });
    expect(doc.querySelector("#sc").value).toBe("Springfield College");
    expect(s.report().need_you).toEqual([expect.objectContaining({ label: "Start Date", reason: "not_on_resume", section: "education", block: 0 })]);
  });

  it.each(["ai_answer", "ai_answer_edited", "ai_history"])("useText keeps origin %s", async (origin) => {
    const doc = parse(`<form><label for="q">Which shift do you prefer?</label><input id="q"></form>`);
    const q = collectFields(doc)[0];
    const s = createSession({ doc, send: vi.fn(async () => ({ ok: true })), visible: () => true, userEdited: () => false });
    expect((await s.useText(q.id, "Night", origin)).ok).toBe(true);
    expect(doc.getElementById("q").value).toBe("Night");
    expect(s.filledEntry(q.id).origin).toEqual({ kind: origin });
  });
});

describe("the panel", () => {
  let root = null;
  let host = null;
  afterEach(() => {
    act(() => root?.unmount());
    host?.remove();
    delete globalThis.chrome;
    forgetEssaySwitch();
  });

  async function show(el, replies) {
    const sendMessage = vi.fn(async (msg) => (typeof replies === "function" ? replies(msg) : replies[msg.type] ?? { ok: true }));
    globalThis.chrome = { runtime: { sendMessage } };
    host = document.createElement("ul");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(el));
    await act(async () => {});
    const button = (text) => [...host.querySelectorAll("button")].find((b) => b.textContent.includes(text));
    const click = async (text) => act(async () => button(text).dispatchEvent(new MouseEvent("click", { bubbles: true })));
    return { sendMessage, button, click };
  }

  const SHIFT = { id: "f1", frameId: 0, label: "Which shift do you prefer?", kind: "select", reason: "no_option", options: ["Day", "Night"], personal: false };
  const YEARS = { id: "f2", frameId: 1, label: "Years with SAP?", kind: "text", reason: "unknown", options: [], personal: false, max: 40 };

  it("a choice: AI suggests one of its choices, Use it is the only write", async () => {
    const { sendMessage, click } = await show(React.createElement(UseAi, { need: SHIFT, tabId: 9 }), { aiAnswer: { ok: true, status: "ok", pick: "Night", text: "", flags: [] }, fillAction: { ok: true } });
    await click("Use AI");
    expect(sendMessage).toHaveBeenCalledWith({ type: "aiAnswer", tabId: 9, question: SHIFT.label, options: ["Day", "Night"] });
    expect(host.querySelector('[data-testid="ai-pick"]').textContent).toBe("Night");
    expect(sendMessage.mock.calls.some(([m]) => m.type === "fillAction")).toBe(false);
    await click("Use it");
    expect(sendMessage).toHaveBeenCalledWith({ type: "fillAction", tabId: 9, frameId: 0, action: "useText", id: "f1", value: "Night", origin: "ai_answer" });
    expect(host.querySelector('[data-testid="ai-used"]')).not.toBeNull();
  });

  it("typed: editable, flagged, an edit goes in as ai_answer_edited", async () => {
    const { sendMessage, click } = await show(React.createElement(UseAi, { need: YEARS, tabId: 9 }), { aiAnswer: { ok: true, status: "ok", text: "4 years", flags: ["4"] }, fillAction: { ok: true } });
    await click("Use AI");
    expect(sendMessage).toHaveBeenCalledWith({ type: "aiAnswer", tabId: 9, question: YEARS.label, max: 40 });
    const box = host.querySelector("input");
    expect(box.value).toBe("4 years");
    expect(host.querySelector('[data-testid="ai-flags"]').textContent).toContain("4");
    const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), "value").set;
    await act(async () => {
      set.call(box, "Three years");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("Use it");
    expect(sendMessage).toHaveBeenCalledWith({ type: "fillAction", tabId: 9, frameId: 1, action: "useText", id: "f2", value: "Three years", origin: "ai_answer_edited" });
  });

  it("a résumé the job doesn't have is used only after the tap", async () => {
    let n = 0;
    const { sendMessage, click } = await show(React.createElement(UseAi, { need: YEARS, tabId: 9 }), (msg) => {
      if (msg.type !== "aiAnswer") return { ok: true };
      n += 1;
      return n === 1 ? { ok: true, status: "needs_tap", offer: { resume_id: "r-main", resume_name: "main.pdf" } } : { ok: true, status: "ok", text: "4 years" };
    });
    await click("Use AI");
    expect(host.querySelector('[data-testid="ai-tap"]').textContent).toContain("Write it from main.pdf?");
    await click("Use main.pdf");
    expect(sendMessage).toHaveBeenLastCalledWith({ type: "aiAnswer", tabId: 9, question: YEARS.label, max: 40, resume_id: "r-main", resume_tapped: true });
  });

  it.each(Object.entries(AI_SAYS).filter(([s]) => s !== "no_history" && s !== "no_job"))("%s is said in plain words", async (status, says) => {
    const { click } = await show(React.createElement(UseAi, { need: YEARS, tabId: 9 }), { aiAnswer: { ok: true, status } });
    await click("Use AI");
    expect(host.querySelector('[data-testid="ai-said"]').textContent).toBe(says);
  });

  const LEFT = [
    { id: "b1", frameId: 0, label: "Title and employer", kind: "text", reason: "unknown", options: [], section: "job", block: 0, value: "never sent" },
    { id: "b2", frameId: 0, label: "Responsibility 1", kind: "text", reason: "unknown", options: [], section: "job", block: 0 },
  ];

  it("the résumé help: hidden when off; proposals to check, Use and Use all write as ai_history", async () => {
    const replies = {
      essaySwitch: { ok: true, on: true },
      historyHelp: { ok: true, status: "ok", proposals: [{ handle: "b1", value: "Warehouse Lead, Northwind Freight", entry: "Job 1: Warehouse Lead at Northwind Freight" }, { handle: "b2", value: "Ran a night shift", entry: "Job 1: Warehouse Lead at Northwind Freight" }] },
      fillAction: { ok: true },
    };
    const { sendMessage, click } = await show(React.createElement(HistoryHelp, { needs: LEFT, tabId: 9 }), replies);
    await click("Place my résumé with AI");
    const asked = sendMessage.mock.calls.find(([m]) => m.type === "historyHelp")[0];
    expect(JSON.stringify(asked)).not.toContain("never sent");
    expect(host.querySelector('[data-testid="history-proposals"]').textContent).toContain("Warehouse Lead, Northwind Freight");
    expect(sendMessage.mock.calls.some(([m]) => m.type === "fillAction")).toBe(false);
    await act(async () => host.querySelector('[aria-label="Use for Title and employer"]').dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(sendMessage).toHaveBeenCalledWith({ type: "fillAction", tabId: 9, frameId: 0, action: "useText", id: "b1", value: "Warehouse Lead, Northwind Freight", origin: "ai_history" });
    expect(sendMessage.mock.calls.filter(([m]) => m.type === "fillAction")).toHaveLength(1);
  });

  it("Use all writes each open proposal once", async () => {
    const replies = {
      essaySwitch: { ok: true, on: true },
      historyHelp: { ok: true, status: "ok", proposals: [{ handle: "b1", value: "A", entry: "Job 1" }, { handle: "b2", value: "B", entry: "Job 1" }] },
      fillAction: { ok: true },
    };
    const { sendMessage, click } = await show(React.createElement(HistoryHelp, { needs: LEFT, tabId: 9 }), replies);
    await click("Place my résumé with AI");
    await click("Use all");
    expect(sendMessage.mock.calls.filter(([m]) => m.type === "fillAction").map(([m]) => [m.id, m.value, m.origin])).toEqual([
      ["b1", "A", "ai_history"],
      ["b2", "B", "ai_history"],
    ]);
  });

  it("switched off: no résumé help at all", async () => {
    await show(React.createElement(HistoryHelp, { needs: LEFT, tabId: 9 }), { essaySwitch: { ok: true, on: false } });
    expect(host.querySelector('[data-testid="history-help"]')).toBeNull();
  });
});

// Review: a file name, an email or a link in a box's words or choices never
// goes to the AI (hard rule; 087 research found a résumé file-name fragment in
// a dropdown's text).
describe("value-bearing boxes never go to the AI", () => {
  const CASES = [
    ["Which résumé would you like to use?", ["Resume_Final_v3.pdf", "cv-2024.docx"]],
    ["Resume_Final_v3.pdf", []],
    ["Select One Resume Final v3.PDF", []],
    ["Who referred you?", ["someone@example.org", "Other"]],
    ["Where did you see us?", ["https://jobs.example.org/a", "Other"]],
  ];
  it.each(CASES)("refused: %s", (q, opts) => {
    expect(refusedForAi(q, opts)).toBe(true);
  });
  it("not in the résumé help's outline", async () => {
    for (const label of ["Employer Resume_Final_v3.pdf", "Company someone@example.org", "Company www.example.org"]) expect(outlineBox({ id: "x", label, kind: "text" })).toBeNull();
    const post = vi.fn();
    const a = createAiAnswer({ post });
    expect((await a.answer(JOB, { question: "Which résumé?", options: ["Resume_Final_v3.pdf"] })).status).toBe("refused");
    expect(post).not.toHaveBeenCalled();
  });
});
