// @vitest-environment happy-dom
// Spec 090 US2 / US5 / US6, the panel: one plain line and one button.
//
// - AiSaid (FR-206/207/208): a line per refusal topic and per `why`, each
//   with its own button; no_job shows the job question; a waiting line while
//   the AI writes.
// - JobPick (FR-501): "Fill this page" disabled until a pick; every answer
//   confirms the work choice (`jobId` null for the usual résumé); a failure
//   says "Couldn't use that job's résumé. Pick again."
// - WorkChoiceLine (FR-506): "Filling for <job> · Change".
// Made-up jobs only.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";

vi.mock("@/lib/store", () => ({
  usePanel: () => ({
    tab: { id: 9, url: "https://jobs.example-ats.com/apply/1" },
    saved: { jobs: [{ id: "job-1", title: "Platform Engineer", company: "Exampleco", resume_id: "r-1" }] },
  }),
}));

const { aiSaid, AiSaidLine, AI_WAIT, TOPIC_WORDS } = await import("../panel/src/components/AiSaid.tsx");
const { JobPick, PICK_SAYS } = await import("../panel/src/views/JobPick.tsx");
const { WorkChoiceLine, workChoiceChanged } = await import("../panel/src/views/WorkChoice.tsx");
const { UseAi } = await import("../panel/src/components/UseAi.tsx");

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let host;
let root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete globalThis.chrome;
});
const render = async (el) => {
  await act(async () => root.render(el));
};
const buttons = () => [...host.querySelectorAll("button")];

describe("each outcome has one line and one button (FR-206/207)", () => {
  it.each(Object.keys(TOPIC_WORDS))("refused %s names its topic, with Show me", (topic) => {
    const s = aiSaid({ status: "refused", topic });
    expect(s.text).toBe(`AI doesn't answer ${TOPIC_WORDS[topic]} questions. Answer it yourself.`);
    expect(s.label).toBe("Show me");
  });
  it.each([
    ["no_resume_text", "Your résumé hasn't been read yet.", "Read my résumé"],
    ["timeout", "AI didn't answer in time.", "Try again"],
    ["invented", "AI named a company or school your résumé doesn't have, so it was left out.", "Try again"],
    ["empty", "AI didn't find an answer your résumé backs.", "Try again"],
  ])("ai_failed %s: %s [%s]", (why, text, label) => {
    expect(aiSaid({ status: "ai_failed", why })).toMatchObject({ text, label });
  });
  it("off: Turn on Smart boost", () => {
    expect(aiSaid({ status: "off" })).toMatchObject({ text: "Turn on Smart boost to use AI.", label: "Turn on" });
  });
  it("no old dead-end words are left", () => {
    const all = JSON.stringify([aiSaid({ status: "refused" }), aiSaid({ status: "no_job" }), aiSaid({ status: "ai_failed" })]);
    expect(all).not.toMatch(/Only you answer this one|Pick the job first|Couldn't find an answer your résumé backs/);
  });
  it("Try again asks again; Show me shows the box", async () => {
    const sendMessage = vi.fn(async () => ({ ok: true }));
    globalThis.chrome = { runtime: { sendMessage } };
    const again = vi.fn();
    await render(React.createElement(AiSaidLine, { outcome: { status: "ai_failed", why: "timeout" }, need: { frameId: 0, id: "q1" }, tabId: 9, onAgain: again }));
    await act(async () => buttons()[0].click());
    expect(again).toHaveBeenCalled();
    await render(React.createElement(AiSaidLine, { outcome: { status: "refused", topic: "pay" }, need: { frameId: 0, id: "q1" }, tabId: 9, onAgain: again }));
    await act(async () => buttons()[0].click());
    expect(sendMessage).toHaveBeenCalledWith({ type: "fillAction", tabId: 9, frameId: 0, action: "show", id: "q1" });
  });
  it("Use AI shows a waiting line while the AI writes", async () => {
    let answer;
    globalThis.chrome = { runtime: { sendMessage: vi.fn(() => new Promise((r) => (answer = r))) } };
    await render(React.createElement(UseAi, { need: { id: "q", frameId: 0, label: "Headline", kind: "text", reason: "unknown", options: [], personal: false }, tabId: 9 }));
    await act(async () => buttons()[0].click());
    expect(host.textContent).toContain(AI_WAIT);
    await act(async () => answer({ ok: true, status: "ai_failed", why: "timeout" }));
    expect(host.textContent).toContain("AI didn't answer in time.");
  });
  it("the waiting line never promises less time than the panel waits (091 FR-502: the app 20 s, the panel 30 s)", () => {
    const secs = Number(/up to (\d+) s/.exec(AI_WAIT)?.[1]);
    expect(secs).toBeGreaterThanOrEqual(30);
  });
});

describe("the one job question (FR-501, FR-208)", () => {
  it("no_job: Which job is this for? Pick, Write it, asked again", async () => {
    const sendMessage = vi.fn(async (m) => (m.type === "confirmWorkChoice" ? { ok: true, on: true } : null));
    globalThis.chrome = { runtime: { sendMessage } };
    const again = vi.fn();
    await render(React.createElement(AiSaidLine, { outcome: { status: "no_job" }, need: { frameId: 0, id: "q1" }, tabId: 9, onAgain: again }));
    expect(host.textContent).toContain("Which job is this for?");
    const go = host.querySelector('[data-testid="job-pick-go"]');
    // 091 FR-602: never silently dead. A press with nothing picked says so and sends nothing.
    await act(async () => go.click());
    expect(host.querySelector('[data-testid="job-pick-none"]').textContent).toBe(PICK_SAYS.none);
    expect(sendMessage).not.toHaveBeenCalled();
    const select = host.querySelector("select");
    await act(async () => {
      select.value = "job-1";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => go.click());
    expect(sendMessage).toHaveBeenCalledWith({ type: "confirmWorkChoice", tabId: 9, jobId: "job-1" });
    expect(again).toHaveBeenCalled();
  });
  it("my usual résumé confirms with jobId null; a failure says pick again", async () => {
    const sendMessage = vi.fn(async () => ({ ok: false, on: true }));
    globalThis.chrome = { runtime: { sendMessage } };
    const done = vi.fn();
    await render(React.createElement(JobPick, { onDone: done }));
    expect(host.querySelector('[data-testid="job-pick-go"]').textContent).toBe("Fill this page");
    const select = host.querySelector("select");
    await act(async () => {
      select.value = "usual";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => host.querySelector('[data-testid="job-pick-go"]').click());
    expect(sendMessage).toHaveBeenCalledWith({ type: "confirmWorkChoice", tabId: 9, jobId: null });
    expect(done).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="job-pick-failed"]').textContent).toBe(PICK_SAYS.failed);
  });
  it("091 FR-602: a pick the list shows but React never heard of is the one used (the usual résumé, never a job's)", async () => {
    const sendMessage = vi.fn(async () => ({ ok: true }));
    globalThis.chrome = { runtime: { sendMessage } };
    const done = vi.fn();
    await render(React.createElement(JobPick, { onDone: done }));
    const select = host.querySelector("select");
    // First a job, heard by React.
    await act(async () => {
      select.value = "job-1";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    // Then "None of these", with no change event at all (seen live on Gusto).
    select.value = "usual";
    await act(async () => host.querySelector('[data-testid="job-pick-go"]').click());
    expect(sendMessage).toHaveBeenCalledWith({ type: "confirmWorkChoice", tabId: 9, jobId: null });
    expect(sendMessage).not.toHaveBeenCalledWith({ type: "confirmWorkChoice", tabId: 9, jobId: "job-1" });
    expect(done).toHaveBeenCalledWith({ jobId: null });
  });
  it("091 FR-604: the work choice is asked for again when the page's job, the saved jobs or this tab's confirm change", () => {
    expect(workChoiceChanged({ je_saved_cache: {} }, "local", 9)).toBe(true);
    expect(workChoiceChanged({ je_page_confirm: {} }, "session", 9)).toBe(true);
    expect(workChoiceChanged({ je_not_this: {} }, "session", 9)).toBe(true);
    expect(workChoiceChanged({ "je_confirm_tab:9": {} }, "session", 9)).toBe(true);
    expect(workChoiceChanged({ "je_confirm_tab:4": {} }, "session", 9)).toBe(false);
    expect(workChoiceChanged({ je_work_ok: {} }, "session", 9)).toBe(true);
    expect(workChoiceChanged({ je_other: {} }, "local", 9)).toBe(false);
  });
  it("once confirmed: Filling for <job> · Change", async () => {
    globalThis.chrome = { runtime: { sendMessage: vi.fn(async () => ({ ok: true })) } };
    await render(React.createElement(WorkChoiceLine, { work: { on: true, tie: null, asking: false, confirmed: { jobId: "job-1", title: "Platform Engineer" }, refresh: () => {} } }));
    expect(host.textContent).toBe("Filling for Platform Engineer · Change");
  });
});
