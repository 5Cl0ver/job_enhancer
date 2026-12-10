/**
 * 068: "Wrong?" makes the same server calls from every list, chosen by the
 * email's status, and says what will happen before and after in plain words.
 * Invented companies and jobs only.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", () => ({
  api: { get: vi.fn(), post: vi.fn() },
  ApiError: class ApiError extends Error {
    constructor(
      public status: number,
      message: string,
    ) {
      super(message);
    }
  },
  getAccessToken: vi.fn(),
  API_BASE: "http://localhost:8000",
}));

import { ApiError } from "@/lib/api";
import type { DetectedEvent } from "@/hooks/useEmailAccount";
import { sendWrong, wrongWords, type WrongChoice } from "@/hooks/useWrongEmail";

const ev = (extra: Partial<DetectedEvent>): DetectedEvent =>
  ({
    id: "e1",
    saved_job_id: "s1",
    job_listing_id: "l1",
    event_type: "interview",
    target_stage: "Interview",
    status: "pending",
    company: "Northwind Labs",
    title: "Platform Engineer",
    from_addr: "jobs@northwind.example",
    subject: "Interview",
    mail_link: null,
    created_at: "2026-12-09T08:00:00Z",
    ...extra,
  }) as DetectedEvent;

const IGNORE: WrongChoice = { kind: "ignore" };
const SUPPORT_LEAD: WrongChoice = {
  kind: "job",
  job: { savedJobId: "s2", listingId: "l2", title: "Support Lead", company: "Bluefin", stageId: "st1" },
};
const STAGES = [
  { id: "st1", name: "Applied", sort_order: 1 },
  { id: "st2", name: "Interview", sort_order: 2 },
  { id: "st3", name: "Offer", sort_order: 3 },
];

/** The calls sent, as "step body" ("dismiss", "put-on s2"). */
async function calls(e: DetectedEvent, choice: WrongChoice, answers: Record<string, unknown> = {}) {
  const sent: string[] = [];
  const post = vi.fn(async (path: string, body: object) => {
    const step = path.replace("/v1/email/events/e1/", "");
    const job = (body as { saved_job_id?: string | null }).saved_job_id;
    sent.push(job === undefined ? step : `${step} ${job}`);
    const a = answers[step];
    if (a instanceof Error) throw a;
    return (a ?? {}) as DetectedEvent;
  });
  await sendWrong(post, e, choice);
  return sent;
}

describe("Ignore", () => {
  it("pending, needs_review, unsaved: dismiss", async () => {
    for (const status of ["pending", "needs_review", "unsaved"] as const)
      expect(await calls(ev({ status }), IGNORE)).toEqual(["dismiss"]);
  });

  it("noted, contact, hidden, skipped: put on no job", async () => {
    for (const status of ["noted", "contact", "hidden", "skipped"] as const)
      expect(await calls(ev({ status }), IGNORE)).toEqual(["put-on null"]);
  });

  it("moved on a job the app (or you) picked: unlink, then dismiss", async () => {
    for (const match_evidence of ["likely_job", "user_link"] as const)
      for (const status of ["applied", "auto_applied"] as const)
        expect(await calls(ev({ status, match_evidence }), IGNORE)).toEqual(["unlink", "dismiss"]);
  });

  it("moved otherwise: undo; dismiss too when it came back to decide", async () => {
    expect(await calls(ev({ status: "auto_applied", match_evidence: "job_url" }), IGNORE, { undo: { status: "dismissed" } })).toEqual(["undo"]);
    expect(await calls(ev({ status: "applied", match_evidence: "job_url" }), IGNORE, { undo: { status: "pending" } })).toEqual(["undo", "dismiss"]);
    expect(await calls(ev({ status: "applied" }), IGNORE, { undo: { status: "needs_review" } })).toEqual(["undo", "dismiss"]);
  });
});

describe("A different job", () => {
  it("needs_review: resolve, then apply", async () => {
    expect(await calls(ev({ status: "needs_review", saved_job_id: null }), SUPPORT_LEAD)).toEqual(["resolve s2", "apply"]);
  });

  it("needs_review on a job already further on: kept on it as a note", async () => {
    const past = new ApiError(409, "already at or past that stage");
    expect(await calls(ev({ status: "needs_review", saved_job_id: null }), SUPPORT_LEAD, { apply: past })).toEqual([
      "resolve s2",
      "apply",
      "dismiss",
      "put-on s2",
    ]);
  });

  it("unsaved: link", async () => {
    expect(await calls(ev({ status: "unsaved", saved_job_id: null }), SUPPORT_LEAD)).toEqual(["link s2"]);
  });

  it("pending or moved, on a job the app (or you) picked: unlink, then link", async () => {
    for (const status of ["pending", "applied", "auto_applied"] as const)
      expect(await calls(ev({ status, match_evidence: "likely_job" }), SUPPORT_LEAD)).toEqual(["unlink", "link s2"]);
  });

  it("pending or moved with strong evidence: undo if moved, dismiss, then put on the job", async () => {
    expect(await calls(ev({ status: "pending", match_evidence: "job_url" }), SUPPORT_LEAD)).toEqual(["dismiss", "put-on s2"]);
    expect(await calls(ev({ status: "auto_applied", match_evidence: "job_url" }), SUPPORT_LEAD)).toEqual([
      "undo",
      "dismiss",
      "put-on s2",
    ]);
  });

  it("noted, contact, hidden, skipped, dismissed: put on the job", async () => {
    for (const status of ["noted", "contact", "hidden", "skipped", "dismissed"] as const)
      expect(await calls(ev({ status }), SUPPORT_LEAD)).toEqual(["put-on s2"]);
  });

  it("stops at the first call that fails", async () => {
    await expect(
      calls(ev({ status: "pending", match_evidence: "likely_job" }), SUPPORT_LEAD, { unlink: new ApiError(409, "Nothing to undo") }),
    ).rejects.toThrow("Nothing to undo");
  });
});

describe("the words, before and after", () => {
  it("Ignore on a job it didn't move: no job moves; it stays where it is", () => {
    const w = wrongWords(ev({ current_stage: "Applied" }), IGNORE, STAGES);
    expect(w.lines).toEqual(["No job moves.", "It goes to Inbox › All updates › Done."]);
    expect(w.toast).toBe("Ignored. Platform Engineer stays in Applied. It's in Inbox › All updates › Done.");
    expect(w.show).toBe("/email-updates?view=all");
  });

  it("Ignore on an email that moved the job: it goes back", () => {
    const moved = ev({ status: "auto_applied", current_stage: "Interview", previous_stage: "Applied" });
    const w = wrongWords(moved, IGNORE, STAGES);
    expect(w.lines[0]).toBe("Platform Engineer goes back to Applied.");
    expect(w.toast).toBe("Ignored. Platform Engineer goes back to Applied. It's in Inbox › All updates › Done.");
  });

  it("Ignore on no job: no job moved", () => {
    const w = wrongWords(ev({ status: "unsaved", saved_job_id: null }), IGNORE, STAGES);
    expect(w.toast).toBe("Ignored. No job moved. It's in Inbox › All updates › Done.");
  });

  it("A different job that the email moves forward", () => {
    const w = wrongWords(ev({ status: "unsaved", saved_job_id: null }), SUPPORT_LEAD, STAGES);
    expect(w.lines).toEqual(["It goes on Support Lead at Bluefin. That job moves to Interview."]);
    expect(w.toast).toBe("Put on Support Lead at Bluefin, now in Interview.");
    expect(w.show).toBe("/jobs/l2");
  });

  it("A different job as a note: its stage doesn't change", () => {
    const w = wrongWords(ev({ status: "noted" }), SUPPORT_LEAD, STAGES);
    expect(w.lines).toEqual(["It goes on Support Lead at Bluefin. Its stage doesn't change."]);
    expect(w.toast).toBe("Put on Support Lead at Bluefin, now in Applied.");
  });

  it("A job already further on doesn't move back", () => {
    const offer: WrongChoice = { kind: "job", job: { ...(SUPPORT_LEAD as { job: never }).job, stageId: "st3" } };
    const w = wrongWords(ev({ status: "unsaved", saved_job_id: null }), offer, STAGES);
    expect(w.lines[0]).toContain("Its stage doesn't change");
    expect(w.toast).toBe("Put on Support Lead at Bluefin, now in Offer.");
  });
});
