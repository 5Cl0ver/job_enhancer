import { describe, expect, it } from "vitest";
import { type ApplyRun, type ApplyRunShort, bannerLine, isOpenApply, needsYou, statusLine } from "@/lib/apply";
import {
  appNeedsYou,
  appStage,
  appStatusLine,
  appStep,
  chipOf,
  filesOkBody,
  fillingLine,
  letterOptions,
  needFixes,
  needKey,
  openChecks,
  pickLetter,
  pickResume,
  receiptOf,
  stepOf,
  stepPhotos,
} from "@/lib/applyForMe";
import { logRun } from "@/components/apply/ApplyLog";

const SHORT: ApplyRunShort = {
  id: "r1",
  status: "prepare",
  driver: "app",
  job: { job_id: "s1", listing_id: "l1", title: "Support Analyst", company: "Northwind", location: "" },
  apply_url: "https://careers.northwind.example/apply/1",
  created_at: "2026-11-30T10:00:00Z",
  finished_at: null,
  questions_open: 0,
  help: null,
  review: null,
  note: null,
};

const run = (over: Partial<ApplyRun> = {}): ApplyRun => ({
  ...SHORT,
  questions: [],
  answers_done: false,
  pages: [],
  resume_id: null,
  document_id: null,
  events: [],
  started_at: null,
  ...over,
});

const page = (n: number, step: string, photo_ids: string[] = []) => ({
  n,
  url: "https://careers.northwind.example/apply/1",
  title: "Apply",
  answers: [],
  jc_answers: [],
  photo_ids,
  photo: "taken" as const,
  reason: null,
  at: "2026-11-30T10:00:00Z",
  round: 1,
  last: false,
  step,
});

describe("the flow, status by status", () => {
  it.each([
    ["prepare", "files", "files"],
    ["filling", "filling", "filling"],
    ["needs_you", "needs", "filling"],
    ["review", "review", "filling"],
    ["final_check", "final", "final"],
    ["submitting", "submitting", "final"],
    ["sent", "sent", "sent"],
  ] as const)("%s → stage %s, stepper %s", (status, stage, step) => {
    expect(appStage({ status })).toBe(stage);
    expect(appStep(run({ status }))).toBe(step);
  });

  it("a stopped run shows the last step it got to", () => {
    expect(appStage({ status: "stopped" })).toBe("ended");
    expect(appStep(run({ status: "stopped" }))).toBe("files");
    expect(appStep(run({ status: "stopped", pages: [page(1, "s1")] }))).toBe("filling");
    expect(appStep(run({ status: "stopped", checklist: [] }))).toBe("final");
  });

  it("prepare and final_check are open runs", () => {
    expect(isOpenApply({ status: "prepare" })).toBe(true);
    expect(isOpenApply({ status: "final_check" })).toBe(true);
  });

  it("says where it is in plain words, never about Claude", () => {
    expect(appStatusLine(SHORT)).toBe("Check your files");
    expect(appStatusLine({ ...SHORT, status: "needs_you", needs: [{ step: "s", q: "Phone", k: 1 }] })).toBe(
      "1 question for you",
    );
    expect(appStatusLine({ ...SHORT, status: "review", paused_title: "My Information" })).toBe(
      "Look over My Information",
    );
    expect(appStatusLine({ ...SHORT, status: "submitting" })).toBe("OK'd. Press the site's Submit yourself");
    expect(appStatusLine({ ...SHORT, status: "submitting", ask_if_sent: true })).toBe("Did it go through?");
    expect(appStatusLine({ ...SHORT, status: "filling" })).not.toMatch(/Claude/);
    // The shared helpers hand app runs over.
    expect(statusLine({ ...SHORT, status: "final_check" })).toBe("Last step: your final check");
    expect(bannerLine({ ...SHORT, status: "final_check" })).toBe("Last step: your final check: Support Analyst at Northwind");
  });

  it("waits for the user at the files, needs you, a step's look and the final check", () => {
    for (const status of ["prepare", "needs_you", "review", "final_check"] as const) {
      expect(appNeedsYou({ ...SHORT, status })).toBe(true);
      expect(needsYou({ ...SHORT, status })).toBe(true);
    }
    expect(appNeedsYou({ ...SHORT, status: "filling" })).toBe(false);
    expect(appNeedsYou({ ...SHORT, status: "submitting" })).toBe(false);
    expect(appNeedsYou({ ...SHORT, status: "submitting", ask_if_sent: true })).toBe(true);
  });
});

describe("while Job Catcher fills", () => {
  it("first asks to open the application", () => {
    expect(fillingLine(run({ status: "filling" }))).toMatch(/^Open the application/);
  });
  it("counts the steps", () => {
    const pages = [page(1, "a"), page(2, "b")];
    expect(fillingLine(run({ pages, events: [{ at: "", kind: "files_ok", text: "" }] }))).toBe("Filling step 2…");
  });
  it("after a step: press Next on the page (Job Catcher never presses it)", () => {
    const r = run({ pages: [page(1, "a")], events: [{ at: "", kind: "continue", text: "" }] });
    expect(fillingLine(r)).toMatch(/^Step 1 is filled\. Press Next on the page/);
  });
  it("answers on their way", () => {
    const r = run({
      pages: [page(1, "a")],
      fixes: [{ id: "f", step: "a", q: "Phone", k: 1, now: "", to: "Mobile", status: "sent", at: "" }],
    });
    expect(fillingLine(r)).toBe("Putting your answers in…");
  });
});

describe("your files", () => {
  const proposed = { id: "res-type", filename: "Support.pdf", from: "type" as const };
  const usual = { id: "res-main", filename: "Main.pdf", from: "master" as const };

  it("keeps the proposed résumé unless the job's changed", () => {
    expect(pickResume({ proposed, jobResumeId: null, usual })).toBe(proposed);
    expect(pickResume({ proposed, jobResumeId: "res-new", jobResumeName: "Built.pdf", usual })).toEqual({
      id: "res-new",
      filename: "Built.pdf",
      from: "job",
    });
  });
  it("the job's own résumé cleared: the usual one", () => {
    const own = { id: "res-job", filename: "Job.pdf", from: "job" as const };
    expect(pickResume({ proposed: own, jobResumeId: "res-job", usual })).toBe(own);
    expect(pickResume({ proposed: own, jobResumeId: null, usual })).toBe(usual);
  });
  it("the job's letter, as it is now", () => {
    const letter = { id: "cl1", filename: "Cover letter.pdf", from: "job" as const };
    expect(pickLetter(letter, "cl1")).toBe(letter);
    expect(pickLetter(letter, "cl2", "Mine.pdf")).toEqual({ id: "cl2", filename: "Mine.pdf", from: "job" });
    expect(pickLetter(letter, null)).toBeNull();
  });
  it("Use these sends only what changed; no letter must be chosen", () => {
    const files = { resume: proposed, letter: null, no_letter: false, ok_at: null };
    expect(filesOkBody({ files, resume: proposed, letter: null, choice: null })).toBeNull();
    expect(filesOkBody({ files, resume: proposed, letter: null, choice: "none" })).toEqual({ no_letter: true });
    const letter = { id: "cl1", filename: "L.pdf" };
    expect(filesOkBody({ files, resume: usual, letter, choice: "use" })).toEqual({
      resume_id: "res-main",
      cover_letter_id: "cl1",
    });
  });
});

describe("a step's boxes", () => {
  it("says where each value came from", () => {
    expect(chipOf({ a: "Alex", from: "profile" })).toBe("profile");
    expect(chipOf({ a: "Yes" })).toBe("page");
    expect(chipOf({ a: " ", from: "saved" })).toBe("empty");
  });
  it("finds the step and its photos", () => {
    const r = run({
      pages: [page(1, "a", ["p1", "p2"]), page(2, "b", ["p3"])],
      sheet: { steps: [{ key: "b", title: "Questions", n: 2, done: true, rows: [] }] },
    });
    expect(stepPhotos(r, "a")).toEqual(["p1", "p2"]);
    expect(stepOf(r, "b")?.title).toBe("Questions");
    expect(stepOf(r, null)).toBeNull();
  });
  it("Needs-you answers become fixes, only the answered ones", () => {
    const needs = [
      { step: "a", q: "Phone", k: 1, options: ["Mobile", "Home"] },
      { step: "a", q: "Pronouns", k: 1 },
    ];
    expect(needFixes(needs, { [needKey(needs[0])]: "Mobile" }, true)).toEqual([
      { step: "a", q: "Phone", k: 1, to: "Mobile", keep: true },
    ]);
    expect(needFixes(needs, { [needKey(needs[1])]: "  " }, false)).toEqual([]);
  });
});

describe("final check and receipt", () => {
  it("lists the open items", () => {
    expect(
      openChecks([
        { key: "files", label: "Files attached", ok: true },
        { key: "required", label: "Every required box filled", ok: false },
      ]).map((i) => i.key),
    ).toEqual(["required"]);
    expect(openChecks(null)).toEqual([]);
  });
  it("the receipt: time and the site's words", () => {
    expect(receiptOf(run({ status: "submitting" }))).toBeNull();
    const sent = run({
      status: "sent",
      finished_at: "2026-11-30T11:00:00Z",
      review: {
        round: 1,
        decision: "submit",
        note: null,
        by: "app",
        at: null,
        confirmed: { words: "Thank you for applying", at: "" },
      },
    });
    expect(receiptOf(sent)).toEqual({ at: "2026-11-30T11:00:00Z", words: "Thank you for applying" });
  });
  it("the job's log: the sent run first, never one still open or stopped", () => {
    const r = (id: string, status: ApplyRunShort["status"]) => ({ ...SHORT, id, status });
    expect(logRun([r("a", "filling"), r("b", "stopped"), r("c", "sent")])?.id).toBe("c");
    expect(logRun([r("a", "filling"), r("b", "stopped")])).toBeUndefined();
    expect(logRun([r("a", "not_sent")])?.id).toBe("a");
  });
});

describe("0.55.1: answers never hang, the tab, other letters", () => {
  const sent = (at: string) => ({ id: "f", step: "a", q: "Phone Device Type", k: 1, now: "", to: "Mobile", status: "sent" as const, at, sent_at: at });
  const NOW = Date.parse("2026-12-01T10:00:30Z");

  it("waiting for the application's tab says to switch to it", () => {
    const r = run({ pages: [page(1, "a")], tab_hidden: true, fixes: [sent("2026-12-01T10:00:20Z")] });
    expect(fillingLine(r, NOW)).toBe("Switch to the application tab to keep filling.");
  });

  it("answers still not in after a while: says so, never just 'Putting your answers in…'", () => {
    expect(fillingLine(run({ pages: [page(1, "a")], fixes: [sent("2026-12-01T10:00:20Z")] }), NOW)).toBe("Putting your answers in…");
    expect(fillingLine(run({ pages: [page(1, "a")], fixes: [sent("2026-12-01T09:59:30Z")] }), NOW)).toMatch(/hasn't put your answers in yet/);
  });

  it("offers this job's saved letters first, then the user's others, never the one shown", () => {
    const l = (id: string, job: string | null, at: string) => ({ id, job_listing_id: job, created_at: at });
    const got = letterOptions([l("a", "l1", "2026-11-01"), l("b", "l2", "2026-11-05"), l("c", "l1", "2026-11-09"), l("d", null, "2026-11-02")], "l1", "a");
    expect(got.forJob.map((x) => x.id)).toEqual(["c"]);
    expect(got.others.map((x) => x.id)).toEqual(["b", "d"]);
  });
});
