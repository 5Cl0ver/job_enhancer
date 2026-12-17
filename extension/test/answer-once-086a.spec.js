// Answer once (spec 086 A): the page's side, the background's side, and what
// a meaning fill teaches. The session part runs on three question blocks
// copied from a recorded real Lever page (test/fixtures/answer-once-
// wealthfront-r2.html, every personal value taken out) with a fake background.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Window } from "happy-dom";
import { cardText, decideBox, fitValue, numberInRange, onceVerdicts, originOf, rowFor } from "../src/autofill/answerOnce.js";
import { createAnswerOnce } from "../src/background/answerOnce.js";
import { linkedBy, noticeFrom, savesFor } from "../src/autofill/profile/save.js";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { createSession } from "../src/autofill/session.js";

const FROM = { site: "jobs.alpha-hire.example", wording: "Do you hold a Series 7?", answered_at: "2026-12-02T10:00:00+00:00" };
const fill = (value, extra = {}) => ({ box: "b1", decision: "fill", why: "sure", field_key: "custom.abcdefgh", value, from: FROM, ...extra });

describe("fitValue: closed-world only", () => {
  it("a bare Yes fits a bare Yes", () => {
    expect(decideBox({ kind: "radio", options: ["Yes", "No"] }, fill("Yes"))).toEqual({ action: "fill", value: "Yes" });
  });
  it('"Yes" never becomes "Yes, with sponsorship": a card', () => {
    expect(decideBox({ kind: "radio", question: "Can you start soon?", options: ["Yes, with sponsorship", "No"] }, fill("Yes"))).toMatchObject({ action: "card" });
  });
  it("an option that isn't there: a card", () => {
    expect(decideBox({ kind: "select", options: ["Red", "Blue"] }, fill("Green"))).toEqual({ action: "card", why: "no_fit" });
  });
  it("a group: every stored item must fit, else a card", () => {
    const box = { kind: "checkbox_list", options: ["Python", "Go", "Rust"] };
    expect(decideBox(box, fill("Python, Go", { values: ["Python", "Go"] }))).toEqual({ action: "fill", value: "Python, Go" });
    expect(decideBox(box, fill("Python, Java", { values: ["Python", "Java"] }))).toEqual({ action: "card", why: "partial" });
  });
  it("a plain number into exactly one range; a range label never", () => {
    const labels = ["0-2 years", "3-5 years", "6+ years"];
    expect(numberInRange("4", labels)).toBe(1);
    expect(numberInRange("3-5", labels)).toBe(-1);
    expect(numberInRange("4", ["1-4", "4-8"])).toBe(-1); // two ranges: unsure
    expect(fitValue({ kind: "select", options: labels }, { value: "4" })).toEqual({ ok: true, value: "3-5 years" });
    expect(fitValue({ kind: "select", options: labels }, { value: "3-5" })).toEqual({ ok: false, why: "no_fit" });
  });
  it("free text over 200 characters: a card, never a fill", () => {
    expect(decideBox({ kind: "text" }, fill("x".repeat(201)))).toEqual({ action: "card", why: "long" });
    expect(decideBox({ kind: "text" }, fill("ZQX-unique-7731"))).toEqual({ action: "fill", value: "ZQX-unique-7731" });
  });
  it("the app's card stays a card; none is none", () => {
    expect(decideBox({ kind: "text" }, { ...fill("Yes"), decision: "card", why: "verb" })).toEqual({ action: "card", why: "verb" });
    expect(decideBox({ kind: "text" }, { box: "b1", decision: "none" })).toEqual({ action: "none" });
  });
});

describe("the card and the origin", () => {
  it("says where, when and what was asked", () => {
    expect(cardText({ site: FROM.site, answered_at: FROM.answered_at, wording: FROM.wording, value: "Yes" })).toBe('On jobs.alpha-hire.example (Dec 2, 2026) you answered "Do you hold a Series 7?": Yes. Use it here?');
    expect(originOf(fill("Yes"))).toEqual({ kind: "your_answer", site: FROM.site, answered_at: FROM.answered_at });
  });
  it("a row carries words, kind and choices only", () => {
    expect(rowFor({ id: 7, question: "  Do you  hold a Series 7? ", kind: "radio" }, [{ label: "Yes" }, "No", ""])).toEqual({ id: "7", question: "Do you hold a Series 7?", kind: "radio", options: ["Yes", "No"] });
    expect(rowFor({ id: 1, question: "" })).toBeNull();
  });
});

describe("what a meaning fill teaches (R10, R11)", () => {
  it("kept as it was: same by ai; changed: different by ai; emptied: nothing", () => {
    expect(
      onceVerdicts([
        { question: "Q1?", field_key: "custom.a", filled: "Yes", now: "Yes" },
        { question: "Q2?", field_key: "custom.b", filled: "Yes", now: "No" },
        { question: "Q3?", field_key: "custom.c", filled: "Yes", now: "" },
      ]),
    ).toEqual([
      { question: "Q1?", field_key: "custom.a", verdict: "same", by: "ai" },
      { question: "Q2?", field_key: "custom.b", verdict: "different", by: "ai" },
    ]);
  });
  it("the layer `meaning` is never a rule's link: kept → ai, confirmed → you", () => {
    expect(linkedBy("meaning")).toBe("ai");
    expect(linkedBy("pattern")).toBe("rule");
    const out = noticeFrom([
      { field_key: "custom.a", layer: "meaning", decision: "unknown", wording: "Can you work PST hours?", kind: "text", value: "Yes", kept: true, typed: false },
      { field_key: "custom.b", layer: "meaning", decision: "unknown", wording: "Do you have a Series 7?", kind: "radio", value: "Yes", kept: false, typed: false, meaning_confirmed: true },
    ]);
    expect(out.kept).toEqual([{ field_key: "custom.a", wording: "Can you work PST hours?", layer: "meaning" }]);
    expect(out.meaning_confirmed).toEqual([{ field_key: "custom.b", wording: "Do you have a Series 7?" }]);
    const { entries } = savesFor({ site: "x.example", ...out }, { copy: { fields: {} }, today: "2026-12-17" });
    expect(entries.map((e) => [e.field_key, e.linked_by])).toEqual([
      ["custom.a", "ai"],
      ["custom.b", "you"],
    ]);
  });
});

describe("the background's side", () => {
  const rows = [
    { id: "1", question: "Can you work PST hours?", kind: "text" },
    { id: "2", question: "Series 7?", kind: "radio", options: ["Yes", "No"] },
  ];
  it("only the boxes asked about, only fill or card", async () => {
    const a = createAnswerOnce({
      post: async () => ({ on: true, past: 3, boxes: [fill("Yes", { box: "1" }), { box: "2", decision: "none" }, fill("X", { box: "9" })] }),
    });
    const got = await a.ask(rows);
    expect(Object.keys(got.decisions)).toEqual(["1"]);
    expect(got.on).toBe(true);
  });
  it("no past questions: not asked again for a while", async () => {
    let calls = 0;
    let t = 0;
    const a = createAnswerOnce({ now: () => t, post: async () => (calls++, { on: true, past: 0, boxes: [] }) });
    await a.ask(rows);
    expect((await a.ask(rows)).reason).toBe("no_past");
    expect(calls).toBe(1);
    t = 6 * 60_000;
    await a.ask(rows);
    expect(calls).toBe(2);
  });
  it("off, a failure or a timeout: an answer, never a throw", async () => {
    expect((await createAnswerOnce({ post: async () => ({ on: false }) }).ask(rows)).reason).toBe("off");
    expect((await createAnswerOnce({ post: async () => Promise.reject(new Error("x")) }).ask(rows)).reason).toBe("unavailable");
    const slow = createAnswerOnce({ deadlineMs: 10, post: () => new Promise((r) => setTimeout(() => r({ on: true }), 200)) });
    expect((await slow.ask(rows)).reason).toBe("timeout");
  });
});

// ── the session, on a recorded real page ──────────────────────────────────
const PAGE = readFileSync(new URL("./fixtures/answer-once-wealthfront-r2.html", import.meta.url), "utf8");
const VALUES = profileValues({ first_name: "Wren", last_name: "Calloway" }, "wren@example.com");
const PACIFIC = "I am currently located on the West Coast (PST/PDT)";

function onceSession(decide) {
  const w = new Window({ url: "https://jobs.lever.co/wealthfront/0000/apply" });
  w.document.write(PAGE);
  const sent = [];
  const s = createSession({
    doc: w.document,
    send: async (msg) => {
      sent.push(msg);
      if (msg.type === "answerOnce") {
        const decisions = {};
        for (const row of msg.rows) {
          const d = decide(row);
          if (d) decisions[row.id] = { box: row.id, ...d };
        }
        return { ok: true, on: true, reason: null, decisions, past: 5 };
      }
      if (msg.type === "fillAssist") return { ok: true, asked: msg.rows.length, reason: null, answers: {}, skipped: {} };
      return { ok: true };
    },
    visible: () => true,
    userEdited: () => false,
  });
  const run = async () => {
    const { leftovers } = await s.fillKnown({ values: VALUES, answers: [], taught: [] });
    const once = await s.answerOnce(leftovers, { company: "Wealthfront" });
    await s.assist(leftovers, { ats: "lever", resume_id: "8f14e45f-ceea-467f-a4f4-1f7c2a5b9d10" });
    return once;
  };
  const asked = (type) => sent.filter((m) => m.type === type);
  return { s, doc: w.document, sent, run, asked };
}
const byText = (rows, text) => rows.find((r) => r.question.includes(text));

describe("answer once on a recorded Lever page", () => {
  it("Series 7 and Pacific Time fill from the user's answers on another site, marked as theirs", async () => {
    const { s, run, asked } = onceSession((row) => {
      if (row.question.includes("Series 7")) return fill("Yes", { field_key: "custom.series7" });
      if (row.question.includes("Pacific Time")) return fill(PACIFIC, { field_key: "custom.zone", from: { ...FROM, wording: "Which hours can you work?" } });
      return null;
    });
    const once = await run();
    expect(once.filled).toBe(2);
    const entries = s.report().entries;
    const series = entries.find((e) => /Series 7/.test(e.label));
    const zone = entries.find((e) => /Pacific Time/.test(e.label));
    expect(series).toMatchObject({ value: "Yes", origin: { kind: "your_answer", site: FROM.site } });
    expect(zone).toMatchObject({ value: PACIFIC, origin: { kind: "your_answer", site: FROM.site } });
    // What went to the app: words, kinds and choices, never a value.
    const rows = asked("answerOnce")[0].rows;
    expect(byText(rows, "Series 7")).toMatchObject({ kind: expect.any(String), options: ["Yes", "No"] });
    expect(JSON.stringify(asked("answerOnce"))).not.toMatch(/Wren|Calloway|wren@example/);
    // Filled here: never in the AI pass.
    const ai = asked("fillAssist").flatMap((m) => m.rows);
    expect(ai.some((r) => /Series 7|Pacific Time/.test(r.question))).toBe(false);
  });

  it("an answer that fits none of the choices is a card on the row, and the box never goes to the AI pass", async () => {
    const { s, doc, run, asked } = onceSession((row) => (row.question.includes("Pacific Time") ? fill("I can work Mountain Time hours") : null));
    const once = await run();
    expect(once).toMatchObject({ filled: 0, carded: 1 });
    const need = s.report().need_you.find((n) => /Pacific Time/.test(n.label));
    expect(need.once).toMatchObject({ value: "I can work Mountain Time hours", site: FROM.site, wording: FROM.wording });
    expect([...doc.querySelectorAll('input[type="radio"]')].some((r) => r.checked)).toBe(false);
    const ai = asked("fillAssist").flatMap((m) => m.rows);
    expect(ai.some((r) => /Pacific Time/.test(r.question))).toBe(false);
  });

  it("a meaning fill the user leaves as it is is noted as the AI's (never the user's) once", async () => {
    const { s, run } = onceSession((row) => (row.question.includes("Series 7") ? fill("Yes", { field_key: "custom.series7" }) : null));
    await run();
    const said = s.onceNotice();
    expect(said).toEqual([{ question: expect.stringContaining("Series 7"), field_key: "custom.series7", verdict: "same", by: "ai" }]);
    expect(s.onceNotice()).toEqual([]);
  });
});
