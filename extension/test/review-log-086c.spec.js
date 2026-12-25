// Spec 086 C, review with sources: the application's review log
// (background/reviewLog.js), what a frame says about its boxes
// (autofill/reviewSnap.js) and where each answer came from (panel
// lib/sources.ts). Every box of every page is kept, guesses first; a record
// with no origin is worked out; what the user typed or left empty says so;
// secrets and sensitive answers are never kept; a new job starts afresh while
// a Workday host hop with the same job keeps the record. Invented people only.
import { describe, expect, it } from "vitest";
import { IDLE_MS, SECRET_MASK, SENSITIVE_MASK, anotherApplication, createReviewLog, keyFor, logBox, postingOf, reviewKey, reviewTabKey } from "../src/background/reviewLog.js";
import { hiddenFrameCount, reviewBoxes } from "../src/autofill/reviewSnap.js";
import { chipFor, cleanOrigin, originOf, reviewCounts, reviewRows } from "../panel/src/lib/sources.ts";
import { seenForPage } from "../panel/src/lib/aiSeen.ts";

/** chrome.storage.session, in memory. */
function memory() {
  const data = {};
  return {
    data,
    get: async (k) => {
      if (k == null) return { ...data };
      const keys = Array.isArray(k) ? k : [k];
      return Object.fromEntries(keys.filter((x) => x in data).map((x) => [x, structuredClone(data[x])]));
    },
    set: async (o) => Object.assign(data, structuredClone(o)),
    remove: async (k) => {
      for (const x of Array.isArray(k) ? k : [k]) delete data[x];
    },
  };
}

function logWith(start = Date.UTC(2026, 11, 17, 15)) {
  let t = start;
  const storage = memory();
  const log = createReviewLog({ storage, now: () => t });
  return { log, storage, tick: (ms) => (t += ms) };
}

const WD1 = "https://fernbrook.wd5.myworkdayjobs.com/en-US/Careers/job/Portland/Line-Cook_R-1042/apply/applyManually";
const WD2 = "https://wd5.myworkday.com/fernbrook/d/inst/apply/step2";

const PAGE1 = [
  { id: "first", question: "First name", kind: "text", value: "Wren", source: "profile", required: true },
  { id: "email", question: "Email", kind: "text", value: "wren@example.com", source: "profile", required: true },
  { id: "cv", question: "Upload your résumé", kind: "file", value: "Wren Calloway.pdf", source: "profile" },
];
const PAGE2 = [
  { id: "shift", question: "Which shift would you prefer?", kind: "radio", value: "Days", source: "ai", flag: true },
  { id: "pt", question: "Can you work PST business hours?", kind: "text", value: "Yes, Pacific hours", source: "learned", layer: "meaning", origin: { kind: "your_answer", site: "jobs.lever.co", answered_at: "2026-12-03T10:00:00Z" } },
  { id: "tool", question: "Which tool do you use most?", kind: "text", value: "Square POS", source: null },
  { id: "why", question: "Why this kitchen?", kind: "textarea", value: "", required: true, source: null },
  { id: "extra", question: "Anything else?", kind: "textarea", value: "", required: false, source: null },
];
const PAGE3 = [
  { id: "years", question: "Years in a kitchen", kind: "text", value: "6", source: "profile", changed: true },
  { id: "letter", question: "Cover letter", kind: "file", value: "Letter - Fernbrook.pdf", source: "profile" },
  { id: "start", question: "Earliest start date", kind: "text", value: "Jan 5, 2027", source: "profile", unsure: true },
];

describe("the review log: every box of every page (086 C)", () => {
  it("3 pages give every box, guesses first, each with its page", async () => {
    const { log } = logWith();
    await log.note(7, { savedJobId: "job-1", url: WD1, step: "My Information", boxes: PAGE1 });
    await log.note(7, { savedJobId: "job-1", url: WD1, step: "Application Questions", boxes: PAGE2 });
    const rec = await log.note(7, { savedJobId: "job-1", url: WD1, step: "Voluntary Disclosures", boxes: PAGE3 });
    expect(rec.pages.map((p) => p.step)).toEqual(["My Information", "Application Questions", "Voluntary Disclosures"]);
    const rows = reviewRows(rec);
    // Every box but the optional empty one.
    expect(rows.map((r) => r.id).sort()).toEqual(["cv", "email", "first", "letter", "pt", "shift", "start", "tool", "why", "years"].sort());
    expect(reviewCounts(rec)).toMatchObject({ boxes: 10, guesses: 4, pages: 3 });
    // Guesses first: the AI's, the user's earlier answer, the box left for the user, the unsure fill.
    expect(rows.slice(0, 4).map((r) => r.id)).toEqual(["shift", "pt", "why", "start"]);
    expect(rows.slice(0, 4).every((r) => r.guess)).toBe(true);
    expect(rows.slice(4).every((r) => !r.guess)).toBe(true);
    // Page order kept inside each part; page 1's boxes still there at the end.
    expect(rows.slice(4).map((r) => `${r.page}:${r.id}`)).toEqual(["1:first", "1:email", "1:cv", "2:tool", "3:years", "3:letter"]);
    expect((await log.forTab(7)).pages).toHaveLength(3);
  });

  it("a page seen again (a refresh) is the same page: no doubled boxes; other frames' boxes are kept", async () => {
    const { log } = logWith();
    await log.note(7, { url: WD1, step: "My Information", boxes: PAGE1 });
    await log.note(7, { url: WD1, step: "My Information", frame: 3, boxes: [{ id: "phone", question: "Phone", kind: "text", value: "555-0100", source: "profile" }] });
    const rec = await log.note(7, { url: `${WD1}#top`, step: "My Information", boxes: PAGE1.slice(0, 2) });
    expect(rec.pages).toHaveLength(1);
    expect(rec.pages[0].boxes.map((b) => `${b.frame}:${b.id}`).sort()).toEqual(["0:email", "0:first", "3:phone"]);
  });

  it("steps sharing one address with different queries (Taleo) are different pages, never merged", async () => {
    const { log } = logWith();
    const T = (n) => `https://hartwell.taleo.net/careersection/ex/jobapply.ftl?job=24&s=${n}`;
    await log.note(7, { url: T(1), step: "", boxes: PAGE1 });
    await log.note(7, { url: T(3), step: "", boxes: PAGE3 });
    const rec = await log.note(7, { url: T("review"), step: "", boxes: [] });
    expect(rec.pages.map((p) => p.boxes.length)).toEqual([3, 3, 0]);
  });
});

describe("where each answer came from (086 C)", () => {
  it("a given origin maps to its chip", () => {
    expect(chipFor({ kind: "profile" })).toBe("Your profile");
    expect(chipFor({ kind: "your_answer", site: "jobs.lever.co", answered_at: "2026-12-03T10:00:00Z" })).toBe("Your answer on Lever (Dec 3, 2026)");
    expect(chipFor({ kind: "ai_guess" })).toBe("AI guess");
    expect(chipFor({ kind: "ai_draft" })).toBe("AI draft");
    expect(chipFor({ kind: "ai_draft_edited" })).toBe("AI draft, edited");
    expect(chipFor({ kind: "resume" })).toBe("Résumé");
    expect(chipFor({ kind: "letter" })).toBe("Cover letter");
    expect(chipFor({ kind: "you_typed" })).toBe("Typed by you");
    expect(chipFor({ kind: "left_for_you" })).toBe("Left for you");
    expect(cleanOrigin({ kind: "made_up" })).toBeNull();
  });

  it("a record with no origin is worked out from its source and layer", () => {
    expect(originOf({ source: "profile", kind: "text" })).toEqual({ kind: "profile" });
    expect(originOf({ source: "rule", kind: "select" })).toEqual({ kind: "profile" });
    expect(originOf({ source: "ai", kind: "radio" })).toEqual({ kind: "ai_guess" });
    expect(originOf({ source: "learned", kind: "text" })).toEqual({ kind: "your_answer" });
    expect(originOf({ source: "profile", layer: "meaning", kind: "text" })).toEqual({ kind: "your_answer" });
    expect(originOf({ source: "profile", kind: "file", question: "Resume/CV" })).toEqual({ kind: "resume" });
    expect(originOf({ source: "profile", kind: "file", question: "Cover Letter" })).toEqual({ kind: "letter" });
    const [shift, pt] = PAGE2.map((b) => logBox(b, 0));
    expect(chipFor(shift.origin)).toBe("AI guess");
    expect(shift.sure).toBe(false);
    expect(chipFor(pt.origin)).toBe("Your answer on Lever (Dec 3, 2026)");
  });

  it("typed or changed values are the user's; a required empty box is left for the user; an optional empty one isn't listed", () => {
    expect(logBox({ id: "a", question: "Which tool?", value: "Square POS", source: null }, 0).origin).toEqual({ kind: "you_typed" });
    expect(logBox({ id: "b", question: "Years", value: "6", source: "profile", changed: true }, 0).origin).toEqual({ kind: "you_typed" });
    expect(logBox({ id: "c", question: "Why us?", value: "", required: true, source: null }, 0)).toMatchObject({ origin: { kind: "left_for_you" }, empty: true, shown_value: "" });
    expect(logBox({ id: "d", question: "Anything else?", value: "", source: null }, 0)).toBeNull();
    // An AI draft the user edited stays an AI draft, edited.
    expect(logBox({ id: "e", question: "Tell us about a project", value: "Mine now", source: "learned", origin: { kind: "ai_draft" }, changed: true }, 0).origin.kind).toBe("ai_draft_edited");
  });
});

describe("secrets and sensitive answers are never kept (086 C, R24)", () => {
  it("password boxes and secrets are ••••; self-ID, health and criminal answers are (your saved answer)", async () => {
    const { log, storage } = logWith();
    await log.note(7, {
      url: WD1,
      step: "Account",
      boxes: [
        { id: "pw", question: "Create a password", kind: "text", value: "Zq!secret-4471", source: null, inputType: "password" },
        { id: "ssn", question: "Social Security Number", kind: "text", value: "900-12-4471", source: null },
        { id: "code", question: "Code", kind: "text", value: "771204", source: null, mask: "secret" },
        { id: "gender", question: "Gender", kind: "select", value: "Female-ZQX", source: "profile" },
        { id: "vet", question: "Protected veteran status", kind: "select", value: "Not a veteran-ZQX", source: "profile" },
        { id: "crime", question: "Have you ever been convicted of a felony?", kind: "radio", value: "No-ZQX", source: null },
        { id: "own", question: "Please pick one", kind: "radio", value: "Opt-ZQX", source: "profile", mask: "sensitive" },
      ],
    });
    const rec = await log.forTab(7);
    const shown = Object.fromEntries(rec.pages[0].boxes.map((b) => [b.id, b.shown_value]));
    expect(shown).toEqual({ pw: SECRET_MASK, ssn: SECRET_MASK, code: SECRET_MASK, gender: SENSITIVE_MASK, vet: SENSITIVE_MASK, crime: SENSITIVE_MASK, own: SENSITIVE_MASK });
    const all = JSON.stringify(storage.data);
    for (const v of ["Zq!secret-4471", "900-12-4471", "771204", "ZQX"]) expect(all).not.toContain(v);
  });

  it("the frame masks before sending: reviewBoxes never reads a secret out", () => {
    const fields = [
      { id: "pw", question: "Password", kind: "text", hints: { type: "password" } },
      { id: "dis", question: "Do you have a disability?", kind: "radio", hints: {} },
      { id: "name", question: "First name", kind: "text", hints: { required: true } },
      { id: "years", question: "Years of experience", kind: "text", hints: {} },
      { id: "blank", question: "Middle name", kind: "text", hints: {} },
      { id: "req", question: "Why us?", kind: "textarea", hints: { required: true } },
    ];
    const values = { pw: "Zq!secret-4471", dis: "No-ZQX", name: "Wren", years: "7", blank: "", req: "" };
    const filled = { name: { source: "profile", value: "Wren" }, years: { source: "profile", value: "6" }, dis: { source: "profile", value: "No-ZQX", origin: { kind: "profile" } } };
    const boxes = reviewBoxes(fields, {
      read: (f) => values[f.id],
      filledEntry: (id) => filled[id] || null,
      secret: (f) => f.hints.type === "password",
      sensitive: (f) => /disabilit/i.test(f.question),
    });
    expect(boxes.map((b) => b.id)).toEqual(["pw", "dis", "name", "years", "req"]);
    expect(JSON.stringify(boxes)).not.toContain("Zq!secret-4471");
    expect(JSON.stringify(boxes)).not.toContain("ZQX");
    const by = Object.fromEntries(boxes.map((b) => [b.id, b]));
    expect(by.pw).toMatchObject({ value: SECRET_MASK, mask: "secret", inputType: "password", source: null });
    expect(by.dis).toMatchObject({ value: SENSITIVE_MASK, mask: "sensitive", origin: { kind: "profile" } });
    expect(by.name).toMatchObject({ value: "Wren", changed: false, source: "profile", required: true });
    expect(by.years).toMatchObject({ value: "7", changed: true });
    expect(by.req).toMatchObject({ value: "", required: true });
  });
});

describe("one record per application (086 C)", () => {
  it("a new saved job on the tab starts afresh; the old record goes", async () => {
    const { log, storage } = logWith();
    await log.note(7, { savedJobId: "job-1", url: WD1, step: "My Information", boxes: PAGE1 });
    const rec = await log.note(7, { savedJobId: "job-2", url: "https://boards.greenhouse.io/kelso/jobs/88", step: "", boxes: PAGE2 });
    expect(rec.key).toBe("job:job-2");
    expect(rec.pages).toHaveLength(1);
    expect(storage.data[reviewKey("job:job-1")]).toBeUndefined();
    expect(storage.data[reviewTabKey(7)].key).toBe("job:job-2");
  });

  it("a Workday host hop (myworkdayjobs → myworkday) with the same job keeps the record", async () => {
    const { log } = logWith();
    await log.note(7, { savedJobId: "job-1", url: WD1, step: "My Information", boxes: PAGE1 });
    const rec = await log.note(7, { savedJobId: "job-1", url: WD2, step: "Application Questions", boxes: PAGE2 });
    expect(rec.pages.map((p) => p.step)).toEqual(["My Information", "Application Questions"]);
    expect(keyFor({ savedJobId: "job-1", url: WD2 })).toBe("job:job-1");
  });

  it("with no job: a new host starts afresh, the same host keeps going; 2 hours idle starts afresh", async () => {
    const { log, tick } = logWith();
    await log.note(7, { url: "https://jobs.lever.co/kelso/abc/apply", step: "", boxes: PAGE1 });
    expect((await log.note(7, { url: "https://jobs.lever.co/kelso/abc/apply", step: "Questions", boxes: PAGE2 })).pages).toHaveLength(2);
    expect((await log.note(7, { url: "https://apply.workable.com/fernbrook/j/1", step: "", boxes: PAGE3 })).pages).toHaveLength(1);
    tick(IDLE_MS + 1);
    expect(await log.forTab(7)).toBeNull();
    expect((await log.note(7, { url: "https://apply.workable.com/fernbrook/j/1", step: "Two", boxes: PAGE1 })).pages).toHaveLength(1);
  });

  // ── 091 FR-701: a review belongs to one application ───────────────────
  const GH_A = "https://job-boards.greenhouse.io/northwind/jobs/5386949008";
  const GH_B = "https://job-boards.greenhouse.io/harborline/jobs/8986901002";

  it("two companies on one shared host with no job are two applications (Chime listed Anthropic's questions)", async () => {
    const { log } = logWith();
    await log.note(7, { url: GH_A, step: "", title: "Job Application for IT Support Engineer at Northwind", boxes: PAGE2 });
    const rec = await log.note(7, { url: GH_B, step: "", boxes: PAGE1 });
    expect(rec.pages).toHaveLength(1);
    expect(JSON.stringify(rec)).not.toContain("Northwind");
    expect(keyFor({ url: GH_A })).not.toBe(keyFor({ url: GH_B }));
  });

  it("the same saved job picked on another posting starts the review afresh", async () => {
    const { log } = logWith();
    await log.note(7, { savedJobId: "job-1", url: GH_A, step: "", boxes: PAGE2 });
    const rec = await log.note(7, { savedJobId: "job-1", url: GH_B, step: "", boxes: PAGE1 });
    expect(rec.pages).toHaveLength(1);
    expect(rec.pages[0].boxes.map((b) => b.id)).toEqual(["first", "email", "cv"]);
  });

  it("the tab moved to another application before anything was filled there: no record is shown", async () => {
    const { log } = logWith();
    await log.note(7, { url: GH_A, step: "", boxes: PAGE2 });
    expect(await log.forTab(7, GH_A)).not.toBeNull();
    expect(await log.forTab(7, GH_B)).toBeNull();
    await log.note(8, { savedJobId: "job-1", url: GH_A, step: "", boxes: PAGE2 });
    expect(await log.forTab(8, GH_B)).toBeNull();
    // A step of the same application (no posting id of its own) still shows it.
    expect(await log.forTab(8, WD2)).not.toBeNull();
  });

  it("two jobs on one host no rule knows (091 Prove 3, a live payroll system's shared host): two applications", () => {
    const A = "https://recruiting.payhost.example/Recruiting/Jobs/Apply/4692142";
    const B = "https://recruiting.payhost.example/Recruiting/jobs/Apply/4693125";
    const recA = { key: keyFor({ url: A }), site: "recruiting.payhost.example", posting: postingOf(A), pages: [] };
    expect(postingOf(A)).not.toBe("");
    expect(keyFor({ url: A })).not.toBe(keyFor({ url: B }));
    expect(anotherApplication(recA, B)).toBe(true);
    // The same job's own pages (its posting, its form, a later step) stay one application.
    expect(anotherApplication(recA, "https://recruiting.payhost.example/Recruiting/Jobs/Details/4692142")).toBe(false);
    expect(anotherApplication(recA, "https://recruiting.payhost.example/Recruiting/Jobs/Apply/4692142/step/2")).toBe(false);
    expect(anotherApplication(recA, "https://recruiting.payhost.example/Recruiting/Jobs/Thanks")).toBe(false);
    // An id in the address's query names the job too; a page number never does.
    expect(anotherApplication({ key: "host:careers.example", site: "careers.example", posting: postingOf("https://careers.example/apply?jobId=880123") }, "https://careers.example/apply?jobId=880456")).toBe(true);
    expect(anotherApplication({ key: "host:careers.example", site: "careers.example", posting: postingOf("https://careers.example/apply/880123?page=1") }, "https://careers.example/apply/880123?page=2")).toBe(false);
    expect(postingOf("https://careers.example/apply/step/2")).toBe("");
  });
  it("anotherApplication: another posting, or another site with no job", () => {
    expect(anotherApplication({ key: "job:1", site: "job-boards.greenhouse.io/northwind", posting: "greenhouse:5386949008" }, GH_B)).toBe(true);
    expect(anotherApplication({ key: "job:1", site: "fernbrook.wd5.myworkdayjobs.com", posting: "" }, WD2)).toBe(false);
    expect(anotherApplication({ key: "host:jobs.lever.co/kelso", site: "jobs.lever.co/kelso", posting: "" }, "https://jobs.lever.co/marlow/x/apply")).toBe(true);
    expect(anotherApplication({ key: "host:jobs.lever.co/kelso", site: "jobs.lever.co/kelso", posting: "" }, "https://jobs.lever.co/kelso/x/apply/thanks")).toBe(false);
    expect(anotherApplication({ key: "job:1", pages: [] }, GH_A)).toBe(false); // a record kept before 0.99.0
  });

  it("signing out clears every record", async () => {
    const { log, storage } = logWith();
    await log.note(7, { url: WD1, step: "A", boxes: PAGE1 });
    await log.clearAll();
    expect(Object.keys(storage.data)).toEqual([]);
  });
});

describe("rows the user acts on (086 C)", () => {
  it("Right / Not the same question are kept only on a row reusing the user's own earlier answer", async () => {
    const { log } = logWith();
    await log.note(7, { url: WD1, step: "Questions", boxes: PAGE2 });
    expect(await log.verdict(7, { page: 1, id: "pt", frame: 0 }, "right")).toMatchObject({ verdict: "right" });
    expect(await log.verdict(7, { page: 1, id: "shift", frame: 0 }, "right")).toBeNull();
    // Seen again, the verdict stays.
    const rec = await log.note(7, { url: WD1, step: "Questions", boxes: PAGE2 });
    expect(rec.pages[0].boxes.find((b) => b.id === "pt").verdict).toBe("right");
  });

  it("an AI row keeps its own step's 'What the AI saw'", async () => {
    const { log } = logWith();
    const seen = { frameId: 0, questions: [{ text: "Which shift would you prefer?", options: ["Days", "Nights"] }], prompt: "QUESTIONS\nq1: Which shift would you prefer?", posting: { source: "page", title: "Line Cook" } };
    await log.note(7, { url: WD1, step: "Questions", boxes: PAGE2, aiSeen: seen });
    const rec = await log.note(7, { url: WD1, step: "Voluntary", boxes: PAGE3 });
    const ai = reviewRows(rec).find((r) => r.id === "shift");
    expect(ai.ai_seen_ref).toBe(0);
    expect(seenForPage(rec.pages[ai.ai_seen_ref]).questions[0].text).toBe("Which shift would you prefer?");
    expect(reviewRows(rec).find((r) => r.id === "first")).toBeUndefined();
    expect(reviewRows(rec).find((r) => r.id === "tool").ai_seen_ref).toBeUndefined();
  });

  it("only the page on show offers Fix; an earlier page's rows don't", async () => {
    const { log } = logWith();
    await log.note(7, { url: WD1, step: "One", boxes: PAGE1 });
    const rec = await log.note(7, { url: WD1, step: "Two", boxes: PAGE2 });
    const rows = reviewRows(rec);
    expect(rows.filter((r) => r.page === 1).every((r) => !r.onShow)).toBe(true);
    expect(rows.filter((r) => r.page === 2).every((r) => r.onShow)).toBe(true);
  });
});

describe("a page Job Catcher can only partly see (086 C, iCIMS)", () => {
  it("a big frame it can't read marks the page partly seen until that frame says something", async () => {
    const { log } = logWith();
    let rec = await log.note(7, { url: "https://careers-kelso.icims.com/jobs/1/apply", step: "", boxes: PAGE1.slice(0, 1), hiddenFrames: 1 });
    expect(rec.pages[0].partly_seen).toBe(true);
    expect(reviewCounts(rec).partly).toBe(true);
    rec = await log.note(7, { url: "https://careers-kelso.icims.com/jobs/1/apply", step: "", frame: 5, boxes: PAGE2 });
    expect(rec.pages[0].partly_seen).toBeUndefined();
  });

  it("hiddenFrameCount counts only big frames it can't look into", () => {
    const frame = (w, h, readable) => ({
      getBoundingClientRect: () => ({ width: w, height: h }),
      get contentDocument() {
        if (readable) return {};
        throw new Error("cross-origin");
      },
    });
    const doc = { querySelectorAll: () => [frame(800, 600, false), frame(800, 600, true), frame(1, 1, false)] };
    expect(hiddenFrameCount(doc)).toBe(1);
  });
});

describe("frames of one page saying their boxes at once (086 C review)", () => {
  it("two frames noting at the same moment both stay in the review (no lost update)", async () => {
    const { log } = logWith();
    const url = "https://fernbrook.wd5.myworkdayjobs.com/apply";
    await Promise.all([
      log.note(7, { savedJobId: "job-1", url, step: "My Information", frame: 0, boxes: [PAGE1[0]] }),
      log.note(7, { savedJobId: "job-1", url, step: "My Information", frame: 3, boxes: [PAGE1[1]] }),
    ]);
    const rec = await log.forTab(7);
    expect(rec.pages).toHaveLength(1);
    expect(rec.pages[0].boxes.map((b) => `${b.frame}:${b.id}`).sort()).toEqual(["0:first", "3:email"]);
  });

  it("a verdict given while a frame is noting is kept", async () => {
    const { log } = logWith();
    await log.note(7, { savedJobId: "job-1", url: WD2, step: "Questions", boxes: PAGE2 });
    await Promise.all([
      log.verdict(7, { page: 1, id: "pt", frame: 0 }, "not_same"),
      log.note(7, { savedJobId: "job-1", url: WD2, step: "Questions", frame: 2, boxes: [PAGE1[0]] }),
    ]);
    const rec = await log.forTab(7);
    expect(rec.pages[0].boxes.find((b) => b.id === "pt").verdict).toBe("not_same");
  });
});

describe("a date of birth is a secret in the review (086 C)", () => {
  it("'Birthday' and an autocomplete=bday box are never read out, whatever the page's other checks say", async () => {
    const fields = [
      { id: "bd", question: "Birthday", kind: "text", hints: {} },
      { id: "bd2", question: "When were you born?", kind: "text", hints: { autocomplete: "bday" } },
      { id: "bd3", question: "Month", kind: "select", hints: { autocomplete: "bday-month" } },
    ];
    const boxes = reviewBoxes(fields, { read: () => "03/14/1991-ZQX", filledEntry: () => null, secret: () => false, sensitive: () => false });
    expect(boxes).toHaveLength(3);
    expect(JSON.stringify(boxes)).not.toContain("ZQX");
    for (const b of boxes) expect(b.value).toBe(SECRET_MASK);
    const { log, storage } = logWith();
    await log.note(7, { url: WD1, step: "About you", boxes: [{ id: "bd", question: "Birthday", kind: "text", value: "03/14/1991-ZQX", source: null }] });
    expect(JSON.stringify(storage.data)).not.toContain("ZQX");
  });
});
