/**
 * Spec 061 PR B, pure parts: where a job stands, Today's counts and
 * sentences, the stage bar's steps, and Job Catcher's latest sitting on a
 * job's site. Invented data.
 */
import { describe, expect, it } from "vitest";
import { employerHost, latestSitting } from "@/components/jobs/JobSide";
import { stageSteps } from "@/components/jobs/StageBar";
import type { FillRecord } from "@/lib/fillHistory";
import {
  emailSentence,
  postedAge,
  readyToApply,
  furthestBucket,
  greetingLine,
  recentlyMoved,
  shortDay,
  stageBucket,
  stageCounts,
} from "@/lib/today";

describe("stageBucket", () => {
  it("reads a stage by what it means, custom names too", () => {
    expect(stageBucket("Interested")).toBe("saved");
    expect(stageBucket("Applied")).toBe("applied");
    expect(stageBucket("Phone Screen")).toBe("interviewing");
    expect(stageBucket("Take-Home Assignment")).toBe("interviewing");
    expect(stageBucket("Final interview")).toBe("interviewing");
    expect(stageBucket("Offer")).toBe("offer");
    expect(stageBucket("Rejected")).toBe("closed");
    expect(stageBucket("Applying")).toBe("saved");
    // No stage, but applied to: Applied.
    expect(stageBucket(null, "2026-12-01T10:00:00Z")).toBe("applied");
  });
});

describe("stage counts", () => {
  const names = new Map([
    ["a", "Interested"],
    ["b", "Applied"],
    ["c", "Interview"],
    ["d", "Rejected"],
  ]);
  const job = (stage: string | null, extra = {}) => ({
    pipeline_stage_id: stage,
    applied_at: null,
    is_archived: false,
    ...extra,
  });
  it("counts open jobs per bucket; archived and closed ones don't count", () => {
    const counts = stageCounts(
      [job("a"), job("a"), job("b"), job("c"), job("d"), job("a", { is_archived: true }), job(null)],
      names,
    );
    expect(counts).toEqual({ saved: 3, applied: 1, interviewing: 1, offer: 0 });
  });
  it("marks the furthest bucket with a job in it", () => {
    expect(furthestBucket({ saved: 14, applied: 9, interviewing: 2, offer: 0 })).toBe("interviewing");
    expect(furthestBucket({ saved: 1, applied: 0, interviewing: 0, offer: 0 })).toBe("saved");
    expect(furthestBucket({ saved: 0, applied: 0, interviewing: 0, offer: 0 })).toBeNull();
  });
});

describe("recently moved", () => {
  it("is newest first, without archived jobs", () => {
    const rows = recentlyMoved(
      [
        { id: "1", is_archived: false, last_stage_change: "2026-12-01T10:00:00Z", created_at: "2026-11-01T10:00:00Z" },
        { id: "2", is_archived: true, last_stage_change: "2026-12-09T10:00:00Z", created_at: "2026-11-01T10:00:00Z" },
        { id: "3", is_archived: false, last_stage_change: "2026-12-08T10:00:00Z", created_at: "2026-11-01T10:00:00Z" },
      ],
      4,
    );
    expect(rows.map((r) => r.id)).toEqual(["3", "1"]);
  });
  it("says the day plainly", () => {
    const now = new Date(2026, 11, 9, 18, 0);
    expect(shortDay(new Date(2026, 11, 9, 9, 0).toISOString(), now)).toBe("Today");
    expect(shortDay(new Date(2026, 11, 8, 9, 0).toISOString(), now)).toBe("Yesterday");
    expect(shortDay(new Date(2026, 10, 2, 9, 0).toISOString(), now)).toMatch(/Nov/);
  });
});

describe("Today's words", () => {
  it("turns an email update into one sentence that asks the move", () => {
    expect(
      emailSentence({
        event_type: "interview",
        company: "Northwind Labs",
        title: "Frontend Developer",
        target_stage: "Interview",
        email_date: new Date(2026, 11, 8, 12, 1).toISOString(),
      }, new Date(2026, 11, 10, 15, 0)),
    ).toEqual({
      title: "Northwind Labs invited you to interview",
      detail: expect.stringMatching(/^Frontend Developer · email came Tue, Dec 8, 12:01.*\. Move it to Interview\?$/),
    });
  });
  it("greets with what needs you and what's new", () => {
    expect(greetingLine(3, 12)).toBe("3 things need you. 12 new jobs since yesterday.");
    expect(greetingLine(1, 1)).toBe("1 thing needs you. 1 new job since yesterday.");
    expect(greetingLine(0, 0)).toBe("Nothing needs you right now.");
  });
});

describe("the stage bar", () => {
  const job = { created_at: "2026-12-02T10:00:00Z", applied_at: null, last_stage_change: "2026-12-05T10:00:00Z" };
  it("a saved job is on its first step", () => {
    const steps = stageSteps(job, "Interested", false);
    expect(steps.map((s) => s.state)).toEqual(["now", "later", "later", "later"]);
    expect(steps[0].label).toMatch(/^Saved · /);
  });
  it("an application under way reads Applying, in amber", () => {
    const steps = stageSteps(job, "Interested", true);
    expect(steps.map((s) => s.state)).toEqual(["done", "now", "later", "later"]);
    expect(steps[1]).toMatchObject({ label: "Applying · now", tone: "needs" });
  });
  it("a phone screen is on Interview, named as its own stage", () => {
    const steps = stageSteps({ ...job, applied_at: "2026-12-03T10:00:00Z" }, "Phone Screen", false);
    expect(steps.map((s) => s.state)).toEqual(["done", "done", "now", "later"]);
    expect(steps[1].label).toMatch(/^Applied · /);
    expect(steps[2].label).toMatch(/^Phone Screen · /);
  });
  it("a rejection shows in red where it stopped", () => {
    const steps = stageSteps({ ...job, applied_at: "2026-12-03T10:00:00Z" }, "Rejected", false);
    expect(steps[1]).toMatchObject({ state: "now", tone: "problem" });
    expect(steps[1].label).toMatch(/^Rejected · /);
  });
});

describe("Job Catcher's latest sitting on a job's site", () => {
  const rec = (at: string, host: string, verified: number, left: number): FillRecord => ({
    id: at,
    created_at: at,
    version: "0.65.0",
    system: "workday",
    host,
    step_index: 0,
    step_kind: "form",
    trigger: "press",
    answer_known: verified,
    boxes_seen: verified + left,
    verified,
    did_not_stick: 0,
    invalid: 0,
    left_unsure: 0,
    left_for_user: left,
    changed_by_user: 0,
  });
  const now = Date.parse("2026-12-09T18:00:00Z");
  it("adds up the newest sitting's steps on the same site only", () => {
    const s = latestSitting(
      [
        rec("2026-12-09T16:00:00Z", "brightline.example.com", 20, 0),
        rec("2026-12-09T16:10:00Z", "brightline.example.com", 11, 2),
        rec("2026-12-01T10:00:00Z", "brightline.example.com", 5, 5),
        rec("2026-12-09T16:05:00Z", "other.example.com", 9, 9),
      ],
      "https://www.brightline.example.com/jobs/1",
      now,
    );
    expect(s?.counts.verified).toBe(31);
    expect(s?.counts.left_for_user).toBe(2);
  });
  it("never on a host many employers share: another company's fills aren't this job's", () => {
    for (const url of [
      "https://boards.greenhouse.io/acme/jobs/1",
      "https://job-boards.greenhouse.io/acme/jobs/1",
      "https://jobs.lever.co/acme/1",
      "https://jobs.ashbyhq.com/acme/1",
      "https://apply.workable.com/acme/j/1",
      "https://jobs.smartrecruiters.com/Acme/1",
      "https://www.linkedin.com/jobs/view/1",
      "https://www.indeed.com/viewjob?jk=1",
    ]) {
      const host = new URL(url).hostname.replace(/^www\./, "");
      expect(latestSitting([rec("2026-12-09T16:00:00Z", host, 20, 0)], url, now)).toBeNull();
    }
  });
  it("on a host that names the employer (Workday's own subdomain, the company's site)", () => {
    const wd = "https://acme.wd5.myworkdayjobs.com/en-US/careers/job/1";
    expect(latestSitting([rec("2026-12-09T16:00:00Z", "acme.wd5.myworkdayjobs.com", 7, 1)], wd, now)?.counts.verified).toBe(7);
    expect(employerHost("https://wd5.myworkdayjobs.com/acme/job/1")).toBeNull();
    expect(employerHost("https://careers.acme.example.com/jobs/1")).toBe("careers.acme.example.com");
  });
  it("says nothing without a recent fill there", () => {
    expect(latestSitting([rec("2026-11-01T10:00:00Z", "brightline.example.com", 5, 0)], "https://brightline.example.com/x", now)).toBeNull();
    expect(latestSitting([], "not a link", now)).toBeNull();
  });
});

describe("Next to apply (065)", () => {
  const names = new Map([
    ["s0", "Interested"],
    ["s1", "Applied"],
    ["s2", "Interview"],
  ]);
  const job = (id: string, stage: string | null, created: string, extra = {}) => ({
    id,
    pipeline_stage_id: stage,
    applied_at: null,
    is_archived: false,
    created_at: created,
    ...extra,
  });
  it("lists the newest saved jobs not applied to, at most 5", () => {
    const jobs = [
      job("old", "s0", "2026-12-01T10:00:00Z"),
      job("applied", "s1", "2026-12-09T10:00:00Z"),
      job("talking", "s2", "2026-12-09T11:00:00Z"),
      job("gone", "s0", "2026-12-09T12:00:00Z", { is_archived: true }),
      job("new", null, "2026-12-09T09:00:00Z"),
      ...[1, 2, 3, 4].map((n) => job(`n${n}`, "s0", `2026-12-0${n + 1}T10:00:00Z`)),
    ];
    expect(readyToApply(jobs, names).map((j) => j.id)).toEqual(["new", "n4", "n3", "n2", "n1"]);
  });
  it("says how fresh a posting is", () => {
    const now = new Date(2026, 11, 10, 15, 0);
    expect(postedAge(new Date(2026, 11, 10, 8).toISOString(), now)).toEqual({ text: "Posted today", fresh: true });
    expect(postedAge(new Date(2026, 11, 7, 8).toISOString(), now)).toEqual({ text: "Posted 3 days ago", fresh: true });
    expect(postedAge(new Date(2026, 11, 1, 8).toISOString(), now)?.fresh).toBe(false);
    expect(postedAge(null, now)).toBeNull();
  });
});
