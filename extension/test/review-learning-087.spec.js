// @vitest-environment happy-dom
// Spec 087 PR 4 in the panel's Review (T405 T406): a row a "same" link
// filled says "Filled because you said same on <date>" and its Undo takes
// the link back; Right / Not the same question still go out as verdicts; a
// row the user changed offers "Use this new answer everywhere?" or "Update
// your profile?", and only that tap saves anything. Nothing presses the
// page's Submit. Invented people only.
import { afterEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { Review } from "../panel/src/views/Review.tsx";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const box = (id, question, shown_value, origin, extra = {}) => ({ id, frame: 0, question, shown_value, origin, sure: true, required: false, empty: !shown_value, ...extra });
const PAIR = { id: "0b0e7a0c-1111-4222-8333-944455556666", question: "Would you consider moving to another city?", field_key: "custom.k1", verdict: "same", by: "you", updated_at: "2026-12-05T10:00:00Z" };
const RECORD = {
  key: "job:job-1",
  started_at: 1,
  updated_at: 2,
  current: "p1",
  pages: [
    {
      id: "p1",
      url: "https://x.example/1",
      title: "Questions",
      step: "Questions",
      boxes: [
        box("move", "Would you consider moving to another city?", "Yes", { kind: "profile" }, { source: "profile" }),
        box("pt", "Can you work PST business hours?", "Yes", { kind: "your_answer", site: "jobs.alpha.example" }, { pair: { field_key: "custom.k2", wording: "Are you comfortable working Pacific hours?" } }),
        box("wk", "Are you open to weekend shifts?", "Only Sundays", { kind: "you_typed" }, { pair: { field_key: "custom.k3" } }),
        box("ph", "Phone", "503-555-0199", { kind: "you_typed" }, { profile_key: "phone" }),
        box("ssn", "Social security number", "••••", { kind: "you_typed" }, { profile_key: "ssn" }),
      ],
    },
  ],
};

function chromeWith(pairs = [PAIR]) {
  const sent = [];
  globalThis.chrome = {
    runtime: {
      sendMessage: vi.fn(async (m) => {
        sent.push(m);
        if (m.type === "answerOncePairs") return { ok: true, pairs };
        return { ok: true };
      }),
      onMessage: { addListener: () => {}, removeListener: () => {} },
    },
    storage: { session: { get: async () => ({}) }, sync: { get: async () => ({}) }, onChanged: { addListener: () => {}, removeListener: () => {} } },
  };
  return sent;
}

describe("the Review teaches (087 PR 4)", () => {
  let root = null;
  let host = null;
  const $ = (sel) => host.querySelector(sel);
  const $$ = (sel) => [...host.querySelectorAll(sel)];
  const row = (id) => $$('[data-testid="review-row"]').find((r) => r.textContent.includes(id));
  async function render() {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root.render(React.createElement(Review, { rec: RECORD, tabId: 7 })));
    await act(async () => {});
  }
  afterEach(() => {
    act(() => root?.unmount());
    host?.remove();
    document.body.innerHTML = "";
    delete globalThis.chrome;
  });

  it("a row a 'same' link filled says so, and Undo takes the link back", async () => {
    const sent = chromeWith();
    await render();
    const r = row("moving to another city");
    expect(r.querySelector('[data-testid="review-same-link"]').textContent).toBe("Filled because you said same on Dec 5, 2026.");
    await act(async () => r.querySelector('[data-testid="review-undo-same"]').click());
    expect(sent.find((m) => m.type === "reviewUndoSame")).toMatchObject({ tabId: 7, pairId: PAIR.id, id: "move", frame: 0, current: true });
    expect(r.querySelector('[data-testid="review-undone"]').textContent).toContain("won't fill by itself again");
    expect(r.querySelector('[data-testid="review-undo-same"]')).toBe(null);
  });

  it("no link chip without the user's own 'same'", async () => {
    chromeWith([{ ...PAIR, by: "ai" }]);
    await render();
    expect($('[data-testid="review-same-link"]')).toBe(null);
  });

  it("Not the same question on a reused answer is sent as a verdict", async () => {
    const sent = chromeWith();
    await render();
    await act(async () => row("PST business hours").querySelector('[data-testid="review-not-same"]').click());
    expect(sent.find((m) => m.type === "reviewVerdict")).toMatchObject({ tabId: 7, id: "pt", verdict: "not_same", current: true });
  });

  it("a changed custom answer offers 'Use this new answer everywhere?', only on the tap", async () => {
    const sent = chromeWith();
    await render();
    expect(sent.some((m) => m.type === "reviewUpdateAnswer")).toBe(false);
    const r = row("weekend shifts");
    const b = r.querySelector('[data-testid="review-offer"]');
    expect(b.textContent).toBe("Use this new answer everywhere?");
    await act(async () => b.click());
    expect(sent.find((m) => m.type === "reviewUpdateAnswer")).toEqual({ type: "reviewUpdateAnswer", tabId: 7, field_key: "custom.k3", question: "Are you open to weekend shifts?", value: "Only Sundays" });
    expect(r.querySelector('[data-testid="review-offer-done"]')).not.toBe(null);
  });

  it("a changed profile box offers 'Update your profile?'; a masked one offers nothing", async () => {
    const sent = chromeWith();
    await render();
    const b = row("Phone").querySelector('[data-testid="review-offer"]');
    expect(b.textContent).toBe("Update your profile?");
    await act(async () => b.click());
    expect(sent.find((m) => m.type === "reviewUpdateProfile")).toEqual({ type: "reviewUpdateProfile", tabId: 7, key: "phone", value: "503-555-0199" });
    expect(row("Social security").querySelector('[data-testid="review-offer"]')).toBe(null);
  });

  it("every button sends only reads, verdicts, Show, Undo and the user's own saves: never a press", async () => {
    const sent = chromeWith();
    await render();
    for (const b of $$("button")) await act(async () => b.click());
    for (const m of sent) expect(["answerOncePairs", "reviewVerdict", "fillAction", "reviewUndoSame", "reviewUpdateAnswer", "reviewUpdateProfile"]).toContain(m.type);
    expect(sent.filter((m) => m.type === "fillAction").every((m) => m.action === "show")).toBe(true);
    expect(sent.some((m) => /next|submit|press|autofill/i.test(`${m.type} ${m.action || ""}`))).toBe(false);
  });
});
