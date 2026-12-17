// Answer once made safe (spec 087 PR 1, T108): two calls a page and the AI
// never fills. Phase 1 (the rules) comes at once; phase 2 (the AI's cards)
// later, without holding up the fill, and only ever as cards on rows still
// open. Runs on the recorded real Lever page of the 086 A tests (every
// personal value taken out) with a fake background.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Window } from "happy-dom";
import { decideBox } from "../src/autofill/answerOnce.js";
import { AI_DEADLINE_MS, createAnswerOnce } from "../src/background/answerOnce.js";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { createSession } from "../src/autofill/session.js";

const FROM = { site: "jobs.alpha-hire.example", wording: "Do you hold a Series 7?", answered_at: "2026-12-02T10:00:00+00:00" };
const row = (id, extra = {}) => ({ box: id, field_key: "custom.abcdefgh", value: "Yes", from: FROM, ...extra });

describe("the AI never fills", () => {
  it("a row the AI offered is a card even when it says fill", () => {
    expect(decideBox({ kind: "radio", options: ["Yes", "No"] }, row("b1", { decision: "fill", source: "ai" }))).toEqual({ action: "card", why: "ai" });
  });
  it("a rules fill that fits still fills", () => {
    expect(decideBox({ kind: "radio", options: ["Yes", "No"] }, row("b1", { decision: "fill", source: "rules" }))).toEqual({ action: "fill", value: "Yes" });
  });
});

describe("the background's two calls", () => {
  const rows = [
    { id: "1", question: "Can you work PST hours?", kind: "text" },
    { id: "2", question: "Series 7?", kind: "radio", options: ["Yes", "No"] },
  ];
  it("phase 1 posts to the rules, phase 2 to the AI and keeps only cards", async () => {
    const paths = [];
    const a = createAnswerOnce({
      post: async () => (paths.push("rules"), { on: true, ai: "later", past: 3, boxes: [row("1", { decision: "card" })] }),
      postAi: async () => (paths.push("ai"), { on: true, ai: "used", past: 3, boxes: [row("1", { decision: "card", source: "ai" }), row("2", { decision: "fill", source: "ai" })] }),
    });
    const first = await a.ask(rows);
    expect(first.ai).toBe("later");
    expect(Object.keys(first.decisions)).toEqual(["1"]);
    const second = await a.askAi(rows);
    expect(paths).toEqual(["rules", "ai"]);
    expect(Object.keys(second.decisions)).toEqual(["1"]); // the "fill" is dropped
  });
  it("phase 2 waits longer than phase 1 (the app gives the AI 8 s)", async () => {
    expect(AI_DEADLINE_MS).toBeGreaterThanOrEqual(8_000);
    const slow = createAnswerOnce({
      post: async () => ({ on: true, boxes: [] }),
      postAi: () => new Promise((r) => setTimeout(() => r({ on: true, boxes: [] }), 200)),
      aiDeadlineMs: 10,
    });
    expect((await slow.askAi(rows)).reason).toBe("timeout");
  });
  it("no phase 2 wired: an answer, never a throw", async () => {
    const a = createAnswerOnce({ post: async () => ({ on: true, boxes: [] }) });
    expect((await a.askAi(rows)).reason).toBe("unavailable");
  });
});

// ── the session, on a recorded real page ──────────────────────────────────
const PAGE = readFileSync(new URL("./fixtures/answer-once-wealthfront-r2.html", import.meta.url), "utf8");
const VALUES = profileValues({ first_name: "Wren", last_name: "Calloway" }, "wren@example.com");

function twoPhaseSession({ ai = "later", rules = () => null, cards = () => null, aiDelay = 0 } = {}) {
  const w = new Window({ url: "https://jobs.lever.co/wealthfront/0000/apply" });
  w.document.write(PAGE);
  const sent = [];
  const s = createSession({
    doc: w.document,
    send: async (msg) => {
      sent.push(msg);
      const pick = (decide) => {
        const decisions = {};
        for (const r of msg.rows) {
          const d = decide(r);
          if (d) decisions[r.id] = { box: r.id, ...d };
        }
        return decisions;
      };
      if (msg.type === "answerOnce") return { ok: true, on: true, reason: null, decisions: pick(rules), past: 5, ai };
      if (msg.type === "answerOnceAi") {
        if (aiDelay) await new Promise((r) => setTimeout(r, aiDelay));
        return { ok: true, on: true, reason: null, decisions: pick(cards), past: 5, ai: "used" };
      }
      if (msg.type === "fillAssist") return { ok: true, asked: msg.rows.length, reason: null, answers: {}, skipped: {} };
      return { ok: true };
    },
    visible: () => true,
    userEdited: () => false,
  });
  const run = async () => {
    const { leftovers } = await s.fillKnown({ values: VALUES, answers: [], taught: [] });
    return s.answerOnce(leftovers, { company: "Wealthfront" });
  };
  return { s, doc: w.document, sent, run };
}

describe("answer once in two phases on a recorded Lever page", () => {
  it("phase 1 returns before the AI answers; the AI's card is added when it arrives", async () => {
    const { s, run, sent } = twoPhaseSession({
      cards: (r) => (r.question.includes("Series 7") ? { decision: "card", why: "ai", source: "ai", field_key: "custom.series7", value: "Yes", from: FROM } : null),
      aiDelay: 50,
    });
    const once = await run();
    expect(once.filled).toBe(0);
    expect(once.later).toBeInstanceOf(Promise);
    // Not there yet: the fill wasn't held up.
    expect(s.report().need_you.find((n) => /Series 7/.test(n.label))?.once).toBeUndefined();
    expect(await once.later).toBe(1);
    const need = s.report().need_you.find((n) => /Series 7/.test(n.label));
    expect(need.once).toMatchObject({ value: "Yes", site: FROM.site, source: "ai" });
    expect(sent.filter((m) => m.type === "answerOnceAi")).toHaveLength(1);
  });

  it("an AI 'fill' is never written to the page", async () => {
    const { s, doc, run } = twoPhaseSession({
      cards: (r) => (r.question.includes("Series 7") ? { decision: "fill", why: "sure", source: "ai", field_key: "custom.series7", value: "Yes", from: FROM } : null),
    });
    const once = await run();
    expect(await once.later).toBe(0);
    expect([...doc.querySelectorAll('input[type="radio"]')].some((r) => r.checked)).toBe(false);
    expect(s.report().entries.some((e) => /Series 7/.test(e.label))).toBe(false);
  });

  it("no phase 2 when the app says the AI is off", async () => {
    const { run, sent } = twoPhaseSession({ ai: "off" });
    const once = await run();
    expect(once.later).toBeUndefined();
    expect(sent.some((m) => m.type === "answerOnceAi")).toBe(false);
  });

  it("a new press makes a late answer of the last one count for nothing", async () => {
    const { s, run } = twoPhaseSession({
      cards: (r) => (r.question.includes("Series 7") ? { decision: "card", why: "ai", source: "ai", field_key: "custom.series7", value: "Yes", from: FROM } : null),
      aiDelay: 50,
    });
    const first = await run();
    await s.answerOnce([], {}); // the next press starts
    expect(await first.later).toBe(0);
  });
});
