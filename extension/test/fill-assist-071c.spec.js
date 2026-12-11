// 071 C-1: one sealed AI pass per page — the pure parts. Which open questions
// may go to the AI at all (never-list fields, by words or by choices; profile
// boxes; ticks, files, essays), the sealed packet (ids local to it: no page
// id, no site, no address; at most 25; the posting only without a saved
// job), the reply read back as OUR labels (a closed world), the rules + AI
// combine matrix, and the background's request (off = no request, nothing to
// ask = no request, a 13 s deadline that aborts, failures as reasons, what
// the AI saw kept per tab). Invented people and pages only.
import { describe, expect, it, vi } from "vitest";
import { PACKET_MAX, aiAskable, askRow, atsOf, buildPacket, packetKind, readReply } from "../src/autofill/classify/aiPacket.js";
import { AI_GUESS_NOTE, combine, sameAnswer } from "../src/autofill/classify/combine.js";
import { DEADLINE_MS, createFillAssist, seenKey } from "../src/background/fillAssist.js";

const RESUME_ID = "3f2c8f0e-1b2a-4c3d-9e8f-0a1b2c3d4e5f";
const JOB_ID = "7a6b5c4d-3e2f-4a1b-8c9d-0e1f2a3b4c5d";

let n = 0;
const field = (question, kind = "radio", options = ["Yes", "No"], hints = {}) => ({
  id: `field-${++n}`,
  kind,
  question,
  options: options.map((label) => ({ label, value: `v-${label}` })),
  hints: { name: `custom_question_${n}`, id: `q_${n}`, ...hints },
});

describe("aiAskable: what may go to the AI at all", () => {
  it.each([
    ["Do you have a forklift certificate?", "radio", ["Yes", "No"]],
    ["Which tools do you use?", "checkbox_list", ["Excel", "SQL", "Tableau"]],
    ["How many years have you used SQL?", "text", []],
    ["Highest level of education completed", "select", ["Please select", "High school", "Bachelor's", "Master's"]],
    ["When did you complete your forklift training?", "date", []],
  ])("asks %s", (question, kind, options) => {
    expect(aiAskable(field(question, kind, options))).toBe(true);
  });

  it.each([
    // Self-identification, legal standing, health, pay, IDs, agreements.
    ["Are you a protected veteran?", "radio", ["Yes", "No"]],
    ["Do you have a disability?", "select", ["Yes", "No", "I don't wish to answer"]],
    ["What is your gender?", "select", ["Woman", "Man"]],
    ["Will you now or in the future require sponsorship?", "radio", ["Yes", "No"]],
    ["Are you legally authorized to work in the United States?", "radio", ["Yes", "No"]],
    ["Have you ever been convicted of a felony?", "radio", ["Yes", "No"]],
    ["Do you have any medical conditions we should know about?", "radio", ["Yes", "No"]],
    ["Desired salary", "text", []],
    ["What are your salary expectations?", "select", ["$40k", "$50k"]],
    ["Social Security Number", "text", []],
    ["I agree to the terms and conditions", "checkbox_list", ["I agree"]],
    // Neutral words, personal choices.
    ["Please select", "select", ["Male", "Female", "Decline to self-identify"]],
    ["Which band fits?", "select", ["$40,000 - $50,000", "$50,000 - $60,000"]],
    // Profile boxes: the user's to add, never an AI's.
    ["Phone", "text", []],
    ["City", "text", []],
    ["First name", "text", []],
    ["LinkedIn profile", "text", []],
    ["Are you willing to relocate?", "radio", ["Yes", "No"]],
    ["When could you start?", "date", []],
    // Ticks, files, essays, codes.
    ["Do you have a forklift certificate?", "checkbox", []],
    ["Résumé", "file", []],
    ["Why do you want to work here?", "textarea", []],
    ["Enter the verification code we sent", "text", []],
    // A list with no real choices.
    ["Which shift?", "select", ["Please select"]],
  ])("never asks %s", (question, kind, options) => {
    expect(aiAskable(field(question, kind, options))).toBe(false);
  });

  it("never asks what the session says is personal, nor a password box, nor a long box", () => {
    expect(aiAskable(field("Do you have a forklift certificate?"), { personal: true })).toBe(false);
    expect(aiAskable(field("Your favourite tool", "text", [], { type: "password" }))).toBe(false);
    expect(aiAskable(field("Which forklift models have you driven?", "text", [], { maxLength: 4000 }))).toBe(false);
    expect(aiAskable(field("Which forklift models have you driven?", "text", [], { maxLength: 200 }))).toBe(true);
  });

  it("reads a numbers-only box as a number", () => {
    expect(packetKind(field("Years of SQL", "text", [], { type: "number" }))).toBe("number");
    expect(packetKind(field("Years of SQL", "text", []))).toBe("text");
    expect(packetKind(field("Start", "file", []))).toBe(null);
  });
});

describe("buildPacket: sealed, local ids only", () => {
  const rows = () => [
    askRow(field("Do you have a forklift certificate?", "radio", ["Yes", "No", "Yes"])),
    askRow(field("Which tools do you use?", "checkbox_list", ["Please select", "Excel", "SQL"])),
    askRow(field("How many years in a warehouse?", "text", [], { type: "number", maxLength: 3 })),
  ];

  it("carries questions and choices under q1…/o1…, never a page id, field name, site or address", () => {
    const r = rows();
    const { packet, map } = buildPacket(r, { ats: "greenhouse", resume_id: RESUME_ID, saved_job_id: JOB_ID, posting_text: "On site in Springfield." });
    expect(packet).toEqual({
      v: 1,
      ats: "greenhouse",
      resume_id: RESUME_ID,
      saved_job_id: JOB_ID,
      posting_text: null, // the app reads the saved job's own posting
      questions: [
        { id: "q1", text: "Do you have a forklift certificate?", kind: "choice", options: [{ id: "o1", label: "Yes" }, { id: "o2", label: "No" }], max_len: 120 },
        { id: "q2", text: "Which tools do you use?", kind: "multi", options: [{ id: "o1", label: "Excel" }, { id: "o2", label: "SQL" }], max_len: 120 },
        { id: "q3", text: "How many years in a warehouse?", kind: "number", options: [], max_len: 3 },
      ],
    });
    const sent = JSON.stringify(packet);
    for (const never of [...r.map((x) => x.ref), "custom_question", "q_", "v-Yes", "http", "example"]) expect(sent).not.toContain(never);
    expect(map.q1).toEqual({ ref: r[0].ref, kind: "choice", max_len: 120, options: { o1: "Yes", o2: "No" } });
  });

  it("sends the page's posting only without a saved job, and never a bad id", () => {
    const { packet } = buildPacket(rows(), { ats: "Work Day!", resume_id: "not-an-id", saved_job_id: null, posting_text: "  Night shift.  " });
    expect(packet.ats).toBe("other");
    expect(packet.resume_id).toBe(null);
    expect(packet.posting_text).toBe("Night shift.");
  });

  it("holds at most 25, drops personal rows again and repeats", () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ ref: `r${i}`, question: `Have you used system ${String.fromCharCode(65 + (i % 26))}${i}?`, kind: "choice", options: ["Yes", "No"] }));
    const { packet } = buildPacket([{ ref: "v", question: "Veteran status", kind: "choice", options: ["Yes", "No"] }, { ref: "g", question: "Please select", kind: "choice", options: ["Male", "Female"] }, many[0], many[0], ...many]);
    expect(packet.questions).toHaveLength(PACKET_MAX);
    expect(packet.questions[0].text).toBe(many[0].question);
    expect(JSON.stringify(packet)).not.toMatch(/Veteran|Male/);
  });

  it("knows the applicant system by its address", () => {
    expect(atsOf("https://acme.wd5.myworkdayjobs.com/en-US/careers/job/1/apply")).toBe("workday");
    expect(atsOf("https://boards.greenhouse.io/acme/jobs/1")).toBe("greenhouse");
    expect(atsOf("https://careers.acme.example/apply")).toBe("other");
  });
});

describe("readReply: a closed world, read back as our labels", () => {
  const { map } = buildPacket([
    { ref: "A", question: "Forklift certificate?", kind: "choice", options: ["Yes", "No"] },
    { ref: "B", question: "Tools?", kind: "multi", options: ["Excel", "SQL", "R"] },
    { ref: "C", question: "Years?", kind: "number", options: [], max_len: 2 },
  ]);

  it("keeps what fits, with our own labels", () => {
    const out = readReply(
      {
        available: true,
        reason: null,
        answers: [
          { id: "Q1", option_ids: [" O1 "], text: null, sure: true, basis: "resume", evidence: "Certified forklift operator", cached: false },
          { id: "q2", option_ids: ["o1", "o2", "o1"], text: null, sure: false, basis: "resume", evidence: "" },
          { id: "q3", option_ids: [], text: "4", sure: false, basis: "posting", evidence: "" },
        ],
        skipped: [{ id: "q9", why: "budget" }],
      },
      map,
    );
    expect(out.answers).toEqual({
      A: { labels: ["Yes"], text: null, sure: true, basis: "resume", evidence: "Certified forklift operator", cached: false },
      B: { labels: ["Excel", "SQL"], text: null, sure: false, basis: "resume", evidence: "", cached: false },
      C: { labels: [], text: "4", sure: false, basis: "posting", evidence: "", cached: false },
    });
    expect(out.skipped).toEqual({});
  });

  it.each([
    [{ id: "q9", option_ids: ["o1"] }],
    [{ id: "q1", option_ids: ["Yes"] }],
    [{ id: "q1", option_ids: ["o1", "o2"] }],
    [{ id: "q1", option_ids: ["o1"], text: "Yes" }],
    [{ id: "q1", option_ids: ["o3"] }],
    [{ id: "q2", option_ids: [] }],
    [{ id: "q3", option_ids: ["o1"] }],
    [{ id: "q3", text: "123" }],
    [{ id: "q3", text: "  " }],
  ])("drops %j", (answer) => {
    expect(readReply({ answers: [answer] }, map).answers).toEqual({});
  });

  it("a missing reply is unavailable; the app's reason passes through", () => {
    expect(readReply(null, map).reason).toBe("unavailable");
    expect(readReply({ available: false, reason: "cap", answers: [] }, map).reason).toBe("cap");
    expect(readReply({ skipped: [{ id: "q1", why: "private" }] }, map).skipped).toEqual({ A: "private" });
  });
});

describe("combine: the rules win, the AI only adds, never quietly", () => {
  const sure = (labels, evidence = "Certified forklift operator") => ({ labels, text: null, sure: true, evidence });
  const unsure = (labels) => ({ labels, text: null, sure: false, evidence: "" });

  it("rules sure, AI not asked: fill as today", () => {
    expect(combine({ state: "sure", value: "Yes", source: "profile" }, null)).toEqual({ action: "fill", value: ["Yes"], source: "profile", unsure: false });
  });
  it("tentative X, AI sure X: fill X as learned", () => {
    expect(combine({ state: "tentative", value: "Yes" }, sure(["yes"]))).toMatchObject({ action: "fill", value: ["Yes"], source: "learned", unsure: false });
  });
  it("tentative X, AI says Y: fill X, unsure, with the AI's reading", () => {
    expect(combine({ state: "tentative", value: "Yes" }, sure(["No"]))).toEqual({ action: "fill", value: ["Yes"], source: "learned", unsure: true, note: "AI read this differently: “No”", flag: "ai_disagrees" });
    expect(combine({ state: "tentative", value: "Yes" }, unsure(["No"]))).toMatchObject({ action: "fill", unsure: true, flag: "ai_disagrees" });
  });
  it("tentative X, AI unsure or none: a card with X marked", () => {
    expect(combine({ state: "tentative", value: "Yes" }, unsure(["Yes"]))).toEqual({ action: "card", mark: ["Yes"] });
    expect(combine({ state: "tentative", value: "Yes" }, null)).toEqual({ action: "card", mark: ["Yes"] });
  });
  it("none, AI sure: fill as an AI guess to check", () => {
    expect(combine({ state: "none" }, sure(["Yes"]))).toEqual({ action: "fill", value: ["Yes"], source: "ai", unsure: true, note: AI_GUESS_NOTE, flag: "ai_guess", evidence: "Certified forklift operator" });
    expect(combine({ state: "none" }, { labels: [], text: "4", sure: true, evidence: "4 years" })).toMatchObject({ action: "fill", value: ["4"], source: "ai" });
  });
  it("none, AI unsure: a card with the AI's pick marked, nothing filled", () => {
    expect(combine({ state: "none" }, unsure(["No"]))).toEqual({ action: "card", mark: ["No"], flag: "ai_guess" });
  });
  it("none, AI nothing: a card", () => {
    expect(combine({ state: "none" }, null)).toEqual({ action: "card" });
    expect(combine({ state: "none" }, { labels: [], text: null, sure: true })).toEqual({ action: "card" });
  });
  it("never-AI: a card, whatever came back", () => {
    expect(combine({ state: "never" }, sure(["Yes"]))).toEqual({ action: "card" });
  });
  it("same answer: case, spacing and order aside", () => {
    expect(sameAnswer(["Excel", "SQL"], ["sql", " excel "])).toBe(true);
    expect(sameAnswer(["Excel"], ["Excel", "SQL"])).toBe(false);
    expect(sameAnswer([], [])).toBe(false);
  });
});

describe("the background's request", () => {
  const rows = [
    { ref: "field-a", question: "Do you have a forklift certificate?", kind: "choice", options: ["Yes", "No"] },
    { ref: "field-b", question: "Veteran status", kind: "choice", options: ["Yes", "No"] },
  ];
  const memory = () => {
    const kept = new Map();
    return { kept, set: (k, v) => void kept.set(k, v), remove: (k) => void kept.delete(k) };
  };

  it("off: no request at all", async () => {
    const post = vi.fn();
    const fa = createFillAssist({ post, isOn: async () => false });
    expect(await fa.assist(1, rows)).toEqual({ asked: 0, reason: "off", answers: {}, skipped: {} });
    expect(post).not.toHaveBeenCalled();
  });

  it("nothing askable: no request", async () => {
    const post = vi.fn();
    const fa = createFillAssist({ post });
    expect((await fa.assist(1, [rows[1]])).asked).toBe(0);
    expect(post).not.toHaveBeenCalled();
  });

  it("one request with the sealed packet; answers by the field's reference; what the AI saw kept for the tab", async () => {
    const store = memory();
    const post = vi.fn(async () => ({
      available: true,
      reason: null,
      answers: [{ id: "q1", option_ids: ["o1"], text: null, sure: true, basis: "resume", evidence: "Certified forklift operator", cached: false }],
      skipped: [],
      seen: { resume: { id: RESUME_ID, filename: "wren-cv.pdf" }, posting: { source: "page", title: null }, prompt: "RESUME:\n…", tokens_est: 900 },
    }));
    const fa = createFillAssist({ post, store, now: () => 1234 });
    const out = await fa.assist(7, rows, { ats: "lever", resume_id: RESUME_ID, posting_text: "Night shift." });
    expect(post).toHaveBeenCalledTimes(1);
    const [packet, signal] = post.mock.calls[0];
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(packet.questions.map((q) => q.text)).toEqual(["Do you have a forklift certificate?"]);
    expect(JSON.stringify(packet)).not.toMatch(/field-a|Veteran/);
    expect(out).toEqual({ asked: 1, reason: null, answers: { "field-a": { labels: ["Yes"], text: null, sure: true, basis: "resume", evidence: "Certified forklift operator", cached: false } }, skipped: {} });
    expect(store.kept.get(seenKey(7))).toEqual({
      at: 1234,
      questions: [{ text: "Do you have a forklift certificate?", options: ["Yes", "No"] }],
      resume: { id: RESUME_ID, filename: "wren-cv.pdf" },
      posting: { source: "page", title: null },
      prompt: "RESUME:\n…",
      tokens_est: 900,
    });
    await fa.forget(7);
    expect(store.kept.has(seenKey(7))).toBe(false);
  });

  it("stops waiting at the deadline and aborts the request", async () => {
    expect(DEADLINE_MS).toBe(13_000);
    let aborted = false;
    const post = (_packet, signal) =>
      new Promise(() => {
        signal.addEventListener("abort", () => (aborted = true));
      });
    const fa = createFillAssist({ post, deadlineMs: 30 });
    const started = Date.now();
    const out = await fa.assist(1, rows);
    expect(out.reason).toBe("timeout");
    expect(out.answers).toEqual({});
    expect(aborted).toBe(true);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("a failure or a throw is a reason, never an error", async () => {
    expect((await createFillAssist({ post: async () => null }).assist(1, rows)).reason).toBe("unavailable");
    expect((await createFillAssist({ post: async () => { throw new Error("offline"); } }).assist(1, rows)).reason).toBe("unavailable");
    expect((await createFillAssist({ post: async () => ({ available: false, reason: "cap", answers: [], skipped: [] }) }).assist(1, rows)).reason).toBe("cap");
    expect((await createFillAssist({ post: vi.fn(), isOn: async () => { throw new Error("x"); } }).assist(1, rows)).reason).toBe("unavailable");
  });
});

// --------------------------------------------------------------------------
// The session's AI pass: rules first, one request, answers marked to check.
// --------------------------------------------------------------------------
import { Window } from "happy-dom";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { createSession } from "../src/autofill/session.js";

const VALUES = profileValues({ first_name: "Wren", last_name: "Calloway" }, "wren@example.com");
const WEEKENDS = { question_key: "are you able to work weekends regularly", question_text: "Are you able to work weekends regularly?", answer: "Yes", options: ["Yes", "No"] };
const sel = (id, label, options) => `<label for="${id}">${label}</label><select id="${id}"><option value="">Please select</option>${options.map((o) => `<option>${o}</option>`).join("")}</select>`;

function aiSession(html, reply, saved = []) {
  const w = new Window({ url: "https://jobs.larkhollow.example/apply/3" });
  w.document.body.innerHTML = `<form>${html}</form>`;
  const sent = [];
  const s = createSession({
    doc: w.document,
    send: async (msg) => {
      sent.push(msg);
      if (msg.type !== "fillAssist") return { ok: true };
      const answers = {};
      for (const row of msg.rows) if (reply[row.question]) answers[row.ref] = reply[row.question];
      return { ok: true, asked: msg.rows.length, reason: null, answers, skipped: {} };
    },
    visible: () => true,
    userEdited: () => false,
  });
  const run = async () => {
    const { leftovers } = await s.fillKnown({ values: VALUES, answers: saved, taught: [] });
    return s.assist(leftovers, { ats: "other", resume_id: RESUME_ID });
  };
  return { doc: w.document, s, sent, run, asked: () => sent.filter((m) => m.type === "fillAssist") };
}
const entry = (s, label) => s.report().entries.find((e) => e.label === label);
const need = (s, label) => s.report().need_you.find((n) => n.label === label);

describe("the session's AI pass", () => {
  it("a sure AI answer where the rules had none: filled, source ai, marked 'AI guess — check'", async () => {
    const { s, doc, run, asked } = aiSession(sel("fk", "Do you have a forklift certificate?", ["Yes", "No"]), { "Do you have a forklift certificate?": { labels: ["Yes"], text: null, sure: true, evidence: "Certified forklift operator" } });
    const out = await run();
    expect(out).toMatchObject({ asked: 1, filled: 1 });
    expect(asked()).toHaveLength(1);
    expect(doc.getElementById("fk").value).toBe("Yes");
    expect(entry(s, "Do you have a forklift certificate?")).toMatchObject({ source: "ai", unsure: true, check_note: AI_GUESS_NOTE, flag: "ai_guess", value: "Yes", ai: { pick: "Yes", sure: true, evidence: "Certified forklift operator", basis: "resume" } });
  });

  it("an unsure AI answer: nothing written, the card marks its pick", async () => {
    const { s, doc, run } = aiSession(sel("fk", "Do you have a forklift certificate?", ["Yes", "No"]), { "Do you have a forklift certificate?": { labels: ["No"], text: null, sure: false, evidence: "" } });
    await run();
    expect(doc.getElementById("fk").value).toBe("");
    expect(need(s, "Do you have a forklift certificate?").ai).toEqual({ pick: "No", sure: false, evidence: "", basis: "resume" });
    expect(need(s, "Do you have a forklift certificate?").flag).toBeUndefined();
  });

  it("the rules' near answer and an AI that disagrees: the rules' answer, to check; the hint is never sent", async () => {
    const { s, doc, run, asked } = aiSession(sel("wk", "Are you able to work weekends?", ["Yes", "No"]), { "Are you able to work weekends?": { labels: ["No"], text: null, sure: true, evidence: "weekdays only" } }, [WEEKENDS]);
    await run();
    expect(doc.getElementById("wk").value).toBe("Yes");
    expect(entry(s, "Are you able to work weekends?")).toMatchObject({ unsure: true, check_note: "AI read this differently: “No”", flag: "ai_disagrees", value: "Yes", ai: { pick: "No", sure: true } });
    expect(JSON.stringify(asked())).not.toMatch(/regularly/);
    expect(asked()[0].rows[0]).toEqual({ ref: expect.any(String), question: "Are you able to work weekends?", kind: "choice", options: ["Yes", "No"], max_len: 120 });
  });

  it("the rules' near answer and an AI that agrees: filled, as learned, nothing to check", async () => {
    const { s, doc, run } = aiSession(sel("wk", "Are you able to work weekends?", ["Yes", "No"]), { "Are you able to work weekends?": { labels: ["Yes"], text: null, sure: true, evidence: "weekend shifts" } }, [WEEKENDS]);
    await run();
    expect(doc.getElementById("wk").value).toBe("Yes");
    const e = entry(s, "Are you able to work weekends?");
    expect(e.source).toBe("learned");
    expect(e.unsure).toBeFalsy();
  });

  it("never-list and profile boxes are never sent; nothing askable is no request", async () => {
    const { run, asked } = aiSession(sel("v", "Are you a protected veteran?", ["Yes", "No"]) + sel("g", "Please select", ["Male", "Female"]) + `<label for="c">City</label><input id="c">`, {});
    const out = await run();
    expect(out.asked).toBe(0);
    expect(asked()).toHaveLength(0);
  });

  it("an AI fill the user leaves alone is never learned as theirs", async () => {
    const { s, run } = aiSession(sel("fk", "Do you have a forklift certificate?", ["Yes", "No"]), { "Do you have a forklift certificate?": { labels: ["Yes"], text: null, sure: true, evidence: "Certified forklift operator" } });
    await run();
    expect(s.typedAnswers().filter((a) => /forklift/i.test(a.question_text || ""))).toEqual([]);
  });

  it("asked once: the same questions are never sent again on the page", async () => {
    const { s, run, asked } = aiSession(sel("fk", "Do you have a forklift certificate?", ["Yes", "No"]), {});
    await run();
    const { leftovers } = await s.fillKnown({ values: VALUES, answers: [], taught: [] }, { auto: true });
    await s.assist(leftovers);
    expect(asked()).toHaveLength(1);
  });
});
