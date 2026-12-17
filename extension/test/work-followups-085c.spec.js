// @vitest-environment happy-dom
// Spec 085 part C: "Reason for leaving", "Supervisor", "Supervisor's phone"
// and "May we contact?" are asked once per past job and kept for THAT job
// only. With the work_experience switch on, a job block's follow-up box is
// filled from the answer kept for the résumé job filling that block, or left
// as a card naming the job; never a custom answer that could fill another
// job's block. Switch off: exactly as before. Invented applicant only.
import { describe, expect, it, vi } from "vitest";
import { followUpAnswer, followUpKind, followUpPlaces, followUpValues, jobLabel, workKey } from "../src/autofill/classify/workFollowUps.js";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { fillSections } from "../src/autofill/sections/index.js";
import { createSession } from "../src/autofill/session.js";

const parse = (html) => new DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, "text/html");
const NOW = () => Promise.resolve();

const WORK = [
  { title: "Support Analyst", company: "Quillstone", location: "Salem, OR", start_month: 1, start_year: 2020, end_month: 2, end_year: 2023, current: false },
  { title: "Help Desk Intern", company: "Tidewell", location: "", start_month: 6, start_year: 2019, end_month: 8, end_year: 2019, current: false },
];
const Q = workKey(WORK[0]);
const T = workKey(WORK[1]);

describe("which follow-up a box asks", () => {
  const f = (question, kind = "text") => ({ question, kind, hints: {} });
  it("only the box that asks exactly that", () => {
    expect(followUpKind(f("Reason for leaving"))).toBe("reason_leaving");
    expect(followUpKind(f("Reason for Leaving *", "textarea"))).toBe("reason_leaving");
    expect(followUpKind(f("Why did you leave?", "select"))).toBe("reason_leaving");
    expect(followUpKind(f("Supervisor name"))).toBe("supervisor");
    expect(followUpKind(f("Name of immediate supervisor"))).toBe("supervisor");
    expect(followUpKind(f("Supervisor's phone number"))).toBe("supervisor_phone");
    expect(followUpKind(f("May we contact this employer?", "radio"))).toBe("may_contact");
    expect(followUpKind(f("May we contact your supervisor?", "select"))).toBe("may_contact");
  });
  it("never a tick box, an agreement, an email or anything else", () => {
    expect(followUpKind(f("May we contact this employer?", "checkbox"))).toBe("");
    expect(followUpKind(f("I authorize you to contact my previous employers", "radio"))).toBe("");
    expect(followUpKind(f("I certify the reason for leaving given above is true", "radio"))).toBe("");
    expect(followUpKind(f("Supervisor email"))).toBe("");
    expect(followUpKind(f("Supervisor title"))).toBe("");
    expect(followUpKind(f("Company name"))).toBe("");
    expect(followUpKind(f("May we contact you by text message?", "radio"))).toBe("");
  });
  it("a job's key: its company, title and start year, the same however it's typed", () => {
    expect(workKey({ company: " Quillstone, Inc. ", title: "Support  Analyst", start_year: 2020 })).toBe("quillstone inc|support analyst|2020");
    expect(workKey({ company: "", title: "Analyst" })).toBe("");
    expect(workKey(null)).toBe("");
    expect(jobLabel(WORK[0])).toBe("Support Analyst at Quillstone");
  });
  it("May we contact: Yes or No only", () => {
    expect(followUpAnswer("may_contact", "Yes, you may")).toBe("Yes");
    expect(followUpAnswer("may_contact", "no")).toBe("No");
    expect(followUpAnswer("may_contact", "Maybe later")).toBe("");
    expect(followUpAnswer("reason_leaving", "  Moved\nto Portland ")).toBe("Moved to Portland");
    expect(followUpValues("may_contact", "Yes")).toEqual(["Yes"]);
    expect(followUpValues("supervisor", "Dana Reyes")).toEqual(["Dana Reyes"]);
  });
});

// A Greenhouse-like page: one block per job, "+ Add another", follow-ups in
// each block (reason BEFORE the company in the second layout).
const row = (reasonFirst) => `<div class="job">
  ${reasonFirst ? '<label>Reason for leaving <input class="why"></label>' : ""}
  <label>Company name <input class="co"></label>
  <label>Title <input class="ti"></label>
  ${reasonFirst ? "" : '<label>Reason for leaving <input class="why"></label>'}
  <label>Supervisor name <input class="sup"></label>
  <fieldset><legend>May we contact this employer?</legend>
    <label><input type="radio" name="mc" value="Yes"> Yes</label><label><input type="radio" name="mc" value="No"> No</label></fieldset></div>`;

function page(reasonFirst = false) {
  const doc = parse(`<form><h3>Employment history</h3><div class="wrap"><div class="rows">${row(reasonFirst)}</div>
    <button type="button" class="add">+ Add another</button></div>
    <button type="button" id="send">Submit application</button></form>`);
  let n = 0;
  doc.querySelector(".add").addEventListener("click", () => {
    n++;
    doc.querySelector(".rows").insertAdjacentHTML("beforeend", row(reasonFirst).replaceAll('name="mc"', `name="mc${n}"`));
  });
  let sent = 0;
  doc.getElementById("send").addEventListener("click", () => sent++);
  return { doc, sent: () => sent };
}

const sendSpy = () => vi.fn(async () => ({ ok: true }));
function copyOf(work, mode = "on", followUps = {}) {
  return {
    values: profileValues({ first_name: "Wren", last_name: "Calloway" }, "wren@example.com"),
    answers: [],
    taught: [],
    history: { work },
    languages: [],
    work: { mode, follow_ups: followUps },
  };
}

async function fill(doc, copy, send = sendSpy()) {
  const s = createSession({ doc, send, visible: () => true, userEdited: () => false });
  await fillSections(doc, copy, { session: s, auto: false, userEdited: () => false, wait: NOW });
  await s.fillKnown(copy);
  return s;
}

const vals = (doc, sel) => [...doc.querySelectorAll(sel)].map((i) => i.value);
const picked = (doc) => [...doc.querySelectorAll(".job")].map((j) => j.querySelector('input[type="radio"]:checked')?.value || "");

describe("follow-ups with the switch on", () => {
  it("each block gets its own job's kept answers, rows added with the page's own button", async () => {
    const { doc, sent } = page();
    const kept = { [Q]: { reason_leaving: "Moved to Portland", supervisor: "Dana Reyes", may_contact: "Yes" }, [T]: { reason_leaving: "Internship ended", may_contact: "No" } };
    const s = await fill(doc, copyOf(WORK, "on", kept));
    expect(sent()).toBe(0);
    expect(vals(doc, ".co")).toEqual(["Quillstone", "Tidewell"]);
    expect(vals(doc, ".why")).toEqual(["Moved to Portland", "Internship ended"]);
    expect(picked(doc)).toEqual(["Yes", "No"]);
    // Tidewell's supervisor was never answered: a card naming that job.
    expect(vals(doc, ".sup")).toEqual(["Dana Reyes", ""]);
    const left = s.report().need_you.filter((n) => n.reason === "work_follow_up");
    expect(left).toHaveLength(1);
    expect(left[0].work).toEqual({ key: T, kind: "supervisor", label: "Help Desk Intern at Tidewell" });
    expect(left[0].personal).toBe(true);
    expect(left[0].note).toMatch(/Tidewell/);
  });

  it("a block whose job can't be told (reason above the company, all in one box) is asked, never guessed", async () => {
    const doc = parse(`<form><h3>Employment history</h3>
      <label>Company name <input class="co"></label><label>Title <input class="ti"></label><label>Reason for leaving <input class="why"></label>
      <label>Company name <input class="co"></label><label>Title <input class="ti"></label><label>Reason for leaving <input class="why"></label></form>`);
    const kept = { [Q]: { reason_leaving: "Moved to Portland" }, [T]: { reason_leaving: "Internship ended" } };
    const s = await fill(doc, copyOf(WORK, "on", kept));
    expect(vals(doc, ".co")).toEqual(["Quillstone", "Tidewell"]);
    expect(vals(doc, ".why")).toEqual(["", ""]);
    const left = s.report().need_you.filter((n) => n.reason === "work_follow_up");
    expect(left.map((n) => n.work.key)).toEqual(["", ""]);
  });

  it("the reason above its company in each block still finds its own job", async () => {
    const { doc } = page(true);
    const kept = { [Q]: { reason_leaving: "Moved to Portland" }, [T]: { reason_leaving: "Internship ended" } };
    await fill(doc, copyOf(WORK, "on", kept));
    expect(vals(doc, ".why")).toEqual(["Moved to Portland", "Internship ended"]);
  });

  it("a block whose company the user typed as another employer: asked, never filled or kept", async () => {
    const { doc } = page();
    doc.querySelector(".co").value = "Typed By Me";
    const edited = new WeakSet([doc.querySelector(".co")]);
    const send = sendSpy();
    const s = createSession({ doc, send, visible: () => true, userEdited: (el) => edited.has(el) });
    const copy = copyOf(WORK.slice(0, 1), "on", { [Q]: { reason_leaving: "Moved to Portland" } });
    await s.fillKnown(copy);
    expect(doc.querySelector(".co").value).toBe("Typed By Me");
    expect(doc.querySelector(".why").value).toBe("");
    const card = s.report().need_you.find((n) => n.reason === "work_follow_up" && n.work.kind === "reason_leaving");
    expect(card.work.key).toBe("");
  });

  it("an answer on the card is kept for that job only, never as a custom answer", async () => {
    const { doc } = page();
    const send = sendSpy();
    const s = await fill(doc, copyOf(WORK.slice(0, 1), "on", {}), send);
    const card = s.report().need_you.find((n) => n.reason === "work_follow_up" && n.work.kind === "reason_leaving");
    send.mockClear();
    const r = await s.fix(card.id, "Moved to Portland");
    expect(r.ok).toBe(true);
    expect(doc.querySelector(".why").value).toBe("Moved to Portland");
    const types = send.mock.calls.map(([m]) => m.type);
    expect(types).not.toContain("saveCustomAnswers");
    expect(send).toHaveBeenCalledWith({ type: "saveWorkFollowUp", key: Q, label: "Support Analyst at Quillstone", kind: "reason_leaving", answer: "Moved to Portland" });
  });

  it("a box whose job can't be told: filled when answered, kept nowhere", async () => {
    const doc = parse(`<form><h3>Employment history</h3>
      <label>Company name <input class="co"></label><label>Reason for leaving <input class="why"></label>
      <label>Company name <input class="co"></label><label>Reason for leaving <input class="why"></label></form>`);
    const send = sendSpy();
    const s = await fill(doc, copyOf(WORK, "on", {}), send);
    const card = s.report().need_you.find((n) => n.reason === "work_follow_up");
    send.mockClear();
    expect((await s.fix(card.id, "Moved")).ok).toBe(true);
    expect(send.mock.calls.map(([m]) => m.type)).not.toContain("saveCustomAnswers");
    expect(send.mock.calls.map(([m]) => m.type)).not.toContain("saveWorkFollowUp");
  });
});

describe("before the one tap (no résumé's jobs on this fill)", () => {
  it("nothing is asked about past jobs yet, and nothing filled", async () => {
    const { doc } = page();
    const s = await fill(doc, { ...copyOf([], "on", { [Q]: { reason_leaving: "Moved to Portland" } }), history: null });
    expect(vals(doc, ".why")).toEqual([""]);
    expect(s.report().need_you.some((n) => n.reason === "work_follow_up")).toBe(false);
  });
});

describe("with the switch off", () => {
  it("follow-ups are left as before, and nothing per job is asked", async () => {
    const { doc } = page();
    const kept = { [Q]: { reason_leaving: "Moved to Portland" } };
    const s = await fill(doc, copyOf(WORK, "off", kept));
    expect(vals(doc, ".co")).toEqual(["Quillstone", "Tidewell"]);
    expect(vals(doc, ".why")).toEqual(["", ""]);
    expect(s.report().need_you.some((n) => n.reason === "work_follow_up")).toBe(false);
  });
});

describe("followUpPlaces", () => {
  it("only boxes in a job section, by the one company box their block holds", () => {
    const { doc } = page();
    doc.querySelector(".add").click();
    const fields = [...doc.querySelectorAll("input")].map((el, i) => ({ id: `f${i}`, el, kind: el.type === "radio" ? "radio" : "text", question: el.closest("label,fieldset")?.textContent.trim().split("\n")[0] || "", hints: {} }));
    const places = new Map(fields.map((f) => [f.id, { section: "job", part: f.el.className === "co" ? "company" : "", block: [...doc.querySelectorAll(".job")].indexOf(f.el.closest(".job")) }]));
    const got = followUpPlaces(fields, places);
    const whys = fields.filter((f) => f.el.className === "why").map((f) => got.get(f.id));
    expect(whys).toMatchObject([
      { kind: "reason_leaving", block: 0 },
      { kind: "reason_leaving", block: 1 },
    ]);
    expect(whys.map((w) => w.company.el.className)).toEqual(["co", "co"]);
  });
});
