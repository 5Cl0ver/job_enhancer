// @vitest-environment happy-dom
// 071 C-2: cards that answer and learn everything. Every answer given on a
// card goes in AND is kept — and can be taken back for a few seconds with
// Undo (the box as it was, the kept answer as it was). The one sealed AI
// pass's guess is marked "AI's guess" with the line it read, never filled
// from a card without a tap; a box the AI filled is a card to check, and Keep
// makes it the user's own. "What the AI saw" shows exactly what was sent,
// reached by a small link only when the AI was asked. Cards render the same
// with no AI. Invented people and pages only.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { BOX_BUSY } from "../panel/src/lib/chrome.ts";
import { aiLine, buildCards, keepValue, sureCards, toAsk, viaOf } from "../panel/src/lib/quickCards.ts";
import { aiSeenKey, postingLine, readSeen } from "../panel/src/lib/aiSeen.ts";
import { QuickCards } from "../panel/src/views/QuickCards.tsx";
import { resetAnswered } from "../panel/src/lib/justAnswered.ts";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@/lib/suggestion", () => ({ useJobSuggestion: () => ({ suggestion: null, refresh: () => {}, loadedFor: "" }), jobName: () => "" }));
// The panel as the deck sees it; `auth` changes for the account tests (074).
const PANEL = vi.hoisted(() => ({ email: "wren@example.com" }));
vi.mock("@/lib/store", () => ({ usePanel: () => ({ tab: { id: 7, url: "https://apply.fernbrook.example/a", title: "", ctx: { kind: "application" } }, auth: { state: "in", email: PANEL.email } }) }));

const SHIFT = { id: "shift", frameId: 0, label: "Which shift would you prefer?", kind: "radio", reason: "unknown", options: ["Days", "Nights", "Weekends"], personal: false };
const TOOL = { id: "tool", frameId: 0, label: "Which tool do you use most at work?", kind: "text", reason: "unknown", options: [], personal: false };
const FORKLIFT = { id: "fork", frameId: 0, label: "Do you hold a forklift certification?", kind: "radio", reason: "unknown", options: ["Yes", "No"], personal: false };
const AI_YES = { pick: "Yes", sure: false, evidence: "Forklift operator certificate, 2021", basis: "resume" };

describe("buildCards with the AI's reading (071 C)", () => {
  it("an unsure AI pick is pre-marked on its card (never filled), with its own chip and line", () => {
    const [c] = buildCards([{ ...FORKLIFT, ai: AI_YES }]);
    expect(c.pick).toBe("Yes");
    expect(c.aiPick).toBe("Yes");
    expect(c.hint).toBeNull();
    expect(aiLine(c)).toBe("From your résumé: “Forklift operator certificate, 2021”. Not sure: check it.");
    expect(viaOf(c, "Yes")).toBe("ai");
    expect(viaOf(c, "No")).toBeUndefined();
    // Never part of "Use all" (sure by rules only), never asked about again.
    expect(sureCards([c])).toEqual([]);
    expect(toAsk([c])).toEqual([]);
  });

  it("an AI pick that isn't one of the page's choices marks nothing", () => {
    const [c] = buildCards([{ ...FORKLIFT, ai: { ...AI_YES, pick: "Certified" } }]);
    expect(c.pick).toBeNull();
    expect(c.aiPick).toBeNull();
  });

  it("a box to type in: the AI's text is offered", () => {
    const [c] = buildCards([{ ...TOOL, ai: { pick: null, text: "Torque wrench", sure: true, evidence: "daily use of torque wrenches", basis: "posting" } }]);
    expect(c.pick).toBe("Torque wrench");
    expect(aiLine(c)).toBe("From the job posting: “daily use of torque wrenches”");
  });

  it("085 A: an answer read from the user's own profile answer says so", () => {
    const [c] = buildCards([{ ...TOOL, ai: { pick: null, text: "2 weeks", sure: true, evidence: "Notice period: 2 weeks", basis: "profile" } }]);
    expect(aiLine(c)).toBe("From your profile: “Notice period: 2 weeks”");
  });

  it("the user's own earlier answer wins over the AI's", () => {
    const [c] = buildCards([{ ...FORKLIFT, hint: { how: "kept", answer: "No" }, ai: AI_YES }]);
    expect(c.pick).toBe("No");
    expect(c.hint.how).toBe("kept");
  });

  it("no evidence: says the AI isn't sure", () => {
    const [c] = buildCards([{ ...FORKLIFT, ai: { ...AI_YES, evidence: "" } }]);
    expect(aiLine(c)).toBe("The AI isn't sure about this one: check it.");
  });

  it("ai_guess: the box holds the AI's answer; Keep keeps it as the user's own", () => {
    const [c] = buildCards([{ ...FORKLIFT, reason: "check", flag: "ai_guess", value: "Yes", ai: { ...AI_YES, sure: true } }]);
    expect(c.flag).toBe("ai_guess");
    expect(c.pick).toBe("Yes");
    expect(keepValue(c)).toBe("Yes");
  });

  it("ai_disagrees: the rules' answer is in the box and kept by Keep; the AI's reading is said", () => {
    const [c] = buildCards([{ ...SHIFT, reason: "check", flag: "ai_disagrees", value: "Days", ai: { pick: "Nights", sure: false, evidence: "night shift lead", basis: "resume" } }]);
    expect(c.pick).toBe("Days");
    expect(c.aiPick).toBe("Nights");
    expect(keepValue(c)).toBe("Days");
    expect(aiLine(c)).toBe("The AI read this differently: “Nights”, from your résumé: “night shift lead”.");
  });

  it("no AI at all: cards exactly as before (no ai, no flag, no keep)", () => {
    const [c] = buildCards([SHIFT]);
    expect(c).toEqual({ key: "0:shift", need: SHIFT, mode: "answer", choices: ["Days", "Nights", "Weekends"], hint: null, pick: null });
    expect(aiLine(c)).toBe("");
    expect(keepValue(c)).toBeNull();
  });
});

describe("readSeen: what the AI saw, checked", () => {
  const SEEN = {
    at: 1765400000000,
    questions: [{ text: "Do you hold a forklift certification?", options: ["Yes", "No"] }, { text: "Which tool do you use most at work?", options: [] }],
    resume: { id: "r-1", filename: "Wren Calloway - Warehouse.pdf" },
    posting: { source: "saved_job", title: "Warehouse Associate" },
    prompt: "QUESTIONS\nq1: Do you hold a forklift certification? [o1 Yes] [o2 No]",
    tokens_est: 1900,
  };
  it("keeps what the sheet shows", () => {
    const s = readSeen(SEEN);
    expect(s.questions).toHaveLength(2);
    expect(s.resume.filename).toBe("Wren Calloway - Warehouse.pdf");
    expect(s.tokens).toBe(1900);
    expect(postingLine(s.posting)).toBe("Your saved job “Warehouse Associate”");
  });
  it("nothing sent: nothing to show", () => {
    expect(readSeen(null)).toBeNull();
    expect(readSeen({ questions: [], prompt: "" })).toBeNull();
  });
  it("options as {id, label} (the packet's own) read as their labels; no posting said plainly", () => {
    const s = readSeen({ questions: [{ text: "Shift?", options: [{ id: "o1", label: "Days" }] }], prompt: "x", posting: { source: "none" }, resume: null });
    expect(s.questions[0].options).toEqual(["Days"]);
    expect(s.resume).toBeNull();
    expect(postingLine(s.posting)).toBe("No job posting was sent");
  });
  it("the key is the tab's", () => expect(aiSeenKey(7)).toBe("je_ai_seen:7"));
  it("085 A: the profile answers that went are listed, read from the message itself", () => {
    const prompt = ["QUESTIONS:", "q1 (choice): Open to moving?", "  o1: Yes", "  KNOWN Willing to relocate: Yes", "q2 (text): Notice?", "  KNOWN Notice period: 2 weeks", "  KNOWN Willing to relocate: Yes"].join("\n");
    expect(readSeen({ ...SEEN, prompt }).facts).toEqual(["Willing to relocate: Yes", "Notice period: 2 weeks"]);
    expect(readSeen(SEEN).facts).toEqual([]);
  });
});

// ---- The deck, rendered ----------------------------------------------------

function chromeWith(reply, session = {}) {
  const sent = [];
  globalThis.chrome = {
    runtime: {
      sendMessage: vi.fn(async (m) => {
        sent.push(m);
        return reply(m);
      }),
    },
    storage: {
      session: { get: vi.fn(async (k) => (k in session ? { [k]: session[k] } : {})) },
      onChanged: { addListener: () => {}, removeListener: () => {} },
    },
    tabs: { create: () => {} },
  };
  return sent;
}

describe("the deck (071 C)", () => {
  let root = null;
  let host = null;
  const $ = (sel) => host.querySelector(sel);
  const buttonNamed = (text) => [...host.querySelectorAll("button")].find((b) => b.textContent.trim().startsWith(text));
  async function render(needs) {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root.render(React.createElement(QuickCards, { needs, filling: false })));
  }
  afterEach(() => {
    act(() => root?.unmount());
    host?.remove();
    resetAnswered();
    PANEL.email = "wren@example.com";
    vi.useRealTimers();
    delete globalThis.chrome;
  });

  it("the AI's guess shows its chip and the line it read; a card with no AI shows neither", async () => {
    chromeWith(() => ({ ok: true, on: false, suggestions: {} }));
    await render([{ ...FORKLIFT, ai: AI_YES }]);
    const chip = $('[data-testid="quick-ai-chip"]');
    expect(chip.textContent).toBe("AI's guess");
    expect(chip.closest("button").textContent).toContain("Yes");
    expect($('[data-testid="quick-ai-evidence"]').textContent).toContain("Forklift operator certificate, 2021");
    act(() => root.unmount());
    host.remove();
    await render([FORKLIFT]);
    expect($('[data-testid="quick-ai-chip"]')).toBeNull();
    expect($('[data-testid="quick-ai-evidence"]')).toBeNull();
    expect($('[data-testid="quick-keep"]')).toBeNull();
  });

  it("one card at a time, with a clear count, and every tap target ≥ 44 px", async () => {
    chromeWith(() => ({ ok: true, on: false, suggestions: {} }));
    await render([SHIFT, TOOL, FORKLIFT]);
    expect($('[data-testid="quick-count"]').textContent).toBe("1 of 3");
    expect(host.querySelectorAll('[data-testid="quick-card"]')).toHaveLength(1);
    for (const b of host.querySelectorAll("button")) expect(b.className).toMatch(/\b(h-11|size-11|min-h-11|min-h-12|h-12)\b/);
  });

  it("a tap fills and is kept; its Undo takes back the box AND the kept answer", async () => {
    vi.useFakeTimers();
    const sent = chromeWith((m) => (m.type === "fillAction" && m.action === "fix" ? { ok: true, saved: ["which shift would you prefer"] } : m.type === "fillAction" && m.action === "undo" ? { undone: 1, failed: [] } : m.type === "undoSavedAnswer" ? { ok: true } : { ok: true, on: false, suggestions: {} }));
    await render([SHIFT, TOOL]);
    await act(async () => buttonNamed("Nights").click());
    const fix = sent.find((m) => m.action === "fix");
    expect(fix).toMatchObject({ type: "fillAction", tabId: 7, id: "shift", value: "Nights", remember: true, exact: true });
    expect($('[data-testid="quick-undo"]').textContent).toContain("“Nights” went in and is kept for next time.");
    await act(async () => $('[data-testid="quick-undo-go"]').click());
    expect(sent.find((m) => m.action === "undo")).toMatchObject({ type: "fillAction", tabId: 7, frameId: 0, id: "shift" });
    expect(sent.find((m) => m.type === "undoSavedAnswer")).toEqual({ type: "undoSavedAnswer", tabId: 7, question_key: "which shift would you prefer", account: "wren@example.com" });
    expect($('[data-testid="quick-undo"]').textContent).toBe("Undone. It isn't kept.");
    // Said until the next answer or page (074), never wiped by a timer.
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect($('[data-testid="quick-undo"]').textContent).toBe("Undone. It isn't kept.");
  });

  it("074: Undo stays until the page changes, never gone after a few seconds", async () => {
    vi.useFakeTimers();
    chromeWith((m) => (m.type === "fillAction" ? { ok: true, saved: [] } : { ok: true, on: false, suggestions: {} }));
    await render([TOOL, SHIFT]);
    const input = $('input[aria-label^="Answer for"]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "Torque wrench");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => host.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect($('[data-testid="quick-undo-go"]')).not.toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect($('[data-testid="quick-undo-go"]')).not.toBeNull();
  });

  it("074: each answer keeps its own Undo in 'Just answered', and a redraw of the cards keeps them", async () => {
    const sent = chromeWith((m) => (m.type === "fillAction" && m.action === "fix" ? { ok: true, saved: [`k-${m.id}`] } : m.type === "fillAction" && m.action === "undo" ? { undone: 1, failed: [] } : m.type === "undoSavedAnswer" ? { ok: true } : { ok: true, on: false, suggestions: {} }));
    await render([SHIFT, FORKLIFT]);
    await act(async () => buttonNamed("Nights").click());
    // The next card: the first answer's Undo is still there.
    await act(async () => $('[data-testid="quick-skip"]').click());
    await act(async () => buttonNamed("Yes").click());
    expect(host.querySelectorAll('[data-testid="quick-undo-go"]')).toHaveLength(2);
    // The panel redraws the cards (a refill): the list is kept.
    act(() => root.unmount());
    host.remove();
    await render([]);
    const rows = [...host.querySelectorAll('[data-testid="quick-undo"]')].map((r) => r.textContent);
    expect(rows[0]).toContain("“Yes” went in");
    expect(rows[1]).toContain("“Nights” went in");
    // The older one's Undo takes back THAT box and its kept answer.
    await act(async () => host.querySelectorAll('[data-testid="quick-undo-go"]')[1].click());
    expect(sent.filter((m) => m.action === "undo").map((m) => m.id)).toEqual(["shift"]);
    expect(sent.filter((m) => m.type === "undoSavedAnswer").map((m) => m.question_key)).toEqual(["k-shift"]);
  });

  it("074: a profile card's answer has an Undo too: the box, and the profile field as it was", async () => {
    const SALARY = { id: "pay", frameId: 0, label: "Desired salary", kind: "text", reason: "no_data", key: "desired_salary", options: [], personal: false };
    const sent = chromeWith((m) => (m.type === "addToProfile" ? { ok: true, filled: true, previous: null, answered: 75000, account: "wren@example.com" } : m.type === "fillAction" && m.action === "undo" ? { undone: 1, failed: [] } : m.type === "undoProfileAnswer" ? { ok: true } : { ok: true, on: false, suggestions: {} }));
    await render([SALARY]);
    const input = $('input[aria-label^="Answer for"]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "75000");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => host.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect($('[data-testid="quick-undo"]').textContent).toContain("“75000” went in and is in your profile.");
    await act(async () => $('[data-testid="quick-undo-go"]').click());
    expect(sent.find((m) => m.action === "undo")).toMatchObject({ id: "pay" });
    expect(sent.find((m) => m.type === "undoProfileAnswer")).toEqual({ type: "undoProfileAnswer", tabId: 7, key: "desired_salary", previous: null, answered: 75000, account: "wren@example.com" });
    expect($('[data-testid="quick-undo"]').textContent).toBe("Undone. Your profile is as it was.");
  });

  it("074: a profile changed since is left as it is, and said", async () => {
    const SALARY = { id: "pay", frameId: 0, label: "Desired salary", kind: "text", reason: "no_data", key: "desired_salary", options: [], personal: false };
    chromeWith((m) => (m.type === "addToProfile" ? { ok: true, filled: true, previous: null, answered: 75000, account: "wren@example.com" } : m.type === "fillAction" && m.action === "undo" ? { undone: 1, failed: [] } : m.type === "undoProfileAnswer" ? { ok: true, changed: true } : { ok: true, on: false, suggestions: {} }));
    await render([SALARY]);
    const input = $('input[aria-label^="Answer for"]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "75000");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => host.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await act(async () => $('[data-testid="quick-undo-go"]').click());
    expect($('[data-testid="quick-undo"]').textContent).toBe("Undone on the page. Your profile changed since: left as it is.");
  });

  it("074: another account signed in on this tab never sees (or undoes) the last one's answers", async () => {
    const sent = chromeWith((m) => (m.type === "fillAction" && m.action === "fix" ? { ok: true, saved: ["k1"] } : m.type === "fillAction" && m.action === "undo" ? { undone: 1, failed: [] } : { ok: true, on: false, suggestions: {} }));
    await render([SHIFT]);
    await act(async () => buttonNamed("Days").click());
    expect(host.querySelectorAll('[data-testid="quick-undo-go"]')).toHaveLength(1);
    // Signed out, another person signs in on the same tab.
    act(() => root.unmount());
    host.remove();
    PANEL.email = "someone.else@example.com";
    await render([SHIFT]);
    expect(host.querySelectorAll('[data-testid="quick-undo"]')).toHaveLength(0);
    expect(sent.some((m) => m.type === "undoSavedAnswer" || (m.type === "fillAction" && m.action === "undo"))).toBe(false);
  });

  it("074: a box Undo didn't put back (changed since, or the page moved on) touches nothing else", async () => {
    const sent = chromeWith((m) => (m.type === "fillAction" && m.action === "fix" ? { ok: true, saved: ["k1"] } : m.type === "fillAction" && m.action === "undo" ? { undone: 0, failed: [] } : { ok: true, on: false, suggestions: {} }));
    await render([SHIFT]);
    await act(async () => buttonNamed("Days").click());
    await act(async () => $('[data-testid="quick-undo-go"]').click());
    expect(sent.some((m) => m.type === "undoSavedAnswer" || m.type === "undoProfileAnswer")).toBe(false);
    expect($('[data-testid="quick-undo"]').textContent).toBe("Not undone: the box changed since. Nothing else was changed.");
  });

  it("Undo with nothing on record for the kept answer says it didn't change (never 'It isn't kept')", async () => {
    chromeWith((m) => (m.type === "fillAction" && m.action === "fix" ? { ok: true, saved: ["k1"] } : m.type === "fillAction" && m.action === "undo" ? { undone: 1, failed: [] } : m.type === "undoSavedAnswer" ? { ok: true, untouched: true } : { ok: true, on: false, suggestions: {} }));
    await render([SHIFT]);
    await act(async () => buttonNamed("Days").click());
    await act(async () => $('[data-testid="quick-undo-go"]').click());
    expect($('[data-testid="quick-undo"]').textContent).toBe("Undone on the page. Your kept answer didn't change.");
  });

  it("Undo while the box is still busy says so (071 P) and never forgets the kept answer", async () => {
    const sent = chromeWith((m) => (m.type === "fillAction" && m.action === "fix" ? { ok: true, saved: ["k1"] } : m.type === "fillAction" && m.action === "undo" ? { ok: false, busy: true, reason: "busy" } : { ok: true, on: false, suggestions: {} }));
    await render([SHIFT]);
    await act(async () => buttonNamed("Days").click());
    await act(async () => $('[data-testid="quick-undo-go"]').click());
    expect($('[data-testid="quick-undo"]').textContent).toBe(BOX_BUSY);
    expect(sent.some((m) => m.type === "undoSavedAnswer")).toBe(false);
  });

  it("Keep on the AI's guess makes it the user's own answer (filled, kept, from the AI)", async () => {
    const sent = chromeWith((m) => (m.type === "fillAction" ? { ok: true, saved: ["do you hold a forklift certification"] } : { ok: true, on: false, suggestions: {} }));
    await render([{ ...FORKLIFT, reason: "check", flag: "ai_guess", value: "Yes", ai: { ...AI_YES, sure: true } }]);
    expect($('[data-testid="quick-card"]').textContent).toContain("in the box");
    await act(async () => $('[data-testid="quick-keep"]').click());
    expect(sent.find((m) => m.action === "fix")).toMatchObject({ value: "Yes", remember: true, exact: true, via: "ai" });
  });

  it("Skip on the last card puts the deck away (still listed under Need you)", async () => {
    chromeWith(() => ({ ok: true, on: false, suggestions: {} }));
    await render([SHIFT]);
    expect($('[data-testid="quick-skip"]').disabled).toBe(false);
    await act(async () => $('[data-testid="quick-skip"]').click());
    expect($('[data-testid="quick-cards"]')).toBeNull();
  });

  it("'What the AI saw' is a small link only when the AI was asked; it opens the sheet", async () => {
    chromeWith(() => ({ ok: true, on: false, suggestions: {} }));
    await render([SHIFT]);
    expect($('[data-testid="ai-seen-link"]')).toBeNull();
    act(() => root.unmount());
    host.remove();
    chromeWith(() => ({ ok: true, on: false, suggestions: {} }), {
      [aiSeenKey(7)]: { questions: [{ text: "Which shift would you prefer?", options: ["Days", "Nights", "Weekends"] }], resume: { id: "r-1", filename: "Wren Calloway.pdf" }, posting: { source: "page", title: "Line Cook" }, prompt: "QUESTIONS\nq1: Which shift would you prefer?", tokens_est: 900 },
    });
    await render([SHIFT]);
    await act(async () => {});
    await act(async () => $('[data-testid="ai-seen-link"]').click());
    const sheet = document.querySelector('[data-testid="ai-seen"]');
    expect(sheet.getAttribute("role")).toBe("dialog");
    expect(sheet.textContent).toContain("Which shift would you prefer?");
    expect(sheet.textContent).toContain("Days · Nights · Weekends");
    expect(sheet.textContent).toContain("Résumé: Wren Calloway.pdf");
    expect(sheet.textContent).toContain("This page's posting “Line Cook”");
    expect(sheet.querySelector("pre").textContent).toBe("QUESTIONS\nq1: Which shift would you prefer?");
    await act(async () => [...sheet.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Close").click());
    expect(document.querySelector('[data-testid="ai-seen"]')).toBeNull();
  });
});
