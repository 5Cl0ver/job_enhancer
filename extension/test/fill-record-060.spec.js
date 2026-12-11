// Spec 060 C, "every fill is measured — never the values": what a fill
// record may hold (ids and fixed words only), and how it reaches the app
// (kept while its step is on show, sent once when the step is left, waiting
// in storage while the app can't be reached). Invented sites only.
import { describe, expect, it, vi } from "vitest";
import { cleanRecord, hostOf, leftOutcome, meaningId, newRecordId, sourceOf, stepKindOf, systemOf, widgetOf, withInstall } from "../src/autofill/fillRecord.js";
import { HOLD_MS, QUEUE_MAX, createFillRecords } from "../src/background/fillRecords.js";

const box = (over = {}) => ({ meaning: "phone", widget: "text", source: "profile", outcome: "verified", reason_code: null, ...over });
const raw = (over = {}) => ({ client_record_id: newRecordId(), system: "workday", host: "acme.wd5.myworkdayjobs.example", step_kind: "contact", trigger: "press", duration_ms: 1200, boxes_seen: 3, boxes: [box()], ...over });

describe("what a box is for, as an id — never its words", () => {
  const f = (question, kind = "text", hints = {}) => ({ question, kind, hints, options: [] });
  it("a profile box, a self-ID question, a question kind, a meaning; anything else is custom", () => {
    expect(meaningId(f("Phone number"))).toBe("phone");
    expect(meaningId(f("First name"))).toBe("first_name");
    expect(meaningId(f("Are you a protected veteran?", "radio"))).toBe("veteran");
    expect(meaningId(f("How did you hear about us?", "select"))).toBe("how_heard");
    // A meaning's own number never travels ("@m:lift_weight#50lb" → "lift_weight").
    expect(meaningId(f("Are you able to lift 50 pounds?", "radio"))).toBe("lift_weight");
    expect(meaningId(f("What is your favourite harbour bird, and why?"))).toBe("custom");
    expect(meaningId(f(""))).toBe("custom");
    expect(meaningId(null)).toBe("custom");
  });

  it("kinds, sources and reasons are fixed words", () => {
    expect(["text", "editable", "buttons", "checkbox_list", "spin", "month", "entry", ""].map(widgetOf)).toEqual(["text", "textarea", "radio", "checkbox", "date", "date", "other", "other"]);
    expect(sourceOf("history")).toBe("profile");
    expect(sourceOf("learned")).toBe("learned");
    expect(sourceOf("profile", "file")).toBe("job_files");
    expect(sourceOf("whatever")).toBe("none");
    expect(["sensitive", "consent", "pay_range", "secret"].map(leftOutcome)).toEqual(Array(4).fill("left_risky"));
    expect(["rejected", "didnt_stick"].map(leftOutcome)).toEqual(["did_not_stick", "did_not_stick"]);
    expect(leftOutcome("check_entry")).toBe("left_unsure");
    expect(["unknown", "no_data", "no_option", "a_new_reason"].map(leftOutcome)).toEqual(Array(4).fill("left_no_answer"));
  });

  it("the system and the domain, never the address", () => {
    expect(systemOf("https://acme.wd5.myworkdayjobs.com/en-US/careers/job/123/apply?source=x")).toBe("workday");
    expect(systemOf("https://boards.greenhouse.io/acme/jobs/1")).toBe("greenhouse");
    expect(systemOf("https://app.trinethire.com/companies/1/jobs/2")).toBe("trinet_hire");
    expect(systemOf("https://careers.acme.example/apply")).toBe("generic");
    expect(systemOf("not an address")).toBe("generic");
    expect(hostOf("https://Careers.Acme.example:8443/apply?email=someone@example.com#step2")).toBe("careers.acme.example");
    expect(hostOf("nope")).toBe("");
  });

  it("the kind of step, from its boxes' ids alone", () => {
    const b = (meaning, widget = "text") => ({ meaning, widget });
    expect(stepKindOf([b("first_name"), b("email"), b("phone"), b("custom")])).toBe("contact");
    expect(stepKindOf([b("gender", "select"), b("veteran", "radio"), b("custom")])).toBe("eeo");
    expect(stepKindOf([b("custom"), b("how_heard"), b("custom")])).toBe("questions");
    expect(stepKindOf([b("job_title"), b("job_company"), b("edu_school")])).toBe("experience");
    expect(stepKindOf([b("resume_file", "file")])).toBe("resume");
    expect(stepKindOf([b("email")], { signup: true })).toBe("signup");
    expect(stepKindOf([], { review: true })).toBe("review");
    expect(stepKindOf([])).toBe("other");
  });
});

describe("the last look before a record leaves the page", () => {
  it("only the known fields are copied: a value, a label or an address has nowhere to go", () => {
    const out = cleanRecord({
      ...raw({ boxes: [{ ...box(), value: "503-555-0188", label: "Phone number", question: "What is your phone?", options: ["a", "b"] }] }),
      url: "https://acme.example/apply?email=someone@example.com",
      step_name: "My Information",
      profile: { first_name: "Marisol" },
    });
    expect(Object.keys(out).sort()).toEqual(["boxes", "boxes_seen", "client_record_id", "duration_ms", "host", "step_index", "step_kind", "system", "trigger"]);
    expect(Object.keys(out.boxes[0]).sort()).toEqual(["meaning", "method", "outcome", "reason_code", "source", "widget"]);
    expect(JSON.stringify(out)).not.toMatch(/503|Marisol|Phone number|someone@|My Information/);
  });

  it("free text where an id belongs becomes 'custom' or goes; an unknown outcome drops the box", () => {
    const out = cleanRecord(
      raw({
        system: "Workday (Acme)",
        step_kind: "My Information",
        trigger: "magic",
        boxes: [
          box({ meaning: "What is your phone number?" }),
          box({ meaning: "Phone" }),
          box({ reason_code: "The site said: bad zip 97999" }),
          box({ source: "guess" }),
          box({ outcome: "filled" }),
          box({ widget: "fancy" }),
          null,
        ],
      }),
    );
    expect(out).toMatchObject({ system: "generic", step_kind: "other", trigger: "press" });
    expect(out.boxes.map((b) => b.meaning)).toEqual(["custom", "custom", "phone", "phone"]);
    expect(out.boxes[2].reason_code).toBeNull();
    expect(out.boxes[3].source).toBe("none");
  });

  it("no id or no site: no record; never more than 300 boxes", () => {
    expect(cleanRecord(raw({ client_record_id: "x" }))).toBeNull();
    expect(cleanRecord(raw({ host: "acme.example/apply?x=1" }))).toBeNull();
    expect(cleanRecord(null)).toBeNull();
    expect(cleanRecord(raw({ boxes: Array(400).fill(box()) })).boxes).toHaveLength(300);
  });

  it("the install's part: this version, this install, only a real saved job's id", () => {
    const rec = cleanRecord(raw());
    const job = "3f2b8c1e-0d4a-4e6f-9a7b-1c2d3e4f5a6b";
    expect(withInstall(rec, { install_id: "install-abc123", version: "0.65.0", saved_job_id: job, job_confidence: "linked" })).toMatchObject({ install_id: "install-abc123", version: "0.65.0", saved_job_id: job, job_confidence: "linked" });
    expect(withInstall(rec, { install_id: "install-abc123", version: "0.65.0", saved_job_id: "Dock Supervisor at Acme", job_confidence: "linked" })).toMatchObject({ saved_job_id: null, job_confidence: "none" });
    expect(withInstall(rec, { install_id: "install-abc123", version: "soon" })).toBeNull();
    expect(withInstall(rec, { version: "0.65.0" })).toBeNull();
  });
});

describe("sent once, when the step is left (never sent and then corrected)", () => {
  function setup({ answers = [] } = {}) {
    let list = [];
    let clock = 1_000_000;
    const account = { email: "wren@example.com" };
    const posted = [];
    const post = vi.fn(async (body) => {
      posted.push(body);
      return answers.length ? answers.shift() : "sent";
    });
    const q = createFillRecords({
      store: { get: async () => list, set: async (next) => void (list = next) },
      post,
      install: async () => ({ install_id: "install-abc123", version: "0.65.0" }),
      owner: async () => account.email,
      now: () => clock,
    });
    return { q, post, posted, account, queue: () => list, tick: (ms) => (clock += ms) };
  }
  const msg = (record, over = {}) => ({ record, final: false, load: "load-1", seq: 0, ...over });

  it("a record waits while its step is on show; what changed since replaces it; leaving the step sends it once", async () => {
    const { q, posted, queue } = setup();
    const rec = raw({ boxes: [box({ meaning: "first_name" }), box({ meaning: "phone" })] });
    await q.keep(7, 0, msg(rec));
    expect(posted).toEqual([]);
    expect(queue()).toHaveLength(1);
    // The user changes a box Job Catcher filled, before leaving the step.
    const changed = { ...rec, boxes: [box({ meaning: "first_name", outcome: "changed_by_user" }), box({ meaning: "phone" })] };
    await q.keep(7, 0, msg(changed));
    expect(posted).toEqual([]);
    expect(queue()).toHaveLength(1);
    await q.keep(7, 0, msg(changed, { final: true }));
    await q.flush();
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ client_record_id: rec.client_record_id, install_id: "install-abc123", version: "0.65.0", step_index: 0 });
    expect(posted[0].boxes.map((b) => b.outcome)).toEqual(["changed_by_user", "verified"]);
    expect(queue()).toEqual([]);
    // A late copy of a record that's done changes nothing and sends nothing.
    await q.keep(7, 0, msg(rec, { final: true }));
    await q.flush();
    expect(posted).toHaveLength(1);
  });

  it("the tab closing ends its records; another tab's keep waiting", async () => {
    const { q, posted, queue } = setup();
    await q.keep(7, 0, msg(raw()));
    await q.keep(8, 0, msg(raw()));
    await q.tabDone(7);
    expect(posted).toHaveLength(1);
    expect(queue().map((r) => r.tabId)).toEqual([8]);
  });

  it("offline, asleep or signed out: it waits and goes later, once; refused for good is dropped", async () => {
    const { q, posted, queue } = setup({ answers: ["later", "later", "sent", "refused"] });
    const a = raw();
    const b = raw();
    await q.keep(7, 0, msg(a, { final: true }));
    await q.flush();
    expect(queue()).toHaveLength(1); // still waiting
    await q.keep(7, 0, msg(b, { final: true, seq: 1 })); // its own try: "later" again — a stops the line
    await q.flush(); // a: sent; b: refused — both gone, neither tried again
    expect(queue()).toEqual([]);
    expect(await q.flush()).toBe(0);
    expect(posted.filter((p) => p.client_record_id === a.client_record_id).length).toBe(3);
    expect(posted.filter((p) => p.client_record_id === b.client_record_id).length).toBe(1);
  });

  it("a record is only ever sent under the account that made it", async () => {
    const { q, posted, account, queue } = setup({ answers: ["later", "later"] });
    await q.keep(7, 0, msg(raw(), { final: true }));
    await q.flush(); // asleep both times: it waits
    account.email = "someone.else@example.com";
    expect(await q.flush()).toBe(0);
    expect(posted).toHaveLength(2); // never offered under the other account
    expect(queue()).toHaveLength(1);
    account.email = "wren@example.com";
    expect(await q.flush()).toBe(1);
    expect(queue()).toEqual([]);
  });

  it("a record never said to be done (the tab crashed) is sent as it last was, after a while", async () => {
    const { q, posted, tick } = setup();
    await q.keep(7, 0, msg(raw()));
    await q.flush();
    expect(posted).toEqual([]);
    tick(HOLD_MS + 1);
    expect(await q.flush()).toBe(1);
  });

  it("at most 50 wait: the newest are kept", async () => {
    const { q, queue } = setup({ answers: Array(200).fill("later") });
    const ids = [];
    for (let i = 0; i < QUEUE_MAX + 5; i++) {
      const r = raw();
      ids.push(r.client_record_id);
      await q.keep(7, 0, msg(r, { final: true, seq: i }));
    }
    await q.flush();
    expect(queue()).toHaveLength(QUEUE_MAX);
    const waiting = new Set(queue().map((r) => r.id));
    expect(ids.slice(-10).every((id) => waiting.has(id))).toBe(true);
  });

  it("one number per step of the page: a form in a frame and the page around it are one step", async () => {
    const { q, queue } = setup({ answers: Array(20).fill("later") });
    const at = () => raw({ host: "acme.example" });
    // The page says its step; its own record and its frame's (another copy, its own count) are that step.
    await q.topStep(7, { load: "TOP", seq: 0 });
    await q.keep(7, 0, msg(at(), { load: "TOP", seq: 0 }));
    await q.keep(7, 3, msg(at(), { load: "FRAME", seq: 0 }));
    // The next step, in place: the frame's record comes first this time.
    await q.topStep(7, { load: "TOP", seq: 1 });
    await q.keep(7, 3, msg(at(), { load: "FRAME2", seq: 0 }));
    await q.keep(7, 0, msg(at(), { load: "TOP", seq: 1 }));
    expect(queue().map((r) => r.body.step_index)).toEqual([0, 0, 1, 1]);
  });

  it("the step count survives the worker sleeping (it is kept in storage, not in memory)", async () => {
    const kept = new Map();
    const steps = { get: async (t) => kept.get(t) || null, set: async (t, v) => void kept.set(t, v), remove: async (t) => void kept.delete(t) };
    let list = [];
    const make = () =>
      createFillRecords({
        store: { get: async () => list, set: async (next) => void (list = next) },
        post: async () => "later",
        install: async () => ({ install_id: "install-abc123", version: "0.65.0" }),
        steps,
      });
    const first = make();
    await first.topStep(7, { load: "L1", seq: 0 });
    await first.keep(7, 0, msg(raw({ host: "acme.example" }), { load: "L1", seq: 0 }));
    // The worker slept and woke: a new instance, the same storage.
    const second = make();
    await second.topStep(7, { load: "L1", seq: 1 });
    await second.keep(7, 0, msg(raw({ host: "acme.example" }), { load: "L1", seq: 1 }));
    expect(list.map((r) => r.body.step_index)).toEqual([0, 1]);
    await second.tabDone(7);
    expect(kept.has(7)).toBe(false);
  });

  it("a record that keeps failing never holds the others up: it goes to the back of the line", async () => {
    const { q, posted, queue } = setup({ answers: ["later", "later", "sent", "later"] });
    const a = raw();
    const b = raw();
    await q.keep(7, 0, msg(a, { final: true })); // a: later
    await q.keep(8, 0, msg(b, { final: true })); // a again: later, and b moves ahead of it
    await q.flush(); // b: sent (never stuck behind a); a: later
    expect(queue().map((r) => r.id)).toEqual([a.client_record_id]);
    expect(posted.map((p) => p.client_record_id)).toEqual([a.client_record_id, a.client_record_id, b.client_record_id, a.client_record_id]);
  });

  it("steps are numbered per tab and site: a second press on a step keeps its number", async () => {
    const { q, queue } = setup({ answers: Array(20).fill("later") });
    const at = (host) => raw({ host });
    await q.keep(7, 0, msg(at("acme.example"), { load: "L1", seq: 0 }));
    await q.keep(7, 0, msg(at("acme.example"), { load: "L1", seq: 0 })); // pressed again, same step
    await q.keep(7, 0, msg(at("acme.example"), { load: "L1", seq: 1 })); // the next step in place
    await q.keep(7, 0, msg(at("acme.example"), { load: "L2", seq: 0 })); // the next page
    await q.keep(7, 0, msg(at("other.example"), { load: "L3", seq: 0 })); // another site
    await q.keep(9, 0, msg(at("acme.example"), { load: "L4", seq: 0 })); // another tab
    expect(queue().map((r) => r.body.step_index)).toEqual([0, 0, 1, 2, 0, 0]);
  });

  it("anything that isn't a clean record is never kept", async () => {
    const { q, queue } = setup();
    expect(await q.keep(7, 0, msg({ boxes: [{ value: "503-555-0188" }] }))).toBe(false);
    expect(await q.keep(7, 0, msg(null))).toBe(false);
    expect(queue()).toEqual([]);
  });
});
