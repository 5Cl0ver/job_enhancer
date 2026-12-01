// Apply for me (spec 045), Job Catcher's side: the step sheet each step
// sends the app (pure), what the side panel says, and the background binding
// the run to ITS application's tab — each step reported, fixes put in, the
// first fill once the files are OK'd, never another job's application.
import { describe, it, expect, vi } from "vitest";
import { Window } from "happy-dom";
import { boxForFix, finalSubmitShown, stepBoxes } from "../src/autofill/stepSheet.js";
import { appRunView, bestFileState, stepReportBody } from "../src/background/stepReport.js";
import { createApplyRun } from "../src/background/applyRun.js";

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

describe("the background, for an app run", () => {
  const STEP1 = "https://careers.tidewell.example/apply?job=4711&step=1";
  const STEP2 = "https://careers.tidewell.example/apply?job=4711&step=2";
  const OTHER = "https://careers.tidewell.example/apply?job=5822&step=1";
  const SHEET = { boxes: [{ q: "First name", a: "Wren", by: "job_catcher", from: "profile" }], final: false, step: "My Information" };

  function setup({ run = {}, jobs = {}, sheet = SHEET, fixOk = true } = {}) {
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
      if (path === "/v1/apply/active") return { ok: true, json: async () => state };
      if (path.endsWith("/step-report")) {
        // Keep going: the app says go on to the next step.
        state.drive = { ...state.drive, go_on: { n: 1 } };
        return { ok: true, json: async () => ({ status: state.status, drive: state.drive }) };
      }
      return { ok: true, json: async () => ({}) };
    });
    const jobOf = vi.fn(async (tab) => jobs[tab.url] ?? null);
    const press = vi.fn(async () => ({ ok: true }));
    const keepOn = vi.fn(async () => {});
    const runner = createApplyRun({ api, press, fillSession: vi.fn(async () => ({ frames: { 0: { resume: "attached" } } })), jobOf, keepOn, chrome: c });
    return { runner, c, list, state, calls, press, keepOn, jobOf };
  }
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

  it("follows the application onto an applicant system the company's Apply led to", async () => {
    const { runner, list } = setup({ jobs: { [STEP1]: "job-a" } });
    expect(await runner.keepFor({ ...list[0] })).toBe(true);
    const workday = "https://tidewell.wd5.myworkdayjobs.com/en-US/careers/job/R2041/apply";
    expect(await runner.keepFor({ ...list[0], url: workday })).toBe(true);
    // Its Submit is locked there too, before the app has heard of the site.
    expect(await runner.tick({ ...list[0], url: workday })).toMatchObject({ active: true, guard: true });
    // An unknown site that isn't an applicant system: not the run's.
    expect(await runner.keepFor({ ...list[0], url: "https://shop.example/checkout" })).toBe(false);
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

  it("puts the user's fixes in their boxes, once, and sends the step again", async () => {
    const fix = { id: "x1", step: "s1", q: "First name", k: 1, to: "Wren" };
    const d = { fill: true, go_on: null, fixes: [fix], final_ok: false };
    const { runner, c, calls, press, list } = setup([d, d, d, null]);
    await runner.keepFor({ ...list[0] });
    await runLoop(runner);
    const fixCalls = c.scripting.executeScript.mock.calls.filter(([o]) => o.args);
    expect(fixCalls).toHaveLength(1);
    expect(fixCalls[0][0].args[0]).toEqual({ q: "First name", k: 1, to: "Wren" });
    expect(calls.filter(([m, p]) => m === "POST" && p.endsWith("/step-report"))).toHaveLength(1);
    // With fixes waiting, the step isn't filled all over again.
    expect(press).not.toHaveBeenCalled();
  });
});
