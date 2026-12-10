/** The Inbox's sections and words (spec 051 US2). Invented companies only. */
import { describe, expect, it } from "vitest";
import type { DetectedEvent } from "@/hooks/useEmailAccount";
import {
  askOf,
  checkedText,
  inboxSection,
  inboxSections,
  inboxSentence,
  mainLabel,
  senderName,
} from "@/lib/inboxSections";

const ev = (id: string, extra: Partial<DetectedEvent> = {}): DetectedEvent =>
  ({
    id,
    saved_job_id: "sj1",
    job_listing_id: "l1",
    event_type: "interview",
    target_stage: "Interview",
    from_addr: "Northwind Labs <jobs@northwind.example>",
    subject: "Next steps",
    status: "pending",
    company: "Northwind Labs",
    title: "Frontend Developer",
    current_stage: "Applied",
    email_date: "2026-12-07T08:00:00Z",
    created_at: "2026-12-07T09:00:00Z",
    mail_link: null,
    ...extra,
  }) as DetectedEvent;

describe("inboxSection", () => {
  it("puts what needs an answer under Needs you", () => {
    for (const status of ["pending", "needs_review", "unsaved", "noted"] as const)
      expect(inboxSection({ status })).toBe("needs");
  });
  it("puts what the app already did under Done for you", () => {
    expect(inboxSection({ status: "auto_applied" })).toBe("done");
  });
  it("puts recruiters, unclear and looked-at emails under Other", () => {
    for (const status of ["contact", "hidden", "skipped"] as const) expect(inboxSection({ status })).toBe("other");
  });
});

describe("inboxSections", () => {
  it("orders Needs you: questions, then waiting, then unplaced, then notes; newest first", () => {
    const out = inboxSections([
      ev("noted", { status: "noted" }),
      ev("old", { email_date: "2026-12-01T08:00:00Z" }),
      ev("unsaved", { status: "unsaved" }),
      ev("new", { email_date: "2026-12-08T08:00:00Z" }),
      ev("q", { status: "needs_review" }),
      ev("moved", { status: "auto_applied" }),
      ev("recruiter", { status: "contact" }),
    ]);
    expect(out.needs.map((e) => e.id)).toEqual(["q", "new", "old", "unsaved", "noted"]);
    expect(out.done.map((e) => e.id)).toEqual(["moved"]);
    expect(out.other.map((e) => e.id)).toEqual(["recruiter"]);
  });
});

describe("one sentence per update", () => {
  it("names the company, the job and the change", () => {
    expect(inboxSentence(ev("a"))).toBe(
      "Northwind Labs · Frontend Developer: They want to schedule an interview. Move this job to Interview?",
    );
    expect(mainLabel(ev("a"))).toBe("Move to Interview");
  });
  it("says Got it when the job is already there", () => {
    const e = ev("a", { current_stage: "Interview" });
    expect(askOf(e)).toBe("This job is already in Interview.");
    expect(mainLabel(e)).toBe("Got it");
  });
  it("asks which job when the app isn't sure", () => {
    expect(askOf(ev("a", { status: "needs_review" }))).toBe("Which job is it?");
    expect(askOf(ev("a", { status: "unsaved" }))).toMatch(/Which job is it\?$/);
  });
  it("never says card, board or tracker", () => {
    const states = ["pending", "needs_review", "unsaved", "noted", "auto_applied", "contact", "skipped", "hidden"] as const;
    const types = ["interview", "assessment", "offer", "rejected", "applied", "recruiter", "unsure"] as const;
    for (const status of states)
      for (const event_type of types)
        expect(inboxSentence(ev("a", { status, event_type }))).not.toMatch(/\b(card|board|tracker)\b/i);
  });
  it("names the sender when there's no company", () => {
    expect(senderName("Talent team at Orion <talent@orion.example>")).toBe("Talent team at Orion");
    expect(senderName("noreply@mail.orion.example")).toBe("orion");
  });
});

describe("checkedText", () => {
  const now = new Date(2026, 11, 7, 15, 0);
  it("says the time today, yesterday, else the date", () => {
    expect(checkedText(new Date(2026, 11, 7, 9, 14).toISOString(), now)).toMatch(/9:14/);
    expect(checkedText(new Date(2026, 11, 6, 16, 2).toISOString(), now)).toMatch(/^yesterday 4:02/);
    expect(checkedText(new Date(2026, 11, 1, 9, 0).toISOString(), now)).toBe("Dec 1");
  });
});
