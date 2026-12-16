// Spec 084 T025 (contracts/extension-messages.md section 3.4): the answer
// queue's three new kinds — a field's answer, a wording's link and a new
// question — keep their own fields, never fill as old answers, go to their
// own calls, and are dropped when the app refuses them for good.
// Invented answers only.
import { describe, expect, it, vi } from "vitest";
import { FORM_BATCH, createAnswerQueue, mergeQueued, ownerlessCount, ownerlessList, saveKindOf } from "../src/background/answerQueue.js";

function disk(start = {}) {
  const held = { ...start };
  return {
    held,
    get: async (key) => (key in held ? { [key]: structuredClone(held[key]) } : {}),
    set: async (items) => Object.assign(held, structuredClone(items)),
  };
}
const OWNER = "wren@example.com";
const FIELD = { question_key: "field:avail.start_date", question_text: "When could you start?", value: "2027-01-04", widget: "date", host: "jobs.lever.example", field_key: "avail.start_date" };
const WORDING = { question_key: "wording:soonest you could begin", question_text: "Soonest you could begin?", field_key: "avail.start_date", linked_by: "rule", host: "jobs.lever.example" };
const FORM = { question_key: "form:shoe size", question_text: "Shoe size", value: "9", options: ["8", "9", "10"], kind: "select", widget: "select", host: "jobs.lever.example", company_key: "larkspur", saved_job_id: "0b6a3a9e-5d1c-4f43-9a35-0d7c2e1f4b11" };

function saves(over = {}) {
  return {
    field: vi.fn(async () => ({ ok: true })),
    wording: vi.fn(async () => ({ ok: true })),
    forms: vi.fn(async (body) => ({ results: body.items.map((_, n) => ({ n, field_key: `custom.f${n}`, created: true })) })),
    ...over,
  };
}

describe("the career profile's saves in the answer queue", () => {
  it("knows the three key prefixes", () => {
    expect([FIELD, WORDING, FORM, { question_key: "profile:linkedin_url" }, { question_key: "a question" }].map(saveKindOf)).toEqual(["field", "wording", "form", "", ""]);
  });

  it("keeps field_key, linked_by, kind, company_key and saved_job_id, and the value as the profile takes it", async () => {
    const q = createAnswerQueue({ storage: disk(), save: async () => ({}) });
    expect(await q.add([FIELD, WORDING, FORM, { ...FIELD, question_key: "field:auth.authorized", value: true }], { owner: OWNER })).toBe(4);
    const [f, w, n, yes] = await q.pending(OWNER);
    expect(f).toMatchObject({ field_key: "avail.start_date", value: "2027-01-04", widget: "date", host: "jobs.lever.example" });
    expect(w).toMatchObject({ field_key: "avail.start_date", linked_by: "rule", answer: "" });
    expect(n).toMatchObject({ kind: "select", company_key: "larkspur", saved_job_id: FORM.saved_job_id, value: "9", options: ["8", "9", "10"] });
    expect(yes.value).toBe(true);
  });

  it("refuses a secret, an empty value, and a wording link with no field or another linker", async () => {
    const q = createAnswerQueue({ storage: disk(), save: async () => ({}) });
    const n = await q.add([
      { ...FORM, question_key: "form:verification code", question_text: "Enter the verification code we sent you", value: "482913" },
      { ...FIELD, value: "" },
      { ...WORDING, field_key: "" },
      { ...WORDING, linked_by: "page" },
    ]);
    expect(n).toBe(0);
  });

  it("never fills as an old answer (they aren't the answers a fill reads)", async () => {
    const storage = disk();
    const q = createAnswerQueue({ storage, save: async () => ({}) });
    await q.add([FIELD, WORDING, FORM], { owner: OWNER });
    const copy = { answers: [], profile: {} };
    expect(mergeQueued(copy, await q.read(), OWNER)).toBe(copy);
  });

  it("sends each to its own call: PUT fields, POST wordings, and one form-answers batch per site and job", async () => {
    const ps = saves();
    const save = vi.fn(async () => ({ saved: 0 }));
    const q = createAnswerQueue({ storage: disk(), save, profileSaves: ps });
    await q.add([FIELD, WORDING, FORM, { ...FORM, question_key: "form:hat size", question_text: "Hat size", value: "M", options: null }], { owner: OWNER });
    const out = await q.flush(OWNER);
    expect(out).toMatchObject({ sent: 4, left: 0, dropped: 0 });
    expect(save).not.toHaveBeenCalled();
    expect(ps.field).toHaveBeenCalledWith("avail.start_date", { value: "2027-01-04", wording: "When could you start?", widget: "date", site: "jobs.lever.example" });
    expect(ps.wording).toHaveBeenCalledWith({ text: "Soonest you could begin?", field_key: "avail.start_date", linked_by: "rule", site: "jobs.lever.example" });
    expect(ps.forms).toHaveBeenCalledTimes(1);
    const body = ps.forms.mock.calls[0][0];
    expect(body).toMatchObject({ site: "jobs.lever.example", company_key: "larkspur", saved_job_id: FORM.saved_job_id });
    expect(body.items).toEqual([
      { wording: "Shoe size", kind: "select", options: ["8", "9", "10"], value: "9", field_key: null, widget: "select" },
      { wording: "Hat size", kind: "select", options: null, value: "M", field_key: null, widget: "select" },
    ]);
  });

  it("new questions go 50 a call", async () => {
    const ps = saves();
    const q = createAnswerQueue({ storage: disk(), save: async () => ({}), profileSaves: ps });
    await q.add(Array.from({ length: FORM_BATCH + 7 }, (_, i) => ({ ...FORM, question_key: `form:question ${i}`, question_text: `Question ${i}`, value: `Answer ${i}` })), { owner: OWNER });
    await q.flush(OWNER);
    expect(ps.forms.mock.calls.map((c) => c[0].items.length)).toEqual([50, 7]);
  });

  it("an offline save waits, and goes on the next try", async () => {
    const down = saves({ field: vi.fn(async () => ({ error: "unreachable" })), wording: vi.fn(async () => ({ error: "unreachable" })), forms: vi.fn(async () => ({ error: "unreachable" })) });
    const storage = disk();
    const q = createAnswerQueue({ storage, save: async () => ({}), profileSaves: down });
    await q.add([FIELD, WORDING, FORM], { owner: OWNER });
    expect(await q.flush(OWNER)).toMatchObject({ sent: 0, left: 3 });
    const up = saves();
    const q2 = createAnswerQueue({ storage, save: async () => ({}), profileSaves: up });
    expect(await q2.flush(OWNER)).toMatchObject({ sent: 3, left: 0 });
  });

  it("an entry the app refuses for good (SECRET, JUNK, BAD_VALUE) is dropped, never retried", async () => {
    const ps = saves({
      field: vi.fn(async () => ({ refused: true })),
      forms: vi.fn(async () => ({ results: [{ n: 0, field_key: null, error: "JUNK" }] })),
    });
    const q = createAnswerQueue({ storage: disk(), save: async () => ({}), profileSaves: ps });
    await q.add([FIELD, WORDING, FORM], { owner: OWNER });
    expect(await q.flush(OWNER)).toMatchObject({ sent: 1, left: 0, dropped: 2 });
  });

  it("with no way to send them yet, they wait", async () => {
    const q = createAnswerQueue({ storage: disk(), save: async () => ({}) });
    await q.add([FIELD], { owner: OWNER });
    expect(await q.flush(OWNER)).toMatchObject({ sent: 0, left: 1 });
  });

  it("a wording link is never listed as an answer given signed out", async () => {
    const q = createAnswerQueue({ storage: disk(), save: async () => ({}) });
    await q.add([FIELD, WORDING]);
    const entries = await q.read();
    expect(ownerlessCount(entries)).toBe(1);
    expect(ownerlessList(entries)).toEqual([{ question_text: "When could you start?", answer: "2027-01-04", profile: false }]);
  });
});

describe("the three calls (background/profileSaves.js)", () => {
  const res = (status, body = {}) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

  it("reads the app's answers as the queue needs them", async () => {
    const { verdictOf } = await import("../src/background/profileSaves.js");
    expect(await verdictOf(res(200))).toEqual({ ok: true });
    expect(await verdictOf(res(422, { detail: { code: "SECRET" } }))).toEqual({ refused: true, code: "SECRET" });
    expect(await verdictOf(res(422, { detail: { code: "NEGATED_WORDING" } }))).toEqual({ ok: true });
    expect(await verdictOf(res(404, { detail: { code: "UNKNOWN_FIELD" } }))).toEqual({ refused: true });
    for (const s of [401, 409, 429, 500, 503]) expect((await verdictOf(res(s))).error).toBeTruthy();
    expect(await verdictOf(null)).toEqual({ error: "unreachable" });
  });

  it("sends each with the pass, to its own route", async () => {
    const { createProfileSaves } = await import("../src/background/profileSaves.js");
    const calls = [];
    const fetch = vi.fn(async (url, opts) => {
      calls.push({ url, method: opts.method, auth: opts.headers.Authorization, body: JSON.parse(opts.body) });
      return res(200, { results: [{ n: 0, field_key: "custom.a1", created: true }] });
    });
    const ps = createProfileSaves({ api: "https://api.example", token: async () => "jcx_pass", fetch });
    expect(await ps.field("avail.start_date", { value: "2027-01-04" })).toEqual({ ok: true });
    expect(await ps.wording({ text: "Soonest?", field_key: "avail.start_date", linked_by: "rule" })).toEqual({ ok: true });
    expect(await ps.forms({ items: [{ wording: "Shoe size", value: "9" }] })).toEqual({ results: [{ n: 0, field_key: "custom.a1", created: true }] });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "PUT https://api.example/v1/profile/fields/avail.start_date",
      "POST https://api.example/v1/profile/wordings",
      "POST https://api.example/v1/profile/form-answers",
    ]);
    expect(calls.every((c) => c.auth === "Bearer jcx_pass")).toBe(true);
  });

  it("signed out, nothing is sent and the entries wait", async () => {
    const { createProfileSaves } = await import("../src/background/profileSaves.js");
    const fetch = vi.fn();
    const ps = createProfileSaves({ api: "", token: async () => null, fetch });
    expect((await ps.field("x.y", {})).error).toBeTruthy();
    expect((await ps.forms({ items: [] })).error).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });
});
