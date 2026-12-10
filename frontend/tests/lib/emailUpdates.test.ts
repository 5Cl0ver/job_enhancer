import { describe, it, expect } from "vitest";
import {
  categoryOf,
  collapseRepeats,
  group,
  question,
  reason,
  scanLine,
  sentence,
} from "@/lib/emailUpdates";
import type { DetectedEvent, ScanRun } from "@/hooks/useEmailAccount";
import { readableError } from "@/lib/api";

// Fictional events — only the fields the helpers read.
function ev(o: Partial<DetectedEvent> = {}): DetectedEvent {
  return {
    id: Math.random().toString(36).slice(2),
    saved_job_id: "s1",
    job_listing_id: null,
    event_type: "rejected",
    target_stage: "Rejected",
    from_addr: "Talent <talent@acme.example>",
    subject: "Your application",
    status: "pending",
    mail_link: null,
    created_at: "2026-11-01T10:00:00Z",
    ...o,
  };
}

describe("sentence", () => {
  it("says what happened in plain words", () => {
    const base = { company: "Acme", title: "Support Engineer" };
    expect(sentence(ev(base))).toBe("Acme rejected your Support Engineer application.");
    expect(sentence(ev({ ...base, event_type: "interview" }))).toBe(
      "Acme invited you to interview for Support Engineer.",
    );
    expect(sentence(ev({ ...base, event_type: "offer" }))).toBe(
      "Acme made you an offer for Support Engineer.",
    );
    expect(sentence(ev({ ...base, event_type: "assessment" }))).toBe(
      "Acme sent you an assessment for Support Engineer.",
    );
    expect(sentence(ev({ ...base, event_type: "applied" }))).toBe(
      "Acme received your Support Engineer application.",
    );
  });

  it("never shows a technical label when names are missing", () => {
    const s = sentence(ev({ company: null, title: null, event_type: "unsure" }));
    expect(s).not.toMatch(/unsure|needs_review|several_roles/);
    expect(sentence(ev({ company: null, title: null }))).toBe(
      "A company rejected your application.",
    );
  });
});

describe("question", () => {
  it("names the shared company and asks which job", () => {
    const q = question(
      ev({
        status: "needs_review",
        saved_job_id: null,
        candidates: [
          { company: "Acme", title: "Backend", job_listing_id: null, saved_job_id: "a" },
          { company: "Acme", title: "Frontend", job_listing_id: null, saved_job_id: "b" },
        ],
      }),
    );
    expect(q).toBe("Acme rejected one of your applications. Which job was it?");
  });
});

describe("group", () => {
  it("orders important updates and separates confirmations, questions, hidden", () => {
    const g = group([
      ev({ event_type: "rejected" }),
      ev({ event_type: "applied", target_stage: "Applied" }),
      ev({ event_type: "interview", target_stage: "Interview" }),
      ev({ status: "needs_review", event_type: "offer", saved_job_id: null }),
      ev({ status: "hidden", event_type: "unsure", target_stage: null }),
      ev({ status: "needs_review", event_type: "applied" }), // older row: hidden
    ]);
    expect(g.important.map((e) => e.event_type)).toEqual(["interview", "rejected"]);
    expect(g.confirmations).toHaveLength(1);
    expect(g.questions.map((e) => e.event_type)).toEqual(["offer"]);
    expect(g.hidden).toHaveLength(2);
  });

  it("keeps cards the scan moved by itself apart, so each can be undone", () => {
    const g = group([
      ev({ status: "auto_applied", event_type: "rejected" }),
      ev({ status: "auto_applied", event_type: "interview", target_stage: "Interview" }),
      ev({ event_type: "rejected" }),
    ]);
    expect(g.moved).toHaveLength(2);
    expect(g.important).toHaveLength(1);
    expect(categoryOf(ev({ status: "auto_applied" }))).toBe("moved");
  });

  it("trusts the server's category when it sends one", () => {
    expect(categoryOf(ev({ category: "hidden" }))).toBe("hidden");
  });
});

describe("collapseRepeats", () => {
  it("shows one line per job and update type, newest first", () => {
    const lines = collapseRepeats([
      ev({ id: "n", saved_job_id: "j1", created_at: "2026-11-03T00:00:00Z" }),
      ev({ id: "o", saved_job_id: "j1", created_at: "2026-11-01T00:00:00Z" }),
      ev({ id: "x", saved_job_id: "j2" }),
      ev({ id: "i", saved_job_id: "j1", event_type: "interview" }),
    ]);
    expect(lines.map((l) => [l.lead.id, l.repeats.map((r) => r.id)])).toEqual([
      ["n", ["o"]],
      ["x", []],
      ["i", []],
    ]);
  });

  it("never merges items without a job", () => {
    const lines = collapseRepeats([ev({ saved_job_id: null }), ev({ saved_job_id: null })]);
    expect(lines).toHaveLength(2);
  });
});

describe("jobs you didn't save and recruiter messages", () => {
  const unsaved = (o: Partial<DetectedEvent> = {}) =>
    ev({ status: "unsaved", saved_job_id: null, company: "Vellacor", title: "Data Engineer", ...o });

  it("gets its own sections, apart from updates that move cards", () => {
    const g = group([
      unsaved(),
      ev({ status: "contact", event_type: "recruiter", target_stage: null }),
      ev({ event_type: "interview", target_stage: "Interview" }),
    ]);
    expect(g.unsaved).toHaveLength(1);
    expect(g.contacts).toHaveLength(1);
    expect(g.important.map((e) => e.event_type)).toEqual(["interview"]);
  });

  it("says what happened, using the names read from the email", () => {
    expect(sentence(unsaved())).toBe("Vellacor rejected your Data Engineer application.");
    expect(
      sentence(ev({ status: "contact", event_type: "recruiter", company: "Tidelock", title: null })),
    ).toBe("A recruiter from Tidelock reached out.");
  });

  it("groups repeats of the same unsaved job, but not different jobs", () => {
    const lines = collapseRepeats([
      unsaved({ id: "a" }),
      unsaved({ id: "b" }),
      unsaved({ id: "c", title: "Platform Engineer" }),
      unsaved({ id: "d", company: null }),
      unsaved({ id: "e", company: null }),
    ]);
    expect(lines.map((l) => [l.lead.id, l.repeats.map((r) => r.id)])).toEqual([
      ["a", ["b"]],
      ["c", []],
      ["d", []],
      ["e", []],
    ]);
  });
});

describe("reason", () => {
  it("explains evidence in plain words, only for details", () => {
    expect(reason(ev({ match_evidence: "company_title" }))).toBe(
      "The email names the company and the job title.",
    );
    expect(reason(ev({ match_evidence: null }))).toBeNull();
  });

  it("explains a hiring site's email that named only the company or the title", () => {
    expect(reason(ev({ match_evidence: "template_company" }))).toBe(
      "The hiring site's email names only the company, and this is your only job there.",
    );
    expect(reason(ev({ match_evidence: "template_title" }))).toBe(
      "The hiring site's email names only the job title, and this is your only job with that title.",
    );
  });
});

describe("scanLine", () => {
  const run = (o: Partial<ScanRun> = {}): ScanRun => ({
    id: "r1",
    kind: "scan",
    state: "running",
    started_at: "2026-12-07T09:00:00Z",
    heartbeat_at: "2026-12-07T09:00:30Z",
    finished_at: null,
    passes: 3,
    read_count: 340,
    found: 4,
    moved: 0,
    stop_reason: null,
    error_text: null,
    window_days: 45,
    paused: false,
    wait_until: null,
    ...o,
  });
  const at = () => "9:14";

  it("says nothing before the first check", () => {
    expect(scanLine(null, "yahoo")).toBeNull();
  });

  it("counts while it checks, and says when a restart pauses it", () => {
    expect(scanLine(run(), "yahoo", at)?.text).toBe(
      "Checking now… read 340 emails · 4 about your jobs so far",
    );
    expect(scanLine(run({ kind: "look_back" }), "yahoo", at)?.text).toBe(
      "Looking further back… read 340 emails · 4 about your jobs so far",
    );
    expect(scanLine(run({ state: "queued", paused: true }), "yahoo", at)).toEqual({
      text: "Paused: the app is restarting, it will carry on",
      tone: "paused",
    });
  });

  it("says when it finished and what it found", () => {
    const done = run({ state: "done", finished_at: "2026-12-07T09:14:00Z", found: 6 });
    expect(scanLine(done, "yahoo", at)?.text).toBe(
      "Checked 9:14 · read 340 emails · 6 about your jobs",
    );
    expect(scanLine({ ...done, found: 1, moved: 2 }, "yahoo", at)?.text).toBe(
      "Checked 9:14 · read 340 emails · 1 about your jobs · moved 2 jobs by itself",
    );
    expect(
      scanLine({ ...done, kind: "look_back", window_days: 30 }, "yahoo", at)?.text,
    ).toBe("Looked 30 days back 9:14 · read 340 emails · 6 about your jobs · no job moved");
  });

  it("names the wait the mail server asked for", () => {
    const limited = run({
      state: "stopped",
      stop_reason: "rate_limited",
      wait_until: "2026-12-07T10:05:00Z",
    });
    expect(scanLine(limited, "yahoo", () => "10:05")).toEqual({
      text: "Yahoo asked us to wait until 10:05",
      tone: "wait",
    });
    expect(
      scanLine({ ...limited, stop_reason: "connection_lost" }, "imap", () => "10:05")?.text,
    ).toBe("Couldn't reach Your mail server. Try again after 10:05");
    expect(
      scanLine(run({ state: "failed", stop_reason: "login_failed" }), "yahoo", at)?.tone,
    ).toBe("error");
  });
});

describe("readableError", () => {
  it("shows the server's sentence, not its JSON", () => {
    expect(readableError('{"detail":"This email is no longer in your mailbox."}')).toBe(
      "This email is no longer in your mailbox.",
    );
    expect(readableError("Bad gateway")).toBe("Bad gateway");
  });
});

describe("mailName / emailLabel", () => {
  it("names the mail site a link goes to", async () => {
    const { mailName } = await import("@/lib/emailUpdates");
    expect(mailName("https://mail.yahoo.com/d/folders/1/messages/abc")).toBe("Yahoo Mail");
    expect(mailName("https://mail.google.com/mail/u/0/#search/x")).toBe("Gmail");
    expect(mailName("https://mail.aol.com/d/search/keyword=x")).toBe("AOL Mail");
    expect(mailName("https://example.com/mail")).toBe("your mail");
  });

  it("labels an email on a card by what it is", async () => {
    const { emailLabel } = await import("@/lib/emailUpdates");
    expect(emailLabel("interview")).toBe("Interview email");
    expect(emailLabel("rejected")).toBe("Rejection email");
    expect(emailLabel("unsure")).toBe("Email");
  });
});

describe("whenText / emailWhen", () => {
  const now = new Date(2026, 10, 19, 15, 0); // Thu Nov 19 2026, 3:00 PM local

  it("says today and yesterday with the time", async () => {
    const { whenText } = await import("@/lib/emailUpdates");
    expect(whenText(new Date(2026, 10, 19, 9, 14).toISOString(), now)).toMatch(/^Today 9:14/);
    // 11:50 PM last night is yesterday, though it is less than 24 hours ago.
    expect(whenText(new Date(2026, 10, 18, 23, 50).toISOString(), now)).toMatch(
      /^Yesterday 11:50/,
    );
  });

  it("uses the weekday within a week, then the date", async () => {
    const { whenText } = await import("@/lib/emailUpdates");
    expect(whenText(new Date(2026, 10, 16, 8, 5).toISOString(), now)).toMatch(/^Mon 8:05/);
    expect(whenText(new Date(2026, 10, 2, 8, 5).toISOString(), now)).toBe("Nov 2");
    expect(whenText(new Date(2025, 11, 30, 8, 5).toISOString(), now)).toBe("Dec 30, 2025");
  });

  it("shows when the email arrived, or when it was found if that wasn't kept", async () => {
    const { emailWhen } = await import("@/lib/emailUpdates");
    const found = new Date(2026, 10, 19, 11, 29).toISOString();
    const sent = new Date(2026, 10, 18, 9, 14).toISOString();
    expect(emailWhen({ email_date: sent, created_at: found }, now)).toMatch(/^Yesterday 9:14/);
    expect(emailWhen({ email_date: null, created_at: found }, now)).toMatch(/^Found Today 11:29/);
  });
});

describe("Email updates as New / Done (spec 058 E2)", () => {
  const base = {
    id: "e1",
    event_type: "rejected",
    status: "pending",
    target_stage: "Rejected",
    current_stage: "Applied",
    company: "Vellacor",
    title: "Platform Engineer",
    subject: "Your application",
    created_at: "2026-12-07T09:15:00Z",
  } as unknown as DetectedEvent;

  it("names each row's kind, job, and what it waits for", async () => {
    const { rowTitle, rowStatus, rowState, splitOther } = await import("@/lib/emailUpdates");
    expect(rowTitle(base)).toBe("Rejection · Platform Engineer at Vellacor");
    expect(rowTitle({ ...base, company: null, title: null })).toBe("Rejection · Your application");
    expect(rowStatus(base)).toBe("Waiting: move to Rejected?");
    expect(rowStatus({ ...base, current_stage: "Rejected" })).toBe("Job already in Rejected");
    expect(rowStatus({ ...base, status: "auto_applied" })).toBe("Moved to Rejected");
    expect(rowState({ status: "contact" })).toBe("other");
    const { main, other } = splitOther([
      base,
      { ...base, status: "skipped" },
      { ...base, status: "hidden" },
    ]);
    expect([main.length, other.length]).toEqual([1, 2]);
  });

  it("titles groups and the job card line", async () => {
    const { groupTitle, cardEmailLine, updatesText } = await import("@/lib/emailUpdates");
    const none = { scan: null, job: null, count: 0, events: [] };
    expect(groupTitle({ key: "earlier", kind: "earlier", ...none })).toBe("Earlier");
    expect(
      groupTitle({
        ...none,
        key: "r",
        kind: "scan",
        scan: { id: "r", kind: "look_back", started_at: "2026-12-07T09:14:00" },
      }),
    ).toMatch(/^Look back · Dec 7, 9:14/);
    expect(updatesText(1)).toBe("1 update");
    const day = (iso: string) => iso.slice(5, 10);
    expect(
      cardEmailLine(
        {
          event_type: "rejected",
          email_date: "2026-12-06T10:00:00Z",
          created_at: "x",
          scan_started_at: "2026-12-07T09:00:00Z",
        },
        day,
      ),
    ).toBe("Rejection · 12-06 · Scan 12-07");
    expect(cardEmailLine({ event_type: "offer", created_at: "2026-12-05T00:00:00Z" }, day)).toBe(
      "Offer · 12-05",
    );
  });
});
