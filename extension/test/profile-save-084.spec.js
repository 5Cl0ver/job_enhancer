// Spec 084 T027 (contracts/extension-messages.md section 3.3, research D33,
// D40, D49, D52): what the new path learns when the user moves on. The
// page sorts the boxes the matcher decided (noticeFrom); the background
// turns them into the answer queue's entries (savesFor), which the queue
// sends (or keeps, offline). Invented answers only.
import { describe, expect, it, vi } from "vitest";
import { createAnswerQueue } from "../src/background/answerQueue.js";
import { dayOf, flipped, heldAnswer, linkedBy, linksToday, noticeFrom, pendingPicked, savesFor } from "../src/autofill/profile/save.js";
import { cleanQuestion } from "../src/autofill/profile/clean.js";
import { createResolveClient } from "../src/autofill/profile/resolveClient.js";

const OWNER = "wren@example.com";
const TODAY = "2026-12-16";
const INDEX = {
  fields: {
    "contact.phone": { label: "Phone", reuse: "everywhere", type: "text" },
    "avail.start_date": { label: "Start date", reuse: "everywhere", type: "date" },
    "age.over_18": { label: "18 or older", reuse: "everywhere", type: "yes_no" },
    "pay.expected": { label: "Expected pay", reuse: "job", type: "money" },
    "legal.agreement": { label: "Agreements and signatures", reuse: "never", type: "text" },
  },
};
const COPY = { fields: { "contact.phone": { value: "503-555-0142", value_text: "503-555-0142" } }, job_fields: [] };

const box = (over) => ({ field_key: null, layer: null, decision: "fill", wording: "Phone", kind: "text", value: "", kept: false, typed: false, ...over });
const MSG = { site: "jobs.lever.example/larkspur", companyKey: "Larkspur", savedJobId: null };

function disk(start = {}) {
  const held = { ...start };
  return {
    held,
    get: async (key) => (key in held ? { [key]: structuredClone(held[key]) } : {}),
    set: async (items) => Object.assign(held, structuredClone(items)),
  };
}
const saves = (over = {}) => ({
  field: vi.fn(async () => ({ ok: true })),
  wording: vi.fn(async () => ({ ok: true })),
  forms: vi.fn(async (body) => ({ results: body.items.map((_, n) => ({ n, field_key: `custom.f${n}`, created: true })) })),
  ...over,
});

describe("the page's half: which boxes teach what", () => {
  it("a kept fill links its wording, `rule` for the rules' layers and `ai` for the AI's", () => {
    const out = noticeFrom([
      box({ field_key: "contact.phone", layer: "pattern", wording: "Best number to reach you", kept: true }),
      box({ field_key: "avail.start_date", layer: "ai", decision: "check", wording: "Soonest you could begin?", kept: true }),
    ]);
    expect(out.kept).toEqual([
      { field_key: "contact.phone", wording: "Best number to reach you", layer: "pattern" },
      { field_key: "avail.start_date", wording: "Soonest you could begin?", layer: "ai" },
    ]);
    expect(savesFor({ ...MSG, kept: out.kept }, { copy: COPY, index: INDEX, today: TODAY }).entries.map((e) => [e.field_key, e.linked_by])).toEqual([
      ["contact.phone", "rule"],
      ["avail.start_date", "ai"],
    ]);
  });

  it("a wording already the user's or shared is never linked again (D33)", () => {
    const out = noticeFrom([box({ field_key: "contact.phone", layer: "user_wording", kept: true }), box({ field_key: "contact.phone", layer: "shared_wording", wording: "Mobile", kept: true })]);
    expect(out.kept).toEqual([]);
    expect([linkedBy("user_wording"), linkedBy("shared_wording"), linkedBy("catalog_example"), linkedBy("near"), linkedBy("ai"), linkedBy("legacy"), linkedBy(null)]).toEqual([null, null, "rule", "rule", "ai", "rule", null]);
  });

  it("a kept legacy fill is linked to the catalog field of its legacy key (D52)", async () => {
    // The legacy layer names the catalog field whose legacy key it filled.
    const index = (await import("./fixtures/match-index.json")).default.index;
    const send = vi.fn(async () => ({ ok: true, matches: [{ id: "f1", decision: "fallback", field_key: null, layer: null }] }));
    const client = createResolveClient({ send, index });
    client.start([{ id: "f1", question: "Your telephone digits", kind: "text" }]);
    await client.wait();
    const d = client.decide({ id: "f1", question: "Your telephone digits", kind: "text" }, {}, () => ({ values: ["503-555-0142"], source: "profile", key: "phone" }));
    expect(d).toMatchObject({ matchLayer: "legacy", fieldKey: "contact.phone", matchField: "contact.phone" });
    const out = noticeFrom([box({ field_key: d.matchField, layer: d.matchLayer, decision: "legacy", wording: "Your telephone digits", kept: true })]);
    const { entries } = savesFor({ ...MSG, kept: out.kept }, { copy: COPY, index: INDEX, today: TODAY });
    expect(entries).toEqual([{ question_key: `wording:${cleanQuestion("Your telephone digits")}`, question_text: "Your telephone digits", field_key: "contact.phone", linked_by: "rule", host: "jobs.lever.example" }]);
  });

  it("a pick in \"Which is this?\" links the wording with `you`, kept or typed over", () => {
    const out = noticeFrom([box({ field_key: "avail.start_date", layer: "chosen", decision: "chosen", chosen: true, wording: "When are you free?", kept: true })]);
    expect(out.chosen).toEqual([{ field_key: "avail.start_date", wording: "When are you free?" }]);
    expect(out.kept).toEqual([]);
    const { entries } = savesFor({ ...MSG, chosen: out.chosen }, { copy: COPY, index: INDEX, today: TODAY });
    expect(entries[0]).toMatchObject({ field_key: "avail.start_date", linked_by: "you" });
  });

  it("an answer typed into a box the matcher named is that field's; into an unsure or unknown box, a new question's", () => {
    const out = noticeFrom([
      box({ field_key: "avail.start_date", decision: "no_answer", wording: "Start date", value: "2027-01-04", typed: true, widget: "date" }),
      box({ field_key: "avail.start_date", decision: "ask", wording: "When could you be here?", value: "January", typed: true }),
      box({ field_key: null, decision: "unknown", wording: "Shoe size", kind: "select", widget: "select", options: ["8", "9", "10"], value: "9", typed: true }),
      box({ field_key: "legal.agreement", decision: "never", wording: "Sign here", value: "Wren Ash", typed: true }),
      box({ field_key: "contact.phone", decision: "fill", wording: "Phone", value: "503-555-0142", typed: true, same: true }),
    ]);
    expect(out.typed).toEqual([{ field_key: "avail.start_date", wording: "Start date", value: "2027-01-04", kind: "text", widget: "date" }]);
    expect(out.unknown.map((u) => u.wording)).toEqual(["When could you be here?", "Shoe size"]);
    expect(out.unknown[1]).toMatchObject({ value: "9", kind: "select", options: ["8", "9", "10"] });
  });

  it("an answer typed under `negate` is saved the right way round, or not at all", () => {
    expect([flipped("Yes"), flipped("No"), flipped("Maybe")]).toEqual(["No", "Yes", null]);
    const out = noticeFrom([
      box({ field_key: "age.over_18", transform: "negate", wording: "Are you under 18?", value: "No", typed: true }),
      box({ field_key: "age.over_18", transform: "negate", wording: "Are you under 18 years?", value: "Ask me later", typed: true }),
    ]);
    expect(out.typed.map((t) => t.value)).toEqual(["Yes"]);
  });

  it("a box today's path reads by a field's not_ key teaches that field the right way round", () => {
    const out = noticeFrom([box({ field_key: "auth.sponsorship", layer: "legacy", decision: "legacy", transform: "negate", wording: "I will not require visa sponsorship", value: "Yes", typed: true })]);
    expect(out.typed).toEqual([expect.objectContaining({ field_key: "auth.sponsorship", value: "No" })]);
  });

  it("a private or personal box the page marks is never a new question: its answer stays on the page", () => {
    const out = noticeFrom([
      box({ decision: "unknown", wording: "Passport number", value: "X1234567", typed: true, personal: true }),
      box({ decision: "legacy", wording: "Please explain the conviction", value: "An invented reason", typed: true, personal: true }),
      box({ decision: "unknown", wording: "Shoe size", value: "9", typed: true }),
    ]);
    expect(out.unknown.map((u) => u.wording)).toEqual(["Shoe size"]);
    expect(JSON.stringify(out)).not.toContain("X1234567");
  });
});

describe("the background's half: what is saved, linked and held", () => {
  it("a sensitive field whose answer waits for its confirmation counts as answered: a different one waits for the tap (D49)", () => {
    const copy = { fields: {}, needs_confirm: ["selfid.gender"], job_fields: [] };
    const { entries, pending } = savesFor({ ...MSG, typed: [{ field_key: "selfid.gender", wording: "Gender", value: "Man" }] }, { copy, index: INDEX, today: TODAY });
    expect(entries).toEqual([]);
    expect(Object.keys(pending)).toEqual(["selfid.gender"]);
  });

  it("085-D: a sensitive field's FIRST typed answer waits for the tap too, never saved as confirmed by itself", () => {
    const index = { fields: { ...INDEX.fields, "selfid.veteran": { label: "Veteran status", reuse: "everywhere", type: "choice", sensitive: true } } };
    const copy = { fields: {}, needs_confirm: [], job_fields: [] };
    const { entries, pending } = savesFor({ ...MSG, typed: [{ field_key: "selfid.veteran", wording: "Are you a protected veteran?", value: "No" }] }, { copy, index, today: TODAY, owner: OWNER });
    expect(entries).toEqual([]);
    expect(pending["selfid.veteran"]).toMatchObject({ field_key: "selfid.veteran", value: "No", label: "Veteran status", owner: OWNER });
    // An ordinary field's first answer is still saved at once.
    expect(savesFor({ ...MSG, typed: [{ field_key: "avail.start_date", wording: "Start date", value: "2027-01-04" }] }, { copy, index, today: TODAY }).entries).toHaveLength(1);
  });

  it("a held answer belongs to the account it was typed for: another account's is never sent", () => {
    const { pending } = savesFor({ ...MSG, typed: [{ field_key: "contact.phone", wording: "Phone", value: "503-555-0199" }] }, { copy: COPY, index: INDEX, today: TODAY, owner: OWNER });
    expect(pending["contact.phone"].owner).toBe(OWNER);
    const held = { fields: pending };
    expect(pendingPicked(held, ["contact.phone"], OWNER)).toEqual([{ question_key: "field:contact.phone", question_text: "Phone", value: "503-555-0199", field_key: "contact.phone", host: "jobs.lever.example", company_key: "larkspur" }]);
    expect(pendingPicked(held, ["contact.phone"], "someone@example.com")).toEqual([]);
    expect(pendingPicked(held, ["contact.phone"], null)).toEqual([]);
  });

  it("the day a wording is linked on is the browser's own date, not UTC's", () => {
    const late = new Date(2026, 11, 16, 23, 30).getTime();
    const early = new Date(2026, 11, 16, 0, 30).getTime();
    expect(dayOf(late)).toBe("2026-12-16");
    expect(dayOf(early)).toBe("2026-12-16");
  });

  it("a first answer for an empty field is saved at once", () => {
    const { entries, pending } = savesFor({ ...MSG, typed: [{ field_key: "avail.start_date", wording: "Start date", value: "2027-01-04", kind: "text", widget: "date" }] }, { copy: COPY, index: INDEX, today: TODAY });
    expect(pending).toEqual({});
    expect(entries).toEqual([
      { question_key: "field:avail.start_date", question_text: "Start date", value: "2027-01-04", field_key: "avail.start_date", widget: "date", host: "jobs.lever.example", company_key: "larkspur" },
    ]);
  });

  it("a changed answer waits for the \"Update your profile?\" tap (D49)", () => {
    const { entries, pending } = savesFor({ ...MSG, typed: [{ field_key: "contact.phone", wording: "Phone", value: "503-555-0199", kind: "text" }] }, { copy: COPY, index: INDEX, today: TODAY });
    expect(entries).toEqual([]);
    expect(pending["contact.phone"]).toMatchObject({ question_key: "field:contact.phone", value: "503-555-0199", label: "Phone" });
  });

  it("with no copy of the profile held, every typed answer waits for the tap", () => {
    const { entries, pending } = savesFor({ ...MSG, typed: [{ field_key: "avail.start_date", wording: "Start date", value: "2027-01-04" }] }, { copy: null, index: INDEX, today: TODAY });
    expect(entries).toEqual([]);
    expect(Object.keys(pending)).toEqual(["avail.start_date"]);
  });

  it("a job's own answer counts as held for that job or company", () => {
    const copy = { fields: {}, job_fields: [{ field_key: "pay.expected", value: 90000, company_key: "larkspur" }] };
    expect(heldAnswer(copy, "pay.expected", { companyKey: "Larkspur" })).toBeTruthy();
    expect(heldAnswer(copy, "pay.expected", { companyKey: "Other" })).toBe(null);
    const { entries, pending } = savesFor({ ...MSG, typed: [{ field_key: "pay.expected", wording: "Expected salary", value: "95000" }] }, { copy, index: INDEX, today: TODAY });
    expect(entries).toEqual([]);
    expect(pending["pay.expected"]).toMatchObject({ company_key: "larkspur" });
  });

  it("a field never kept (agreements, signatures) is never saved nor linked", () => {
    const { entries, pending } = savesFor(
      { ...MSG, typed: [{ field_key: "legal.agreement", wording: "Sign here", value: "Wren Ash" }], kept: [{ field_key: "legal.agreement", wording: "I agree", layer: "pattern" }] },
      { copy: COPY, index: INDEX, today: TODAY },
    );
    expect(entries).toEqual([]);
    expect(pending).toEqual({});
  });

  it("a wording is linked at most once a day", () => {
    const kept = [{ field_key: "contact.phone", wording: "Best number to reach you", layer: "pattern" }];
    const first = savesFor({ ...MSG, kept }, { copy: COPY, index: INDEX, today: TODAY });
    expect(first.entries).toHaveLength(1);
    const again = savesFor({ ...MSG, kept }, { copy: COPY, index: INDEX, links: first.links, today: TODAY });
    expect(again.entries).toEqual([]);
    const tomorrow = savesFor({ ...MSG, kept }, { copy: COPY, index: INDEX, links: first.links, today: "2026-12-17" });
    expect(tomorrow.entries).toHaveLength(1);
    expect(linksToday(first.links, "2026-12-17")).toEqual({ day: "2026-12-17", keys: [] });
  });

  it("new questions go in one form_answers batch for the page", async () => {
    const msg = {
      ...MSG,
      unknown: [
        { wording: "Shoe size", value: "9", kind: "select", widget: "select", options: ["8", "9", "10"] },
        { wording: "Favourite tool?", value: "A lathe", kind: "text" },
      ],
    };
    const { entries } = savesFor(msg, { copy: COPY, index: INDEX, today: TODAY });
    const ps = saves();
    const q = createAnswerQueue({ storage: disk(), save: async () => ({}), profileSaves: ps });
    expect(await q.add(entries, { owner: OWNER })).toBe(2);
    const out = await q.flush(OWNER);
    expect(out).toMatchObject({ sent: 2, left: 0 });
    expect(ps.forms).toHaveBeenCalledTimes(1);
    expect(ps.forms.mock.calls[0][0]).toMatchObject({ site: "jobs.lever.example", company_key: "larkspur", items: [{ wording: "Shoe size", value: "9", kind: "select" }, { wording: "Favourite tool?", value: "A lathe", kind: "text" }] });
  });

  it("an offline save is sent later by the queue", async () => {
    const { entries } = savesFor({ ...MSG, typed: [{ field_key: "avail.start_date", wording: "Start date", value: "2027-01-04" }] }, { copy: COPY, index: INDEX, today: TODAY });
    const ps = saves({ field: vi.fn(async () => ({ error: "unreachable" })) });
    const q = createAnswerQueue({ storage: disk(), save: async () => ({}), profileSaves: ps });
    await q.add(entries, { owner: OWNER });
    expect(await q.flush(OWNER)).toMatchObject({ sent: 0, left: 1 });
    ps.field.mockImplementation(async () => ({ ok: true }));
    expect(await q.flush(OWNER)).toMatchObject({ sent: 1, left: 0 });
    expect(ps.field).toHaveBeenLastCalledWith("avail.start_date", expect.objectContaining({ value: "2027-01-04", wording: "Start date" }));
  });

  it("a batch item the app won't keep (NOT_SAVED, NEEDS_JOB) is dropped once, never tried again", async () => {
    const ps = saves({ forms: vi.fn(async (body) => ({ results: body.items.map((_, n) => ({ n, field_key: "pay.expected", error: n ? "NEEDS_JOB" : "NOT_SAVED" })) })) });
    const q = createAnswerQueue({ storage: disk(), save: async () => ({}), profileSaves: ps });
    const { entries } = savesFor({ site: "jobs.lever.example", unknown: [{ wording: "Sign to agree", value: "Wren" }, { wording: "Expected salary here", value: "90000" }] }, { copy: COPY, index: INDEX, today: TODAY });
    await q.add(entries, { owner: OWNER });
    expect(await q.flush(OWNER)).toMatchObject({ sent: 0, left: 0, dropped: 2 });
    expect(await q.flush(OWNER)).toMatchObject({ sent: 0, left: 0 });
    expect(ps.forms).toHaveBeenCalledTimes(1);
  });

  it("holds no value in a wording link, and nothing a person typed in the link memory", () => {
    const { entries, links } = savesFor({ ...MSG, kept: [{ field_key: "contact.phone", wording: "Best number to reach you", layer: "pattern" }] }, { copy: COPY, index: INDEX, today: TODAY });
    expect(entries[0].value).toBeUndefined();
    expect(JSON.stringify(links)).not.toContain("503");
  });
});
