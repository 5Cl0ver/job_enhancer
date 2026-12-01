// Apply for me (spec 045), Job Catcher's side: the step sheet each step
// sends the app (pure), what the side panel says, and the background binding
// the run to ITS application's tab — each step reported, fixes put in, the
// first fill once the files are OK'd, never another job's application.
import { describe, it, expect, vi } from "vitest";
import { Window } from "happy-dom";
import { boxForFix, finalSubmitShown, norm, stepBoxes } from "../src/autofill/stepSheet.js";
import { appRunView, bestFileState, fixTarget, stepReportBody, stepReportParts, stepSig } from "../src/background/stepReport.js";
import { createApplyRun, hopAllowed } from "../src/background/applyRun.js";

function page(html, url = "https://careers.tidewell.example/apply?job=4711") {
  const win = new Window({ url });
  win.document.write(html);
  return win.document;
}

describe("the step sheet (page side)", () => {
  const fields = [
    { id: "f1", question: "First name", kind: "text" },
    { id: "f2", question: "How did you hear about us?", kind: "select", hints: { required: true }, options: [{ label: "Select One" }, { label: "A friend" }, { label: "Job board" }] },
    { id: "f3", question: "Years of experience", kind: "text" },
    { id: "f4", question: "Preferred name", kind: "text" },
    { id: "f5", question: "Password", kind: "text", hints: { type: "password" } },
    { id: "f6", question: "Card number", kind: "text" },
    { id: "f7", question: "Résumé", kind: "file", el: { files: [{ name: "Wren_Tidewell.pdf" }] } },
    { id: "f8", question: "Current employer", kind: "text" },
    { id: "f9", question: "Salary", kind: "text" },
    { id: "f10", question: "City", kind: "text" },
  ];
  const values = { f1: "Wren", f2: "", f3: "6", f4: "Wren", f5: "hunter2", f6: "4111", f8: "Harbor Tools", f9: "85000", f10: "Harborview" };
  const read = (f) => values[f.id] ?? "";
  const report = {
    entries: [
      { id: "f1", source: "profile" },
      { id: "f3", source: "learned" },
      { id: "f7", source: "profile" },
      { id: "f8", source: "history" },
      { id: "f9", source: "ai" },
      { id: "f10", source: "taught", fixed: true },
    ],
    check: [],
  };

  it("says where each value came from, in the app's words", () => {
    const rows = stepBoxes(fields, read, report, { mine: (f) => f.id === "f4" });
    const by = Object.fromEntries(rows.map((r) => [r.q, r]));
    expect(by["First name"]).toEqual({ q: "First name", a: "Wren", by: "job_catcher", from: "profile" });
    expect(by["Years of experience"]).toMatchObject({ by: "job_catcher", from: "saved" });
    // The user's own typing; a Needs-you answer or Fix made in the panel.
    expect(by["Preferred name"]).toEqual({ q: "Preferred name", a: "Wren", from: "you" });
    expect(by.City).toMatchObject({ by: "job_catcher", from: "you" });
    // The job history's and the AI's are flagged "check this".
    expect(by["Current employer"]).toMatchObject({ from: "resume", check: true });
    expect(by.Salary).toMatchObject({ check: true });
    expect(by.Salary.from).toBeUndefined();
  });

  it("keeps required boxes and the site's real choices, never passwords or card numbers", () => {
    const rows = stepBoxes(fields, read, report);
    const hear = rows.find((r) => r.q === "How did you hear about us?");
    expect(hear).toEqual({ q: "How did you hear about us?", a: "", required: true, options: ["A friend", "Job board"] });
    expect(rows.map((r) => r.q)).not.toEqual(expect.arrayContaining(["Password", "Card number"]));
    expect(JSON.stringify(rows)).not.toMatch(/hunter2|4111/);
  });

  it("a file box says only the file's name", () => {
    const rows = stepBoxes(fields, read, report);
    expect(rows.find((r) => r.q === "Résumé")).toMatchObject({ a: "Wren_Tidewell.pdf", from: "profile" });
  });

  it("a box the page filled differently from the profile is 'check this'; the user's own never is", () => {
    const rows = stepBoxes(
      [{ id: "e", question: "Email", kind: "text" }, { id: "m", question: "Phone", kind: "text" }],
      () => "x",
      { entries: [], check: [{ id: "e" }, { id: "m" }] },
      { mine: (f) => f.id === "m" },
    );
    expect(rows[0].check).toBe(true);
    expect(rows[1]).toEqual({ q: "Phone", a: "x", from: "you" });
  });

  it("sees the site's last Submit, never a step button or a hidden one", () => {
    expect(finalSubmitShown(page(`<button>Save and Continue</button><button>Submit application</button>`))).toBe(true);
    expect(finalSubmitShown(page(`<button>Next</button><button>Apply now</button>`))).toBe(false);
    expect(finalSubmitShown(page(`<button>Next</button><div hidden><button>Submit</button></div>`))).toBe(false);
  });

  it("finds a fix's box by its question, the k-th when asked twice", () => {
    const boxes = [
      { id: "a", question: "Start date *" },
      { id: "b", question: "End date" },
      { id: "c", question: "start date" },
    ];
    expect(boxForFix(boxes, { q: "Start date", k: 1 })?.id).toBe("a");
    expect(boxForFix(boxes, { q: "Start date", k: 2 })?.id).toBe("c");
    expect(boxForFix(boxes, { q: "Start date", k: 3 })).toBeNull();
    expect(boxForFix(boxes, { q: "Phone" })).toBeNull();
  });

  it("lists every box, the same question twice included, so k means the same on both sides", () => {
    const boxes = [
      { id: "p", question: "Start date", hints: { type: "password" } },
      { id: "a", question: "Start date" },
      { id: "c", question: "Start date" },
    ];
    const rows = stepBoxes(boxes, () => "");
    expect(rows).toEqual([{ q: "Start date", a: "" }, { q: "Start date", a: "" }]);
    // A private box is never counted: the 2nd row is the 2nd box found.
    expect(boxForFix(boxes, { q: "Start date", k: 2 })?.id).toBe("c");
  });

  it("folds a question the way the app does", () => {
    expect(norm("Email *")).toBe("email");
    expect(norm("Phone (required)")).toBe("phone");
    expect(norm("  How did you hear about us? ")).toBe("how did you hear about us");
  });
});

describe("the step report (background side)", () => {
  it("joins every frame, top first, with the step's name, the last Submit and the files", () => {
    const body = stepReportBody({
      url: "https://careers.tidewell.example/apply?job=4711&step=2",
      title: "Apply - Tidewell Labs",
      frames: [
        { boxes: [{ q: "First name", a: "Wren", by: "job_catcher", from: "profile" }], final: false, step: "" },
        { boxes: [{ q: "Cover letter", a: "Cover letter.pdf", by: "job_catcher", from: "profile" }], final: true, step: "Documents" },
      ],
      files: [{ resume: "no_box" }, { resume: "attached", cover_letter: "attached" }],
    });
    expect(body).toEqual({
      url: "https://careers.tidewell.example/apply?job=4711&step=2",
      title: "Apply - Tidewell Labs",
      step: "Documents",
      boxes: [
        { q: "First name", a: "Wren", by: "job_catcher", from: "profile" },
        { q: "Cover letter", a: "Cover letter.pdf", by: "job_catcher", from: "profile" },
      ],
      final: true,
      resume: "attached",
      cover_letter: "attached",
    });
  });

  it("cleans like the live view: no card numbers, known sources only, capped", () => {
    const many = Array.from({ length: 200 }, (_, i) => ({ q: `Q${i}`, a: "x" }));
    const body = stepReportBody({
      url: "https://x.example/a",
      frames: [{ boxes: [{ q: "Credit card", a: "4111" }, { q: "CVC", a: "123" }, { q: "Name", a: "Wren", from: "ai", options: ["A", "B"], free: true }, ...many] }],
    });
    expect(body.boxes[0]).toEqual({ q: "Name", a: "Wren", options: ["A", "B"], free: true });
    expect(JSON.stringify(body)).not.toMatch(/4111|"123"/);
    expect(body.boxes).toHaveLength(150);
    expect(body.final).toBe(false);
    expect(body.resume).toBeUndefined();
  });

  it("knows which frame each box came from, so a fix goes to that box only", () => {
    const { body, places } = stepReportParts({
      url: "https://x.example/a",
      frames: [
        { frameId: 0, boxes: [{ q: "Start date", a: "" }, { q: "Card number", a: "" }, { q: "Start date", a: "" }] },
        { frameId: 4, boxes: [{ q: "Start date *", a: "" }] },
      ],
    });
    expect(body.boxes.map((b) => b.q)).toEqual(["Start date", "Start date", "Start date *"]);
    expect(fixTarget(places, { q: "Start date", k: 1 })).toEqual({ frameId: 0, k: 1 });
    expect(fixTarget(places, { q: "Start date", k: 2 })).toEqual({ frameId: 0, k: 2 });
    // The app's 3rd "Start date" is the frame's own first one.
    expect(fixTarget(places, { q: "start date", k: 3 })).toEqual({ frameId: 4, k: 1 });
    expect(fixTarget(places, { q: "Start date", k: 4 })).toBeNull();
    expect(stepSig(body.boxes)).toBe("start date\u0001start date\u0001start date");
  });

  it("the best file state wins", () => {
    expect(bestFileState(["failed", "unverified"])).toBe("unverified");
    expect(bestFileState([undefined, "nonsense"])).toBeNull();
  });
});

describe("the side panel's line", () => {
  it("says where the run is, plainly", () => {
    expect(appRunView({ status: "prepare" })).toMatchObject({ text: expect.stringMatching(/OK the files/), open: true });
    expect(appRunView({ status: "filling", drive: {} }, { steps: 0 })).toMatchObject({ tone: "work", text: "Filling step 1…" });
    expect(appRunView({ status: "filling", drive: { go_on: { n: 1 } } }, { steps: 1 })).toMatchObject({ tone: "you", text: expect.stringMatching(/^Step 1 is filled\. Press Next/) });
    expect(appRunView({ status: "needs_you" }, { steps: 2 })).toMatchObject({ tone: "you", text: expect.stringMatching(/^Step 2 needs you/) });
    expect(appRunView({ status: "review" }, { steps: 2 })).toMatchObject({ text: "Waiting for your OK in Job Enhancer", open: true });
    expect(appRunView({ status: "final_check" }, { steps: 3 }).text).toMatch(/waiting for your OK in Job Enhancer/);
    expect(appRunView({ status: "submitting", drive: { final_ok: true } }, { steps: 3 }).text).toMatch(/Press the site's Submit yourself/);
    expect(appRunView({ status: "sent" })).toMatchObject({ tone: "done", stop: false });
    expect(appRunView({ status: "filling" }, { onTab: false }).text).toMatch(/another tab/);
  });
});

describe("the one hop to another site (pure)", () => {
  const PAGE = "https://careers.tidewell.example/jobs/4711";
  const WD = "https://tidewell.wd5.myworkdayjobs.com/en-US/careers/job/R2041";
  it("goes only where the job's application is, when its link is known", () => {
    expect(hopAllowed(PAGE, `${WD}/apply`, [WD])).toBe(true);
    expect(hopAllowed(PAGE, "https://tidewell.wd5.myworkdayjobs.com/en-US/careers/job/R9999/apply", [WD])).toBe(false);
    expect(hopAllowed(PAGE, "https://globex.wd1.myworkdayjobs.com/en-US/jobs/job/R2041/apply", [WD])).toBe(false);
    expect(hopAllowed("https://boards.greenhouse.io/acme/jobs/111", "https://boards.greenhouse.io/otherco/jobs/123", ["https://boards.greenhouse.io/acme/jobs/111"])).toBe(false);
  });
  it("with no link known (or only a board's): a different applicant system's host, never from one", () => {
    expect(hopAllowed(PAGE, `${WD}/apply`, [])).toBe(true);
    expect(hopAllowed(PAGE, `${WD}/apply`, ["https://www.linkedin.com/jobs/view/111"])).toBe(true);
    expect(hopAllowed(PAGE, "https://www.linkedin.com/jobs/view/4455/apply", ["https://www.linkedin.com/jobs/view/111"])).toBe(false);
    expect(hopAllowed(PAGE, "https://shop.example/checkout", [])).toBe(false);
    expect(hopAllowed("https://boards.greenhouse.io/acme/jobs/111", "https://boards.greenhouse.io/otherco/jobs/123", [])).toBe(false);
    expect(hopAllowed(`${WD}/apply`, "https://globex.wd1.myworkdayjobs.com/en-US/jobs/job/R7/apply", [])).toBe(false);
  });
});

describe("the background, for an app run", () => {
  const STEP1 = "https://careers.tidewell.example/apply?job=4711&step=1";
  const STEP2 = "https://careers.tidewell.example/apply?job=4711&step=2";
  const OTHER = "https://careers.tidewell.example/apply?job=5822&step=1";
  const SHEET = { boxes: [{ q: "First name", a: "Wren", by: "job_catcher", from: "profile" }], final: false, step: "My Information" };

  function setup({ run = {}, jobs = {}, links = [], sheet = SHEET, fixOk = true } = {}) {
    const session = {};
    const list = [{ id: 7, windowId: 1, active: true, url: STEP1, title: "Apply - Tidewell Labs" }];
    const c = {
      storage: {
        session: {
          get: vi.fn(async (k) => (typeof k === "string" ? { [k]: session[k] } : {})),
          set: vi.fn(async (o) => Object.assign(session, o)),
        },
        local: { get: vi.fn(async () => ({ je_token: "t" })) },
      },
      tabs: {
        get: vi.fn(async (id) => {
          const t = list.find((x) => x.id === id);
          if (!t) throw new Error("No tab");
          return { ...t };
        }),
        query: vi.fn(async () => list.map((t) => ({ ...t }))),
      },
      windows: { getAll: vi.fn(async () => []) },
      scripting: {
        executeScript: vi.fn(async ({ args }) => (args ? [{ frameId: 0, result: { ok: fixOk } }] : [{ frameId: 0, result: sheet }])),
      },
    };
    const state = { run_id: "r9", driver: "app", status: "filling", saved_job_id: "job-a", guard: true, hosts: ["careers.tidewell.example"], requests: [], drive: { fill: true, go_on: null, fixes: [], final_ok: false }, ...run };
    const calls = [];
    const api = vi.fn(async (path, init = {}) => {
      calls.push([init.method || "GET", path, init.body ? JSON.parse(init.body) : undefined]);
      if (path === "/v1/apply/active") return { ok: true, json: async () => ({ ...state }) };
      if (path.endsWith("/step-report")) {
        // Keep going: the app says go on to the next step.
        state.drive = { ...state.drive, go_on: { n: 1 }, step: "my information" };
        return { ok: true, json: async () => ({ status: state.status, drive: state.drive }) };
      }
      return { ok: true, json: async () => ({}) };
    });
    const jobOf = vi.fn(async (tab) => jobs[tab.url] ?? null);
    const press = vi.fn(async () => ({ ok: true }));
    const keepOn = vi.fn(async () => {});
    const keepOff = vi.fn(async () => {});
    const runner = createApplyRun({ api, press, fillSession: vi.fn(async () => ({ frames: { 0: { resume: "attached" } } })), jobOf, jobLinks: async () => links, keepOn, keepOff, chrome: c });
    return { runner, c, list, state, calls, press, keepOn, keepOff, jobOf };
  }
  // The tab moves to a page (the background reads it too).
  const go = (list, url) => {
    list[0].url = url;
    return { ...list[0] };
  };
  const reports = (calls) => calls.filter(([m, p]) => m === "POST" && p.endsWith("/step-report"));

  it("takes the tab showing the run's job, then each step of that application, never another job's", async () => {
    const { runner, list } = setup({ jobs: { [STEP1]: "job-a", [OTHER]: "job-b" } });
    const tab = list[0];
    expect(await runner.keepFor({ ...tab })).toBe(true);
    // The next step of the same application, at its own address.
    expect(await runner.keepFor({ ...tab, url: STEP2 })).toBe(true);
    // Another job's application in the same tab: never filled by itself.
    expect(await runner.keepFor({ ...tab, url: OTHER })).toBe(false);
    // Not a saved job, but another job's id on the same site: not either.
    expect(await runner.keepFor({ ...tab, url: "https://careers.tidewell.example/apply?job=9999&step=1" })).toBe(false);
    // Another tab that isn't the job's page never takes the run.
    expect(await runner.keepFor({ id: 9, url: STEP2 })).toBe(false);
  });

  it("moves to another site only straight from the job's own page, once", async () => {
    const { runner, list } = setup({ jobs: { [STEP1]: "job-a" } });
    expect(await runner.keepFor({ ...list[0] })).toBe(true);
    // The company's Apply leads to its applicant system: followed.
    const workday = "https://tidewell.wd5.myworkdayjobs.com/en-US/careers/job/R2041/apply";
    expect(await runner.keepFor(go(list, workday))).toBe(true);
    // Its Submit is locked there too, before the app has heard of the site.
    expect(await runner.tick(go(list, workday))).toMatchObject({ active: true, guard: true });
    // From there, another site — another applicant system's job, a board's
    // Easy Apply, any site — is never the run's.
    expect(await runner.keepFor(go(list, "https://boards.greenhouse.io/otherco/jobs/123"))).toBe(false);
    expect(await runner.keepFor(go(list, "https://www.linkedin.com/jobs/view/4455/apply"))).toBe(false);
    expect(await runner.keepFor(go(list, "https://shop.example/checkout"))).toBe(false);
    // Its own next step still is.
    expect(await runner.keepFor(go(list, `${workday}/step2`))).toBe(true);
  });

  it("straight from the job's page: never another company on a shared host, never another job's Easy Apply", async () => {
    const acme = "https://boards.greenhouse.io/acme/jobs/111";
    const a = setup({ jobs: { [acme]: "job-a" }, links: [acme] });
    expect(await a.runner.keepFor(go(a.list, acme))).toBe(true);
    expect(await a.runner.keepFor(go(a.list, "https://boards.greenhouse.io/otherco/jobs/123"))).toBe(false);
    // No link known: the same, by the applicant-system rule.
    const b = setup({ jobs: { [acme]: "job-a" } });
    expect(await b.runner.keepFor(go(b.list, acme))).toBe(true);
    expect(await b.runner.keepFor(go(b.list, "https://boards.greenhouse.io/otherco/jobs/123"))).toBe(false);
    // Another job's LinkedIn Easy Apply, from the job's own page.
    const c = setup({ jobs: { [STEP1]: "job-a" }, links: ["https://www.linkedin.com/jobs/view/111"] });
    expect(await c.runner.keepFor(go(c.list, STEP1))).toBe(true);
    expect(await c.runner.keepFor(go(c.list, "https://www.linkedin.com/jobs/view/4455/apply"))).toBe(false);
  });

  it("straight from the job's page onto its own apply link's site", async () => {
    const own = "https://jobs.tidewell.example/careers/apply/R2041";
    const { runner, list } = setup({ jobs: { [STEP1]: "job-a" }, links: ["https://www.linkedin.com/jobs/view/111", own] });
    expect(await runner.keepFor(go(list, STEP1))).toBe(true);
    expect(await runner.keepFor(go(list, `${own}?page=2`))).toBe(true);
  });

  it("on one shared applicant host, another company's job is another site", async () => {
    const acme = "https://boards.greenhouse.io/acme/jobs/111";
    const { runner, list } = setup({ jobs: { [acme]: "job-a" } });
    expect(await runner.keepFor(go(list, acme))).toBe(true);
    expect(await runner.keepFor(go(list, `${acme}?step=2`))).toBe(true); // a step of it (not the job's page)
    expect(await runner.keepFor(go(list, "https://boards.greenhouse.io/otherco/jobs/123"))).toBe(false);
  });

  it("another tab showing the job never takes the run from a tab still on the application", async () => {
    const { runner, list, c } = setup({ jobs: { [STEP1]: "job-a" } });
    list.push({ id: 9, windowId: 1, active: false, url: STEP1, title: "Apply" });
    expect(await runner.keepFor({ ...list[0] })).toBe(true);
    expect(await runner.keepFor({ ...list[1] })).toBe(false);
    // The panel's read of tab 9 never moves it either.
    expect((await runner.panelState(9)).onTab).toBe(false);
    expect(c.storage.session.set.mock.calls.flat().some((o) => o["je_app_tab:r9"]?.tabId === 9)).toBe(false);
    // Tab 7 leaves the application (another job): tab 9 may take it.
    list[0].url = "https://careers.tidewell.example/apply?job=5822&step=1";
    expect(await runner.keepFor({ ...list[1] })).toBe(true);
  });

  it("the panel's read never takes a tab", async () => {
    const { runner, c } = setup({ jobs: { [STEP1]: "job-a" } });
    expect((await runner.panelState(7)).onTab).toBe(false);
    expect(c.storage.session.set).not.toHaveBeenCalled();
  });

  it("Stop, or the run ending, turns keep filling off in its tab", async () => {
    const a = setup({ jobs: { [STEP1]: "job-a" } });
    await a.runner.keepFor({ ...a.list[0] });
    expect(await a.runner.stop("r9")).toEqual({ ok: true });
    expect(a.keepOff).toHaveBeenCalledWith(7);
    const b = setup({ jobs: { [STEP1]: "job-a" } });
    await b.runner.keepFor({ ...b.list[0] });
    b.state.status = "sent";
    await b.runner.active(true);
    await vi.waitFor(() => expect(b.keepOff).toHaveBeenCalledWith(7));
    expect(b.keepOff).toHaveBeenCalledTimes(1);
  });

  it("never before the files are OK'd, and not for a Claude run", async () => {
    const a = setup({ run: { status: "prepare" }, jobs: { [STEP1]: "job-a" } });
    expect(await a.runner.keepFor({ ...a.list[0] })).toBe(false);
    const b = setup({ run: { driver: "claude" }, jobs: { [STEP1]: "job-a" } });
    expect(await b.runner.keepFor({ ...b.list[0] })).toBe(false);
  });

  it("sends the step once its fill settles, with the sheet, and the same step only once", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      const { runner, list, calls } = setup({ jobs: { [STEP1]: "job-a" } });
      await runner.keepFor({ ...list[0] });
      runner.stepFilled({ ...list[0] });
      runner.stepFilled({ ...list[0] }); // another frame's report: one step report
      await vi.advanceTimersByTimeAsync(1500);
      expect(reports(calls)).toHaveLength(1);
      expect(reports(calls)[0][1]).toBe("/v1/apply/runs/r9/step-report");
      expect(reports(calls)[0][2]).toEqual({
        url: STEP1,
        title: "Apply - Tidewell Labs",
        step: "My Information",
        boxes: [{ q: "First name", a: "Wren", by: "job_catcher", from: "profile" }],
        final: false,
        resume: "attached",
      });
      runner.stepFilled({ ...list[0] });
      await vi.advanceTimersByTimeAsync(1500);
      expect(reports(calls)).toHaveLength(1);
      // The panel: step 1 is filled, the user presses Next.
      const view = await runner.panelState(7);
      expect(view).toMatchObject({ runId: "r9", onTab: true, text: expect.stringMatching(/^Step 1 is filled/) });
    } finally {
      vi.useRealTimers();
    }
  });

  it("a box answered later sends the step again only while the app waits on it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      const { runner, list, calls, state } = setup({ jobs: { [STEP1]: "job-a" }, run: { status: "filling" } });
      await runner.keepFor({ ...list[0] });
      runner.stepFilled({ ...list[0] }, { waiting: true });
      await vi.advanceTimersByTimeAsync(1500);
      expect(reports(calls)).toHaveLength(0);
      state.status = "needs_you";
      await runner.active(true);
      runner.stepFilled({ ...list[0] }, { waiting: true });
      await vi.advanceTimersByTimeAsync(1500);
      expect(reports(calls)).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("another job's tab never reports", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      const { runner, list, calls } = setup({ jobs: { [STEP1]: "job-b" } });
      runner.stepFilled({ ...list[0] });
      await vi.advanceTimersByTimeAsync(1500);
      expect(reports(calls)).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the background loop, for an app run", () => {
  const STEP1 = "https://careers.tidewell.example/apply?job=4711&step=1";

  function setup(drives) {
    const session = {};
    const list = [{ id: 7, windowId: 1, active: true, url: STEP1, title: "Apply" }];
    let turn = 0;
    const c = {
      storage: {
        session: {
          get: vi.fn(async (k) => (typeof k === "string" ? { [k]: session[k] } : {})),
          set: vi.fn(async (o) => Object.assign(session, o)),
        },
        local: { get: vi.fn(async () => ({ je_token: "t" })) },
      },
      tabs: { get: vi.fn(async (id) => ({ ...list.find((x) => x.id === id) })), query: vi.fn(async () => list) },
      windows: { getAll: vi.fn(async () => []) },
      scripting: {
        executeScript: vi.fn(async ({ args }) => (args ? [{ frameId: 0, result: { ok: true } }] : [{ frameId: 0, result: { boxes: [{ q: "First name", a: "Wren" }], final: false, step: "" } }])),
      },
    };
    const calls = [];
    const api = vi.fn(async (path, init = {}) => {
      calls.push([init.method || "GET", path, init.body ? JSON.parse(init.body) : undefined]);
      if (path === "/v1/apply/active") {
        const d = drives[Math.min(turn++, drives.length - 1)];
        return { ok: true, json: async () => (d ? { run_id: "r9", driver: "app", status: "filling", saved_job_id: "job-a", hosts: ["careers.tidewell.example"], requests: [], drive: d } : { run_id: null }) };
      }
      if (path.endsWith("/step-report")) return { ok: true, json: async () => ({ status: "filling", drive: {} }) };
      return { ok: true, json: async () => ({}) };
    });
    const press = vi.fn(async () => ({ ok: true }));
    const keepOn = vi.fn(async () => {});
    const runner = createApplyRun({ api, press, fillSession: vi.fn(async () => ({ frames: {} })), jobOf: async (t) => (t.url === STEP1 ? "job-a" : null), keepOn, chrome: c });
    return { runner, c, calls, press, keepOn, list };
  }

  async function runLoop(runner) {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const done = runner.loop();
    await vi.runAllTimersAsync();
    await done;
    vi.useRealTimers();
  }

  it("fills the step on screen once when the files are OK'd; a go-on is the user's to press", async () => {
    const fill = { fill: true, go_on: null, fixes: [], final_ok: false };
    const { runner, press, keepOn, list } = setup([fill, fill, { ...fill, go_on: { n: 1 } }, { ...fill, go_on: { n: 1 } }, null]);
    await runner.keepFor({ ...list[0] }); // the run's tab
    await runLoop(runner);
    expect(press).toHaveBeenCalledTimes(1);
    expect(keepOn).toHaveBeenCalledWith(7);
  });

  // The step last reported: the app's key for it, and where its boxes are.
  const reported = (key, more = {}) => ({ key, url: STEP1, sig: "first name", places: [{ frameId: 3, q: "first name", k: 1 }], ...more });

  it("puts the user's fixes in their boxes, once, in the frame that reported it, and sends the step again", async () => {
    const fix = { id: "x1", step: "s1", q: "First name", k: 1, to: "Wren" };
    const d = { fill: true, step: "s1", go_on: null, fixes: [fix], final_ok: false };
    const { runner, c, calls, press, list } = setup([d, d, d, null]);
    await runner.keepFor({ ...list[0] });
    await c.storage.session.set({ "je_app_drive:r9": { cur: reported("s1") } });
    await runLoop(runner);
    const fixCalls = c.scripting.executeScript.mock.calls.filter(([o]) => o.args);
    expect(fixCalls).toHaveLength(1);
    expect(fixCalls[0][0].target).toEqual({ tabId: 7, frameIds: [3] });
    // No `keep` from an older app: kept for next time, as before (045 C).
    expect(fixCalls[0][0].args[0]).toEqual({ q: "First name", k: 1, to: "Wren", keep: true });
    expect(calls.filter(([m, p]) => m === "POST" && p.endsWith("/step-report"))).toHaveLength(1);
    // With fixes waiting, the step isn't filled all over again.
    expect(press).not.toHaveBeenCalled();
  });

  it("Save for next time off in the app: the fix goes in, and isn't kept (045 C)", async () => {
    const fix = { id: "x3", step: "s1", q: "First name", k: 1, to: "Wren", keep: false };
    const d = { fill: true, step: "s1", go_on: null, fixes: [fix], final_ok: false };
    const { runner, c, list } = setup([d, d, d, null]);
    await runner.keepFor({ ...list[0] });
    await c.storage.session.set({ "je_app_drive:r9": { cur: reported("s1") } });
    await runLoop(runner);
    const fixCalls = c.scripting.executeScript.mock.calls.filter(([o]) => o.args);
    expect(fixCalls[0][0].args[0]).toEqual({ q: "First name", k: 1, to: "Wren", keep: false });
  });

  it("a fix for another step waits; none goes in while the page shows something else", async () => {
    const other = { id: "x2", step: "s2", q: "First name", k: 1, to: "Wren" };
    const d = { fill: true, step: "s1", go_on: null, fixes: [other], final_ok: false };
    const a = setup([d, d, null]);
    await a.runner.keepFor({ ...a.list[0] });
    await a.c.storage.session.set({ "je_app_drive:r9": { cur: reported("s1") } });
    await runLoop(a.runner);
    expect(a.c.scripting.executeScript.mock.calls.filter(([o]) => o.args)).toHaveLength(0);

    // The fix's own step was reported, but the page has moved on since.
    const mine = { ...other, step: "s1" };
    const b = setup([{ ...d, fixes: [mine] }, null]);
    await b.runner.keepFor({ ...b.list[0] });
    await b.c.storage.session.set({ "je_app_drive:r9": { cur: reported("s1", { sig: "years of experience" }) } });
    await runLoop(b.runner);
    expect(b.c.scripting.executeScript.mock.calls.filter(([o]) => o.args)).toHaveLength(0);
  });
});
