// @vitest-environment happy-dom
// 071 P: a panel that always responds. A press that reaches into the page
// never waits forever (the background's answer, or a plain "didn't answer"),
// an Autofill press always ends with something said, and "Save this page for
// testing" stays itself when the status line changes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { NO_ANSWER, WAIT_MS, send } from "../panel/src/lib/chrome.ts";
import { PRESS_SAYS, pressSays } from "../panel/src/lib/press.ts";
import { QuickCards } from "../panel/src/views/QuickCards.tsx";
import { NoForm } from "../panel/src/views/ThisPage.tsx";
import { ChoicePicker } from "../panel/src/ui/index.tsx";
import { BOX_BUSY, noWriteSays } from "../panel/src/lib/chrome.ts";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("send: a press into the page never waits forever", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    delete globalThis.chrome;
  });

  it("no answer from the background: 'didn't answer' once the wait is up, never a promise left hanging", async () => {
    globalThis.chrome = { runtime: { sendMessage: vi.fn(() => new Promise(() => {})) } };
    let got;
    send({ type: "fillAction", tabId: 1, action: "fix" }).then((r) => (got = r));
    await vi.advanceTimersByTimeAsync(WAIT_MS.fillAction - 1);
    expect(got).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(got).toEqual({ ok: false, timedOut: true, reason: "slow", error: NO_ANSWER });
  });

  it("an answer in time is the answer", async () => {
    globalThis.chrome = { runtime: { sendMessage: vi.fn(async () => ({ ok: true, saved: [] })) } };
    expect(await send({ type: "fillAction", tabId: 1, action: "fix" })).toEqual({ ok: true, saved: [] });
  });

  it("messages that don't reach into the page keep their old way: no time limit, null on a failure", async () => {
    globalThis.chrome = { runtime: { sendMessage: vi.fn(async () => { throw new Error("gone"); }) } };
    expect(await send({ type: "authStatus" })).toBeNull();
    expect(WAIT_MS.authStatus).toBeUndefined();
    expect(WAIT_MS.listSaved).toBeUndefined();
  });

  it("every press into the page has a limit, and Autofill's is above the background's own (90 s a frame, then a second try)", () => {
    for (const t of ["pressAutofill", "fillAction", "focusAction", "fillPicked", "addToProfile", "readAgain", "scanReport", "recordPage", "sendRecording"]) expect(WAIT_MS[t]).toBeGreaterThan(0);
    expect(WAIT_MS.pressAutofill).toBeGreaterThan(180_000);
    // The background gives the page 60 s for one box: the panel waits longer, so its answer comes first.
    expect(WAIT_MS.fillAction).toBeGreaterThan(60_000);
  });
});

describe("pressSays: an Autofill press is never silent", () => {
  it("says something for every answer the status line can't", () => {
    expect(pressSays(null)).toBe(PRESS_SAYS.noAnswer);
    expect(pressSays({ ok: false, timedOut: true })).toBe(PRESS_SAYS.noAnswer);
    expect(pressSays({ ok: false, busy: true, filled: 0 })).toBe(PRESS_SAYS.busy);
    expect(pressSays({ ok: true, stepMoved: true, filled: 3 })).toBe(PRESS_SAYS.stepMoved);
    expect(pressSays({ ok: false, error: "boom" })).toBe(PRESS_SAYS.failed);
  });

  it("nothing extra when the status line says it (a fill's result, a problem)", () => {
    expect(pressSays({ ok: true, filled: 5, need: 1 })).toBe("");
    expect(pressSays({ ok: false, problem: "signed_out" })).toBe("");
    expect(pressSays({ ok: false, problem: "slow" })).toBe("");
  });
});

// The quick-card deck with a press whose answer never comes: freed by the wait.
vi.mock("@/lib/suggestion", () => ({ useJobSuggestion: () => ({ suggestion: null, refresh: () => {}, loadedFor: "" }), jobName: () => "" }));
vi.mock("@/lib/store", () => ({ usePanel: () => ({ tab: { id: 7, url: "https://apply.fernbrook.example/a", title: "", ctx: { kind: "application" } } }) }));

describe("quick cards: a stuck page never locks the deck", () => {
  let root = null;
  let host = null;
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    act(() => root?.unmount());
    host?.remove();
    vi.useRealTimers();
    delete globalThis.chrome;
  });

  it("Skip and the card's buttons come back with 'didn't answer' when the page never answers", async () => {
    globalThis.chrome = {
      runtime: {
        sendMessage: vi.fn((m) => (m.type === "fillAction" ? new Promise(() => {}) : Promise.resolve({ ok: true, on: false, suggestions: {} }))),
      },
    };
    const needs = [
      { id: "tool", frameId: 0, label: "Which tool do you use most at work?", kind: "text", reason: "unknown", options: [], personal: false },
      { id: "shift", frameId: 0, label: "Which shift would you prefer?", kind: "text", reason: "unknown", options: [], personal: false },
    ];
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root.render(React.createElement(QuickCards, { needs, filling: false })));
    const input = host.querySelector('input[aria-label^="Answer for"]');
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      set.call(input, "Torque wrench");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const skip = () => host.querySelector('[data-testid="quick-skip"]');
    await act(async () => host.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(skip().disabled).toBe(true); // the press is under way
    await act(async () => vi.advanceTimersByTimeAsync(WAIT_MS.fillAction));
    expect(skip().disabled).toBe(false);
    expect(host.querySelector('[data-testid="quick-error"]').textContent).toBe(NO_ANSWER);
  });
});

describe("one write per box (071 P review): a second answer while the first is going in", () => {
  it("is said as such, never as the page refusing it", () => {
    expect(noWriteSays({ ok: false, busy: true, reason: "busy" })).toBe(BOX_BUSY);
    expect(noWriteSays({ ok: false, reason: "slow", error: "x" })).toBe(NO_ANSWER);
    expect(noWriteSays({ ok: false, timedOut: true })).toBe(NO_ANSWER);
    expect(noWriteSays({ ok: false, reason: "rejected" })).toBe("");
    expect(noWriteSays(null)).toBe("");
  });

  it("a list's choices say why when the box is still busy, not 'didn't take'", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => root.render(React.createElement(ChoicePicker, { options: ["Days", "Nights"], label: "Which shift", onPick: async () => BOX_BUSY })));
    await act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Days").click());
    expect(host.textContent).toContain(BOX_BUSY);
    expect(host.textContent).not.toContain("didn't take");
    act(() => root.unmount());
    host.remove();
  });
});

describe("No form yet: Fill anyway is never silent either", () => {
  afterEach(() => delete globalThis.chrome);
  it("a press the background answers 'already filling' says so", async () => {
    globalThis.chrome = { runtime: { sendMessage: vi.fn(async (m) => (m.type === "pressAutofill" ? { ok: false, busy: true, filled: 0, need: 0 } : null)) } };
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => root.render(React.createElement(NoForm, { known: true })));
    await act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent.includes("Fill anyway")).click());
    expect(host.querySelector('[data-testid="press-note"]')?.textContent).toBe(PRESS_SAYS.busy);
    act(() => root.unmount());
    host.remove();
  });
});
