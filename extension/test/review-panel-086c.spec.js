// @vitest-environment happy-dom
// Spec 086 C in the panel: at the review stop (Keep going's, a review page)
// NextPage shows the whole application's list, every page's boxes with their
// sources, guesses first; any other time a "Review this application" button.
// An AI row opens "What the AI saw" for its own step; the user's earlier
// answer can be marked Right; an earlier page's row says to use the site's
// Back button. Nothing in the Review ever asks the page to press anything:
// no Next, no Submit. Invented people only.
import { afterEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { NextPage } from "../panel/src/views/StepMode.tsx";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const SEEN = { frameId: 0, questions: [{ text: "Which shift would you prefer?", options: ["Days", "Nights"] }], prompt: "QUESTIONS\nq1: Which shift would you prefer?", posting: { source: "page", title: "Line Cook" }, resume: null };
const box = (id, question, shown_value, origin, extra = {}) => ({ id, frame: 0, question, shown_value, origin, sure: true, required: false, empty: !shown_value, ...extra });
const RECORD = {
  key: "job:job-1",
  started_at: 1,
  updated_at: 2,
  current: "p3",
  pages: [
    { id: "p1", url: "https://x.example/1", title: "My Information", step: "My Information", boxes: [box("first", "First name", "Wren", { kind: "profile" }), box("cv", "Résumé", "Wren Calloway.pdf", { kind: "resume" })] },
    {
      id: "p2",
      url: "https://x.example/2",
      title: "Questions",
      step: "Questions",
      ai_seen: SEEN,
      boxes: [
        box("shift", "Which shift would you prefer?", "Days", { kind: "ai_guess" }, { sure: false, ai_seen_ref: 1 }),
        box("pt", "Can you work PST business hours?", "Yes, Pacific hours", { kind: "your_answer", site: "jobs.lever.co", answered_at: "2026-12-03T10:00:00Z" }),
        box("tool", "Which tool do you use most?", "Square POS", { kind: "you_typed" }),
      ],
    },
    { id: "p3", url: "https://x.example/3", title: "Review", step: "Review", boxes: [box("why", "Why this kitchen?", "", { kind: "left_for_you" }, { required: true, empty: true }), box("letter", "Cover letter", "Letter.pdf", { kind: "letter" })] },
  ],
};

function chromeWith(record) {
  const sent = [];
  globalThis.chrome = {
    runtime: {
      sendMessage: vi.fn(async (m) => {
        sent.push(m);
        if (m.type === "reviewGet") return { ok: true, on: !!record, record };
        if (m.type === "reviewVerdict") return { ok: true };
        if (m.type === "fillAction") return { ok: true };
        return { ok: false };
      }),
      onMessage: { addListener: () => {}, removeListener: () => {} },
    },
    storage: { session: { get: async () => ({}) }, sync: { get: async () => ({}) }, onChanged: { addListener: () => {}, removeListener: () => {} } },
  };
  return sent;
}

describe("the Review in the panel (086 C)", () => {
  let root = null;
  let host = null;
  const $ = (sel) => host.querySelector(sel);
  const $$ = (sel) => [...host.querySelectorAll(sel)];
  async function render(props) {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root.render(React.createElement(NextPage, { tabId: 7, filling: false, ...props })));
    await act(async () => {});
  }
  afterEach(() => {
    act(() => root?.unmount());
    host?.remove();
    document.body.innerHTML = "";
    delete globalThis.chrome;
  });

  it("at Keep going's review stop: the full list, every page, guesses first, with sources; never a Submit", async () => {
    chromeWith(RECORD);
    await render({ next: null, going: { stopped: "review", steps: 2 } });
    expect($('[data-testid="review"]')).not.toBeNull();
    const rows = $$('[data-testid="review-row"]');
    expect(rows).toHaveLength(7);
    // Guesses first: the AI's guess, the earlier answer, the box left for the user.
    expect(rows.slice(0, 3).map((r) => r.dataset.origin)).toEqual(["ai_guess", "your_answer", "left_for_you"]);
    expect($('[data-testid="review-guesses"]').textContent).toContain("Check these first");
    const chips = $$('[data-testid="review-chip"]').map((c) => c.textContent);
    expect(chips).toEqual(["AI guess", "Your answer on jobs.lever.co (Dec 3, 2026)", "Left for you", "Your profile", "Résumé", "Typed by you", "Cover letter"]);
    // Page 1's boxes are still there at the end.
    expect($('[data-testid="review-rest"]').textContent).toContain("Page 1: My Information");
    expect($('[data-testid="review-rest"]').textContent).toContain("Wren Calloway.pdf");
    expect($('[data-testid="review-bottom"]').textContent).toBe("Check everything, then press Submit yourself.");
    expect([...host.querySelectorAll("button")].some((b) => /submit/i.test(b.textContent))).toBe(false);
  });

  it("on a review page (One page at a time) the list shows under 'Review page reached'", async () => {
    chromeWith(RECORD);
    await render({ next: { review: true } });
    expect($('[data-testid="next-page-review"]')).not.toBeNull();
    expect($$('[data-testid="review-row"]')).toHaveLength(7);
  });

  it("before the review stop: a 'Review this application' button, which opens the list", async () => {
    chromeWith(RECORD);
    await render({ next: { ready: true } });
    expect($('[data-testid="review"]')).toBeNull();
    expect($('[data-testid="review-open"]').textContent).toContain("7 boxes, 3 to check");
    await act(async () => $('[data-testid="review-open"]').click());
    expect($$('[data-testid="review-row"]')).toHaveLength(7);
  });

  it("nothing at all with the switch off (no record)", async () => {
    chromeWith(null);
    await render({ next: null, going: { stopped: "review", steps: 2 } });
    expect(host.textContent).toBe("");
  });

  it("an AI row opens what the AI saw for its own step", async () => {
    chromeWith(RECORD);
    await render({ next: null, going: { stopped: "review", steps: 2 } });
    await act(async () => $('[data-testid="review-ai-seen"]').click());
    const sheet = document.querySelector('[data-testid="ai-seen"]');
    expect(sheet).not.toBeNull();
    expect(sheet.textContent).toContain("Which shift would you prefer?");
  });

  it("Right on the earlier answer is sent; an earlier page says Back; the page on show has Fix (show the box only)", async () => {
    const sent = chromeWith(RECORD);
    await render({ next: null, going: { stopped: "review", steps: 2 } });
    await act(async () => $('[data-testid="review-right"]').click());
    expect(sent.find((m) => m.type === "reviewVerdict")).toMatchObject({ tabId: 7, page: 2, id: "pt", verdict: "right", current: false });
    expect($('[data-testid="review-verdict"]').textContent).toBe("Marked right");
    expect($('[data-testid="review-back"]').textContent).toBe("Change it on page 2 with the site's Back button");
    const fixes = $$('[data-testid="review-fix"]');
    expect(fixes).toHaveLength(2); // page 3's two boxes
    await act(async () => fixes[0].click());
    expect(sent.find((m) => m.type === "fillAction")).toMatchObject({ action: "show", id: "why", frameId: 0 });
  });

  it("no submit-like press from the Review: every button pressed sends only reads, verdicts and Show", async () => {
    const sent = chromeWith(RECORD);
    await render({ next: null, going: { stopped: "review", steps: 2 } });
    for (const b of [...host.querySelectorAll("button")]) await act(async () => b.click());
    const types = new Set(sent.map((m) => m.type));
    // 087 PR 4: the list also reads the user's "same" links (answerOncePairs), a read.
    for (const t of types) expect(["reviewGet", "reviewVerdict", "fillAction", "answerOncePairs"]).toContain(t);
    expect(sent.filter((m) => m.type === "fillAction").every((m) => m.action === "show")).toBe(true);
    expect(sent.some((m) => /next|submit|press|autofill/i.test(`${m.type} ${m.action || ""}`))).toBe(false);
  });
});
