/** The Inbox by email check (spec 062): every check under its date and time,
 * each email with when it came and what happened to its job. Every company
 * and job here is invented. */
import { describe, expect, it } from "vitest";
import type { DetectedEvent, ScanRun, UpdatesGroup } from "@/hooks/useEmailAccount";
import { buildChecks, checkSummary, dateTimeText, outcomeOf, splitCheck } from "@/lib/inboxChecks";

const NOW = new Date(2026, 11, 10, 15, 0);
const at = (day: number, h = 9, m = 14) => new Date(2026, 11, day, h, m).toISOString();

const ev = (id: string, extra: Partial<DetectedEvent> = {}): DetectedEvent =>
  ({
    id,
    saved_job_id: "sj1",
    job_listing_id: "l1",
    event_type: "interview",
    target_stage: "Interview",
    from_addr: "Northwind Labs <jobs@northwind.example>",
    subject: "Next steps",
    status: "auto_applied",
    company: "Northwind Labs",
    title: "Frontend Developer",
    current_stage: "Interview",
    previous_stage: "Applied",
    email_date: at(9, 16, 2),
    created_at: at(10),
    mail_link: null,
    ...extra,
  }) as DetectedEvent;

const run = (id: string, started: string, o: Partial<ScanRun> = {}): ScanRun => ({
  id,
  kind: "scan",
  state: "done",
  started_at: started,
  heartbeat_at: null,
  finished_at: started,
  passes: 1,
  read_count: 120,
  found: 0,
  moved: 0,
  stop_reason: null,
  error_text: null,
  window_days: null,
  paused: false,
  wait_until: null,
  ...o,
});

describe("dateTimeText", () => {
  it("always gives a day and a time", () => {
    expect(dateTimeText(at(10, 9, 14), NOW)).toMatch(/^Today, 9:14/);
    expect(dateTimeText(at(9, 16, 2), NOW)).toMatch(/^Yesterday, 4:02/);
    expect(dateTimeText(at(7, 8, 0), NOW)).toMatch(/Dec 7.*8:00/);
    expect(dateTimeText(at(7, 8, 0), NOW)).toMatch(/^[A-Z][a-z]{2}/); // the weekday
    expect(dateTimeText(new Date(2026, 10, 2, 13, 5).toISOString(), NOW)).toMatch(/Nov 2, 1:05/);
    expect(dateTimeText(new Date(2025, 10, 2, 13, 5).toISOString(), NOW)).toMatch(/2025/);
  });
});

describe("outcomeOf", () => {
  it("says where a job moved by itself, from and to", () => {
    expect(outcomeOf(ev("a")).text).toBe("Moved by itself: Applied → Interview");
    expect(outcomeOf(ev("a", { previous_stage: null })).text).toBe("Moved by itself: to Interview");
    // Moved again since: says where it is now.
    expect(outcomeOf(ev("a", { current_stage: "Offer" })).text).toBe(
      "Moved by itself: Applied → Interview · now in Offer",
    );
  });

  it("tells a move you made, an undone move, and what waits for you", () => {
    expect(outcomeOf(ev("a", { status: "applied" })).text).toBe("You moved it: Applied → Interview");
    // Set aside (or undone): never claims a move that may not have happened.
    expect(outcomeOf(ev("a", { status: "dismissed", current_stage: "Applied" })).text).toBe(
      "Set aside · the job is in Applied",
    );
    expect(outcomeOf(ev("a", { status: "dismissed", current_stage: null })).text).toBe("Set aside · no job moved");
    expect(outcomeOf(ev("a", { status: "pending" }))).toEqual({
      text: "Waiting for you: move to Interview? (under Needs you)",
      tone: "needs",
    });
    expect(outcomeOf(ev("a", { status: "needs_review" })).tone).toBe("needs");
    expect(outcomeOf(ev("a", { status: "noted", current_stage: "Applied" })).text).toBe(
      "On your Frontend Developer job · it stays in Applied",
    );
  });

  it("puts emails that changed nothing under other emails", () => {
    const alert = ev("b", { status: "skipped", skip_reason: "job_alert", saved_job_id: null });
    const recruiter = ev("c", { status: "contact", event_type: "recruiter", current_stage: "Interview" });
    // Says plainly whether it sits on one of your jobs (064).
    expect(outcomeOf(alert).text).toBe("A job alert · not on any of your jobs · nothing moved");
    expect(outcomeOf(recruiter).text).toBe(
      "A recruiter · on your Frontend Developer job, still in Interview · nothing moved",
    );
    const { main, other } = splitCheck([ev("a"), alert, recruiter]);
    expect(main.map((e) => e.id)).toEqual(["a"]);
    expect(other.map((e) => e.id)).toEqual(["b", "c"]);
  });
});

describe("checkSummary", () => {
  it("says what a check read, found and moved", () => {
    const c = run("r1", at(10), { found: 3, moved: 1 });
    expect(checkSummary(c, 3)).toBe("Read 120 emails · 3 about your jobs · moved 1 job by itself");
    expect(checkSummary(run("r2", at(10)), 0)).toBe("Read 120 emails · nothing new about your jobs");
    expect(checkSummary(run("r3", at(10), { state: "running", read_count: 40 }), 0)).toBe(
      "Checking now… 40 read so far",
    );
  });
});

describe("buildChecks", () => {
  it("lists every check newest first, even one that found nothing, each with its emails", () => {
    const today = run("today", at(10));
    const yesterday = run("yest", at(9));
    const groups: UpdatesGroup[] = [
      {
        key: "s:today",
        kind: "scan",
        scan: { id: "today", kind: "scan", started_at: at(10) },
        job: null,
        count: 2,
        events: [
          ev("old-email", { scan_run_id: "today", email_date: at(8) }),
          ev("new-email", { scan_run_id: "today", email_date: at(9, 20) }),
        ],
      },
      {
        key: "s:older",
        kind: "scan",
        scan: { id: "older", kind: "scan", started_at: at(5) },
        job: null,
        count: 1,
        events: [ev("o1", { scan_run_id: "older" })],
      },
      { key: "earlier", kind: "earlier", scan: null, job: null, count: 1, events: [ev("e1", { scan_run_id: null })] },
    ];
    const checks = buildChecks([today, yesterday], groups);
    expect(checks.map((c) => c.check?.id ?? "earlier")).toEqual(["today", "yest", "older", "earlier"]);
    expect(checks[0].events.map((e) => e.id)).toEqual(["new-email", "old-email"]);
    expect(checks[1].events).toEqual([]);
  });
});
