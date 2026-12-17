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
import { AI_AGREED_NOTE, AI_GUESS_NOTE, combine, sameAnswer } from "../src/autofill/classify/combine.js";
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

  it("085 A: a No read from the user's own profile answer stays sure; from a résumé it never is", () => {
    const no = (basis) => readReply({ answers: [{ id: "q1", option_ids: ["o2"], sure: true, basis, evidence: "Can work on site: No" }] }, map).answers.A;
    expect(no("profile")).toMatchObject({ labels: ["No"], sure: true, basis: "profile", evidence: "Can work on site: No" });
    expect(no("resume")).toMatchObject({ sure: false, basis: "resume", evidence: "" });
    expect(no("posting")).toMatchObject({ sure: false, basis: "posting" });
    // A basis the app never sends is read as the résumé (the strictest).
    expect(no("anything")).toMatchObject({ sure: false, basis: "resume" });
  });

  it("a missing reply is unavailable; the app's reason passes through", () => {
    expect(readReply(null, map).reason).toBe("unavailable");
    expect(readReply({ available: false, reason: "cap", answers: [] }, map).reason).toBe("cap");
    expect(readReply({ skipped: [{ id: "q1", why: "private" }] }, map).skipped).toEqual({ A: "private" });
  });
});

describe("combine: a wrong fill is worse than an empty box", () => {
  const sure = (labels, evidence = "Certified forklift operator") => ({ labels, text: null, sure: true, evidence });
  const unsure = (labels) => ({ labels, text: null, sure: false, evidence: "" });

  it("rules sure, AI not asked: fill as today", () => {
    expect(combine({ state: "sure", value: "Yes", source: "profile" }, null)).toEqual({ action: "fill", value: ["Yes"], source: "profile", unsure: false });
  });
  it("tentative X, AI sure X: fill X, still to check ('AI agreed with your earlier answer')", () => {
    expect(combine({ state: "tentative", value: "Yes" }, sure(["yes"]))).toEqual({ action: "fill", value: ["Yes"], source: "learned", unsure: true, note: AI_AGREED_NOTE, flag: "ai_guess", evidence: "Certified forklift operator" });
  });
  it("tentative X, AI says Y (sure or not): NOT filled — a card, X marked, the AI's guess beside it", () => {
    expect(combine({ state: "tentative", value: "Yes" }, sure(["No"]))).toEqual({ action: "card", mark: ["Yes"], flag: "ai_disagrees" });
    expect(combine({ state: "tentative", value: "Yes" }, unsure(["No"]))).toEqual({ action: "card", mark: ["Yes"], flag: "ai_disagrees" });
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
    expect(combine({ state: "none" }, unsure(["No"]))).toEqual({ action: "card", mark: ["No"] });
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
    return { kept, set: (k, v) => void kept.set(k, v), remove: (k) => void kept.delete(k), get: async (k) => kept.get(k) ?? null };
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
    const out = await fa.assist(7, rows, { ats: "lever", resume_id: RESUME_ID, posting_text: "Night shift." }, { frameId: 3, url: "https://jobs.lever.co/acme/1/apply" });
    expect(post).toHaveBeenCalledTimes(1);
    const [packet, signal] = post.mock.calls[0];
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(packet.questions.map((q) => q.text)).toEqual(["Do you have a forklift certificate?"]);
    expect(JSON.stringify(packet)).not.toMatch(/field-a|Veteran/);
    expect(out).toEqual({ asked: 1, reason: null, answers: { "field-a": { labels: ["Yes"], text: null, sure: true, basis: "resume", evidence: "Certified forklift operator", cached: false } }, skipped: {} });
    expect(store.kept.get(seenKey(7))).toEqual({
      at: 1234,
      // The frame and page it was for (074): it goes when they do.
      frameId: 3,
      url: "https://jobs.lever.co/acme/1/apply",
      questions: [{ text: "Do you have a forklift certificate?", options: ["Yes", "No"] }],
      resume: { id: RESUME_ID, filename: "wren-cv.pdf" },
      posting: { source: "page", title: null },
      prompt: "RESUME:\n…",
      tokens_est: 900,
    });
    // Another frame's step change leaves it; its own frame's takes it away (074).
    await fa.forgetFrame(7, 0);
    expect(store.kept.has(seenKey(7))).toBe(true);
    await fa.forgetFrame(7, 3);
    expect(store.kept.has(seenKey(7))).toBe(false);
    await fa.assist(7, rows, { ats: "lever", resume_id: RESUME_ID });
    await fa.forget(7);
    expect(store.kept.has(seenKey(7))).toBe(false);
  });

  it("074: a reply that comes back after the page or step changed is never kept as the new page's", async () => {
    for (const leave of [(fa) => fa.forget(7), (fa) => fa.forgetFrame(7, 0)]) {
      const store = memory();
      let answer;
      const post = () => new Promise((r) => (answer = r));
      const fa = createFillAssist({ post, store, now: () => 1 });
      const out = fa.assist(7, rows, { ats: "lever", resume_id: RESUME_ID }, { frameId: 0, url: "https://a.example/apply" });
      await new Promise((r) => setTimeout(r, 0));
      await leave(fa);
      answer({ available: true, reason: null, answers: [], skipped: [], seen: { resume: null, posting: { source: "none" }, prompt: "x", tokens_est: 1 } });
      await out;
      expect(store.kept.has(seenKey(7))).toBe(false);
    }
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
import { setTrustedDriver } from "../src/autofill/widgets.js";

const VALUES = profileValues({ first_name: "Wren", last_name: "Calloway" }, "wren@example.com");
const WEEKENDS = { question_key: "are you able to work weekends regularly", question_text: "Are you able to work weekends regularly?", answer: "Yes", options: ["Yes", "No"] };
const sel = (id, label, options) => `<label for="${id}">${label}</label><select id="${id}"><option value="">Please select</option>${options.map((o) => `<option>${o}</option>`).join("")}</select>`;

function aiSession(html, reply, saved = [], { answer = null } = {}) {
  const w = new Window({ url: "https://jobs.larkhollow.example/apply/3" });
  w.document.body.innerHTML = `<form>${html}</form>`;
  const sent = [];
  const s = createSession({
    doc: w.document,
    send: async (msg) => {
      sent.push(msg);
      if (msg.type !== "fillAssist") return { ok: true };
      if (answer) return answer(msg);
      const answers = {};
      for (const row of msg.rows) if (reply[row.question]) answers[row.ref] = reply[row.question];
      return { ok: true, asked: msg.rows.length, reason: null, answers, skipped: {} };
    },
    visible: () => true,
    userEdited: () => false,
  });
  const run = async (about = { ats: "other", resume_id: RESUME_ID }, opts = {}) => {
    const { leftovers } = await s.fillKnown({ values: VALUES, answers: saved, taught: [] });
    return s.assist(leftovers, about, opts);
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

  it("the rules' near answer and an AI that disagrees: nothing written; the card marks the earlier answer and shows the AI's; the hint is never sent", async () => {
    const { s, doc, run, asked } = aiSession(sel("wk", "Are you able to work weekends?", ["Yes", "No"]), { "Are you able to work weekends?": { labels: ["No"], text: null, sure: true, evidence: "weekdays only" } }, [WEEKENDS]);
    await run();
    expect(doc.getElementById("wk").value).toBe("");
    expect(need(s, "Are you able to work weekends?")).toMatchObject({ flag: "ai_disagrees", hint: { how: "near", answer: "Yes" }, ai: { pick: "No", sure: true } });
    expect(JSON.stringify(asked())).not.toMatch(/regularly/);
    expect(asked()[0].rows[0]).toEqual({ ref: expect.any(String), question: "Are you able to work weekends?", kind: "choice", options: ["Yes", "No"], max_len: 120 });
  });

  it("the rules' near answer and an AI that agrees: filled, but still to check", async () => {
    const { s, doc, run } = aiSession(sel("wk", "Are you able to work weekends?", ["Yes", "No"]), { "Are you able to work weekends?": { labels: ["Yes"], text: null, sure: true, evidence: "weekend shifts" } }, [WEEKENDS]);
    await run();
    expect(doc.getElementById("wk").value).toBe("Yes");
    expect(entry(s, "Are you able to work weekends?")).toMatchObject({ source: "learned", unsure: true, check_note: AI_AGREED_NOTE, flag: "ai_guess" });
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

// --------------------------------------------------------------------------
// 071 C review
// --------------------------------------------------------------------------
describe("071 C review: never sent by the SHAPE of the choices or the words", () => {
  it.each([
    ["Expected range", "radio", ["50k - 70k", "70k - 90k", "90k+"]],
    ["Expected range", "radio", ["40,000-60,000", "60,000-80,000"]],
    ["What are your expectations?", "text", []],
    ["Desired hourly", "text", []],
    ["Target annual figure (USD)", "text", []],
    ["Gross annual figure expected", "text", []],
    ["Minimum acceptable annual", "text", []],
    ["Select one", "radio", ["M", "F", "X"]],
    ["Select one", "radio", ["He/him", "She/her", "They/them"]],
    ["Please indicate", "radio", ["Asian", "White", "Two or more"]],
    ["Are you at least eighteen?", "radio", ["Yes", "No"]],
    ["Will you now or in the future require us to support your H-1B?", "radio", ["Yes", "No"]],
    ["Can you perform the essential functions of this job?", "radio", ["Yes", "No"]],
    ["Any pending charges?", "radio", ["Yes", "No"]],
    ["Do you permit us to text you?", "radio", ["Yes", "No"]],
    ["Do you allow us to contact your current employer?", "radio", ["Yes", "No"]],
    ["Are you a U.S. person under ITAR?", "radio", ["Yes", "No"]],
    ["Are you a US national?", "radio", ["Yes", "No"]],
    ["Do you have any relatives working here?", "radio", ["Yes", "No"]],
  ])("never asks %s %j", (question, kind, options) => {
    expect(aiAskable(field(question, kind, options))).toBe(false);
    expect(buildPacket([{ ref: "r", question, kind: kind === "text" ? "text" : "choice", options }]).packet.questions).toEqual([]);
  });

  it("still asks everyday questions, a list of years included", () => {
    expect(aiAskable(field("When did you graduate?", "radio", ["2019", "2020", "2021"]))).toBe(true);
    expect(aiAskable(field("How many years of Python experience?", "text", []))).toBe(true);
  });

  it.each(["$150,000", "150000", "150k", "120,000", "she/her", "They"])("drops a typed answer that looks like pay or a pronoun: %s", (text) => {
    const { map } = buildPacket([{ ref: "A", question: "Anything else to add?", kind: "text", options: [], max_len: 40 }]);
    expect(readReply({ answers: [{ id: "q1", option_ids: [], text, sure: false }] }, map).answers).toEqual({});
  });

  it("a date answer must be a date", () => {
    const { map } = buildPacket([{ ref: "A", question: "Start date", kind: "date", options: [], max_len: 20 }]);
    expect(readReply({ answers: [{ id: "q1", text: "2024-05-01" }] }, map).answers.A.text).toBe("2024-05-01");
    expect(readReply({ answers: [{ id: "q1", text: "May 2024" }] }, map).answers.A.text).toBe("May 2024");
    expect(readReply({ answers: [{ id: "q1", text: "soon" }] }, map).answers).toEqual({});
  });
});

describe("071 C review: when the pass runs, and what it keeps", () => {
  const FORK = sel("fk", "Do you have a forklift certificate?", ["Yes", "No"]);
  const SURE = { "Do you have a forklift certificate?": { labels: ["Yes"], text: null, sure: true, evidence: "Certified forklift operator" } };

  it("no résumé for this fill: no request at all", async () => {
    const { run, asked } = aiSession(FORK, SURE);
    expect(await run({ ats: "other", resume_id: null })).toEqual({ asked: 0, filled: 0, reason: "no_resume" });
    expect(asked()).toHaveLength(0);
  });

  it.each([["timeout"], ["cap"], ["off"], ["unavailable"]])("a reply that wasn't an answer (%s): asked again on the next press", async (reason) => {
    let n = 0;
    const { s, run, asked } = aiSession(FORK, SURE, [], { answer: () => (n++ ? { ok: true, reason: null, answers: {}, skipped: {} } : { ok: true, reason, answers: {}, skipped: {} }) });
    expect((await run()).reason).toBe(reason);
    const { leftovers } = await s.fillKnown({ values: VALUES, answers: [], taught: [] });
    await s.assist(leftovers, { ats: "other", resume_id: RESUME_ID });
    expect(asked()).toHaveLength(2);
  });

  it("offline (no reply): asked again on the next press", async () => {
    let n = 0;
    const { s, run, asked } = aiSession(FORK, SURE, [], { answer: () => (n++ ? { ok: true, reason: null, answers: {}, skipped: {} } : null) });
    await run();
    const { leftovers } = await s.fillKnown({ values: VALUES, answers: [], taught: [] });
    await s.assist(leftovers, { ats: "other", resume_id: RESUME_ID });
    expect(asked()).toHaveLength(2);
  });

  it("a box the panel is writing now is left to that write", async () => {
    const { doc, run, asked } = aiSession(FORK, SURE);
    const busy = { has: () => true, add: () => {}, delete: () => {} };
    const out = await run({ ats: "other", resume_id: RESUME_ID }, { busy });
    expect(out.asked).toBe(0);
    expect(asked()).toHaveLength(0);
    expect(doc.getElementById("fk").value).toBe("");
  });

  it("the boxes it writes are held while they're written, then let go", async () => {
    const { run } = aiSession(FORK, SURE);
    const held = [];
    const busy = new Set();
    const add = busy.add.bind(busy);
    busy.add = (id) => (held.push(id), add(id));
    await run({ ats: "other", resume_id: RESUME_ID }, { busy });
    expect(held).toHaveLength(1);
    expect(busy.size).toBe(0);
  });
});

describe("071 C review: what the AI saw goes on sign-out", () => {
  it("forget(null) clears every tab's", async () => {
    const clear = vi.fn();
    const fa = createFillAssist({ post: vi.fn(), store: { set: vi.fn(), remove: vi.fn(), clear } });
    await fa.forget(null);
    expect(clear).toHaveBeenCalledTimes(1);
  });
});

describe("071 C review: an AI answer typed later with Chrome's own keys stays marked", () => {
  it("not allowed yet, then 'Allow typing': the box is filled and still says 'AI guess — check'", async () => {
    const w = new Window({ url: "https://jobs.larkhollow.example/apply/3" });
    const doc = w.document;
    doc.body.innerHTML = `<form><label for="m">Which forklift models have you driven?</label><input id="m"></form>`;
    const drv = {
      realInput: false,
      run: vi.fn(async (ops) => {
        for (const op of ops) {
          const el = doc.activeElement;
          if (op.op === "clear" && el) el.value = "";
          if (op.op === "type" && el) {
            for (const ch of op.text) {
              drv.realInput = true;
              el.value += ch;
              el.dispatchEvent(new w.Event("input", { bubbles: true }));
              drv.realInput = false;
            }
          }
        }
        return { ok: true };
      }),
    };
    // The box keeps only real input.
    const box = doc.getElementById("m");
    let kept = "";
    box.addEventListener("input", () => {
      if (drv.realInput) kept = box.value;
    });
    box.addEventListener("blur", () => {
      if (box.value !== kept) box.value = kept;
    });
    setTrustedDriver(drv);
    const state = vi.fn(async () => "ask");
    const s = createSession({
      doc,
      send: async (msg) => (msg.type === "fillAssist" ? { ok: true, reason: null, answers: { [msg.rows[0].ref]: { labels: [], text: "Hyster", sure: true, evidence: "Hyster" } }, skipped: {} } : { ok: true }),
      visible: () => true,
      trusted: { state },
      onTrusted: vi.fn(),
    });
    try {
      s.allowTrusted(true);
      const { leftovers } = await s.fillKnown({ values: VALUES, answers: [], taught: [] });
      expect((await s.assist(leftovers, { ats: "other", resume_id: RESUME_ID })).filled).toBe(0);
      s.allowTrusted(false);
      expect(s.report().typing).toBe(1);
      state.mockResolvedValue("granted");
      s.allowTrusted(true);
      expect(await s.retryTrusted()).toBe(1);
      s.allowTrusted(false);
      expect(box.value).toBe("Hyster");
      expect(entry(s, "Which forklift models have you driven?")).toMatchObject({ source: "ai", unsure: true, check_note: AI_GUESS_NOTE, flag: "ai_guess" });
    } finally {
      setTrustedDriver(null);
    }
  });
});

describe("071 C re-check: more shapes, and a Yes / No the AI can't prove", () => {
  it.each([
    ["Select one", ["she/they", "he/they"]],
    ["Select one", ["xe/xem", "ze/zir", "Other"]],
    ["Title", ["Mr", "Ms", "Mrs", "Mx"]],
    ["Title", ["Miss", "Mr"]],
    ["Choose one", ["Mrs", "Other"]],
    ["Which do you prefer?", ["EUR 90.000 - 100.000", "EUR 100.000+"]],
    ["Which do you prefer?", ["90.000", "100.000"]],
    ["Which do you prefer?", ["USD 90 to 100", "USD 100+"]],
    ["Choose one", ["Female", "Prefer to describe"]],
  ])("never asks %s %j", (question, options) => {
    expect(aiAskable(field(question, "radio", options))).toBe(false);
  });

  it.each(["What base are you after?", "Expected package", "Total comp target", "Your OTE?"])("never asks %s", (question) => {
    expect(aiAskable(field(question, "text", []))).toBe(false);
  });

  it("plain choices still go", () => {
    expect(aiAskable(field("Do you prefer this?", "radio", ["Yes", "No"]))).toBe(true);
    expect(aiAskable(field("Which shift?", "radio", ["Dr", "Other"]))).toBe(true);
  });

  it.each(["EUR 90.000", "90.000", "GBP 50", "USD 85"])("drops a typed answer in a currency: %s", (text) => {
    const { map } = buildPacket([{ ref: "A", question: "Anything else to add?", kind: "text", options: [], max_len: 40 }]);
    expect(readReply({ answers: [{ id: "q1", text }] }, map).answers).toEqual({});
  });

  it("a No from the AI is never sure (a card, nothing filled)", () => {
    const { map } = buildPacket([{ ref: "A", question: "Do you know Java?", kind: "choice", options: ["Yes", "No"] }]);
    const out = readReply({ answers: [{ id: "q1", option_ids: ["o2"], sure: true, evidence: "5 years of Java experience" }] }, map);
    expect(out.answers.A).toMatchObject({ labels: ["No"], sure: false });
    expect(combine({ state: "none" }, out.answers.A)).toEqual({ action: "card", mark: ["No"] });
  });
});

describe("071 C with C-2: the AI's fills on cards, and what is learned", () => {
  const FORK = sel("fk", "Do you have a forklift certificate?", ["Yes", "No"]);
  const SURE = { "Do you have a forklift certificate?": { labels: ["Yes"], text: null, sure: true, evidence: "Certified forklift operator", basis: "resume" } };

  it("a box the AI filled is a card to check or Keep (flag, what it holds, the AI's reading) — never a Need you question", async () => {
    const { s, run } = aiSession(FORK, SURE);
    await run();
    const rows = s.report().need_you.filter((n) => n.label === "Do you have a forklift certificate?");
    expect(rows).toEqual([expect.objectContaining({ reason: "check", flag: "ai_guess", value: "Yes", personal: false, options: ["Please select", "Yes", "No"], ai: { pick: "Yes", sure: true, evidence: "Certified forklift operator", basis: "resume" } })]);
  });

  it("an AI fill left alone is never captured (snapshot or move-on); one the user changes is theirs", async () => {
    const { s, doc, run } = aiSession(FORK, SURE);
    await run();
    expect(s.typedAnswers().filter((a) => /forklift/i.test(a.question_text || ""))).toEqual([]);
    expect(s.report().need_you.some((n) => n.flag)).toBe(true);
    // The user changes it: theirs from now on (learned), no longer the AI's card.
    doc.getElementById("fk").value = "No";
    expect(s.typedAnswers().filter((a) => /forklift/i.test(a.question_text || "")).map((a) => a.answer)).toContain("No");
  });
});
