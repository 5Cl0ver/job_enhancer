// @vitest-environment happy-dom
// Spec 090 US3: "Use saved answer" works and says what happened.
//
// - savedValueFor (FR-301): "4 days" / "4" fitted to a list's, buttons' or a
//   number box's own way of saying it; none fits → null (never a near one).
// - UseSaved and the answer-once card (FR-302, FR-602, FR-604): the value on
//   the button, busy while writing, "In." or "This box didn't take '<v>'.
//   Pick it on the page." with Show me; one main button, the rest behind ⋯.
// Made-up boxes only.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { savedValueFor } from "../src/autofill/savedFit.js";

vi.mock("@/lib/store", () => ({ usePanel: () => ({ tab: { id: 9, url: "https://jobs.example-ats.com/apply/1" }, saved: { jobs: [] } }) }));
const { UseSaved, SAVED_SAYS } = await import("../panel/src/views/Apply.tsx");
const { AnswerOnceCard, onceSays } = await import("../panel/src/components/AnswerOnceCard.tsx");

const opts = (...labels) => labels.map((label) => ({ label }));

describe("the saved answer fitted to the box (FR-301)", () => {
  it.each([
    ["select", opts("Select…", "1", "2", "3", "4", "5"), "4 days", "4"],
    ["select", opts("1 day", "2 days", "3 days", "4 days", "5 days"), "4", "4 days"],
    ["radio", opts("1-2", "3-4", "5"), "4 days", "3-4"],
    ["buttons", opts("Yes", "No"), "Yes", "Yes"],
  ])("%s %j ← %s = %s", (kind, options, saved, want) => {
    expect(savedValueFor({ kind, options }, saved)).toBe(want);
  });
  it("none of the choices says it: null, never a near one", () => {
    expect(savedValueFor({ kind: "radio", options: opts("Yes", "No") }, "4 days")).toBe(null);
  });
  it("a number box takes the number only", () => {
    const el = document.createElement("input");
    el.type = "number";
    expect(savedValueFor({ kind: "text", el }, "4 days")).toBe("4");
  });
  it("a text box takes the words as saved", () => {
    expect(savedValueFor({ kind: "text" }, "4 days a week")).toBe("4 days a week");
  });
});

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
const render = (el) => act(async () => root.render(el));

describe("Use '<value>' says what happened (FR-302)", () => {
  const need = { id: "q", frameId: 0, label: "Days in office", kind: "select", reason: "unknown", options: [], saved: "4 days" };
  it("busy, then In.", async () => {
    let answer;
    globalThis.chrome = { runtime: { sendMessage: vi.fn(() => new Promise((r) => (answer = r))) } };
    await render(React.createElement(UseSaved, { need }));
    const b = host.querySelector('[data-testid="saved-use"]');
    expect(b.textContent).toBe("Use '4 days'");
    await act(async () => b.click());
    expect(host.querySelector('[data-testid="saved-use"]').getAttribute("aria-busy") === "true" || host.querySelector('[data-testid="saved-use"]').disabled).toBe(true);
    await act(async () => answer({ ok: true }));
    expect(host.textContent).toBe(SAVED_SAYS.done);
  });
  it("a failure names the value, with Show me", async () => {
    const sendMessage = vi.fn(async (m) => (m.action === "useText" ? { ok: false } : { ok: true }));
    globalThis.chrome = { runtime: { sendMessage } };
    await render(React.createElement(UseSaved, { need }));
    await act(async () => host.querySelector('[data-testid="saved-use"]').click());
    expect(host.textContent).toContain("This box didn't take '4 days'. Pick it on the page.");
    await act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Show me").click());
    expect(sendMessage).toHaveBeenLastCalledWith({ type: "fillAction", tabId: 9, frameId: 0, action: "show", id: "q" });
  });
});

describe("the answer-once card: one main button (FR-602)", () => {
  const need = { id: "q", frameId: 0, label: "Days in office", once: { field_key: "custom.x", value: "4", site: "jobs.ashbyhq.com", wording: "How many days?", answered_at: null } };
  it("Use '4' is the one main button; the rest are behind ⋯", async () => {
    globalThis.chrome = { runtime: { sendMessage: vi.fn(async () => ({ ok: true })) } };
    await render(React.createElement(AnswerOnceCard, { need, tabId: 9 }));
    const shown = [...host.querySelectorAll("button")].map((b) => b.textContent);
    expect(shown).toEqual([onceSays.use("4"), "⋯"]);
    await act(async () => host.querySelector('[data-testid="once-more"]').click());
    expect([...host.querySelectorAll("button")].map((b) => b.textContent)).toContain("Not the same question");
  });
  it("a write the page didn't take names the value", async () => {
    globalThis.chrome = { runtime: { sendMessage: vi.fn(async (m) => (m.action === "useText" ? { ok: false } : { ok: true })) } };
    await render(React.createElement(AnswerOnceCard, { need, tabId: 9 }));
    await act(async () => host.querySelector('[data-testid="once-use"]').click());
    expect(host.querySelector('[data-testid="once-failed"]').textContent).toContain("This box didn't take '4'. Pick it on the page.");
  });
});
