/**
 * Spec 066 A: the stage rules, pure. Invented data.
 * - Only the words applied / submitted / under review make a stage Applied
 *   ("Apply later" and "Reapply" are still before applying).
 * - A job at Interview or Offer has applied: it's never offered "I applied".
 * - Recently moved leaves out jobs that only got their first stage on save.
 * - Follow-ups count from the later of the last move and the last email, and
 *   only for a job waiting after applying; Today's list and the job page agree.
 * - The phone's stage counts put a job with no stage in the first stage.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { followUpLine, followUpsDue } from "@/lib/checkIn";
import { stageCounts as perStage } from "@/lib/jobFilters";
import { getNextAction } from "@/lib/nextAction";
import { hasApplied, recentlyMoved, stageBucket } from "@/lib/today";
import type { SavedJob } from "@/types/api";

const NOW = new Date("2026-12-10T12:00:00Z").getTime();
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString();

function job(extra: Partial<SavedJob> = {}): SavedJob {
  return {
    id: "s1",
    job_listing_id: "l1",
    pipeline_stage_id: null,
    applied_at: null,
    emailed_at: null,
    is_archived: false,
    last_stage_change: ago(1),
    created_at: ago(20),
    ...extra,
  } as unknown as SavedJob;
}

describe("stageBucket reads whole words", () => {
  it("Apply later and Reapply are not Applied", () => {
    expect(stageBucket("Apply later")).toBe("saved");
    expect(stageBucket("Reapply")).toBe("saved");
  });
  it("applied, submitted and under review are", () => {
    expect(stageBucket("Applied")).toBe("applied");
    expect(stageBucket("Submitted")).toBe("applied");
    expect(stageBucket("Under review")).toBe("applied");
  });
});

describe("hasApplied", () => {
  const stages = [
    { id: "a", name: "Interested" },
    { id: "b", name: "Applied" },
    { id: "c", name: "Interview" },
    { id: "d", name: "Offer" },
  ];
  it("counts a job at Interview or Offer as applied, even with no date", () => {
    expect(hasApplied(job({ pipeline_stage_id: "c" }), stages)).toBe(true);
    expect(hasApplied(job({ pipeline_stage_id: "d" }), stages)).toBe(true);
  });
  it("not a job still before applying", () => {
    expect(hasApplied(job({ pipeline_stage_id: "a" }), stages)).toBe(false);
    expect(hasApplied(job(), stages)).toBe(false);
    expect(hasApplied(null, stages)).toBe(false);
  });
});

describe("recentlyMoved", () => {
  it("leaves out a job that only got its first stage when it was saved", () => {
    const savedOnly = job({ id: "new", created_at: ago(0), last_stage_change: ago(0) });
    const moved = job({ id: "moved", created_at: ago(5), last_stage_change: ago(2) });
    expect(recentlyMoved([savedOnly, moved]).map((j) => j.id)).toEqual(["moved"]);
  });
});

describe("follow-ups", () => {
  // Some of these read the clock: pin it to NOW so the ages stay put.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("no follow-up line in an interview stage the old list missed", () => {
    expect(followUpLine(job({ applied_at: ago(20), last_stage_change: ago(20) }), "Final round", 7, NOW)).toBeNull();
    expect(followUpLine(job({ applied_at: ago(20), last_stage_change: ago(20) }), "Technical", 7, NOW)).toBeNull();
  });

  it("counts from the last email when it's later than the last move", () => {
    const sj = job({ applied_at: ago(10), last_stage_change: ago(10), emailed_at: ago(2) });
    expect(followUpLine(sj, "Applied", 7, NOW)).toBe("Follow up in 5 days if there's no news");
  });

  it("the card's next step waits after a recent email too", () => {
    const sj = job({ applied_at: ago(10), last_stage_change: ago(10), emailed_at: ago(2) });
    expect(getNextAction(sj, { followUpDays: 7, stageName: "Applied" })?.label).toBe("Waiting on reply");
  });

  it("Today's follow-ups are the jobs whose page says Follow up now", () => {
    const names = new Map([["b", "Applied"]]);
    const due = job({ id: "due", pipeline_stage_id: "b", applied_at: ago(9), last_stage_change: ago(9) });
    const fresh = job({ id: "fresh", pipeline_stage_id: "b", applied_at: ago(2), last_stage_change: ago(2) });
    const list = followUpsDue([due, fresh], names, 7);
    expect(list.map((f) => f.job.id)).toEqual(["due"]);
    expect(followUpLine(due, "Applied", 7)).toMatch(/^Follow up now/);
  });
});

describe("phone stage counts", () => {
  it("a job with no stage counts in the first stage, as on the board", () => {
    const jobs = [job({ id: "x" }), job({ id: "y", pipeline_stage_id: "b" })];
    expect([...perStage(jobs, ["a", "b"])]).toEqual([
      ["a", 1],
      ["b", 1],
    ]);
  });
});
