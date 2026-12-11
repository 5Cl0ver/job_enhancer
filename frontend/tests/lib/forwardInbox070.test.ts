/** Forward your job emails (spec 070): the words and the Forwarded group in
 * the Inbox. Every company, address and job here is invented. */
import { describe, expect, it } from "vitest";
import type { DetectedEvent, ScanRun, UpdatesGroup } from "@/hooks/useEmailAccount";
import { FORWARD_APPS, lastReceivedText, resultText } from "@/lib/forwardSteps";
import { buildChecks, checkKind, checkSummary } from "@/lib/inboxChecks";
import { foundText } from "@/lib/emailDays";
import { forwardValue } from "@/lib/meValues";

const at = (day: number, h = 9, m = 14) => new Date(2026, 11, day, h, m).toISOString();

const ev = (id: string, extra: Partial<DetectedEvent> = {}): DetectedEvent =>
  ({
    id,
    saved_job_id: "sj1",
    job_listing_id: "l1",
    event_type: "rejected",
    target_stage: "Rejected",
    from_addr: "Acme Corp Careers <careers@acmecorp.example>",
    subject: "Update on your application",
    status: "pending",
    email_date: at(1),
    created_at: at(10),
    mail_link: null,
    ...extra,
  }) as DetectedEvent;

const run = (id: string, started: string): ScanRun => ({
  id,
  kind: "scan",
  state: "done",
  started_at: started,
  heartbeat_at: null,
  finished_at: started,
  passes: 1,
  read_count: 40,
  found: 1,
  moved: 0,
  stop_reason: null,
  error_text: null,
  window_days: null,
  paused: false,
  wait_until: null,
});

describe("steps for each mail app", () => {
  it("covers Gmail, Outlook, Yahoo and Proton, each with forward by hand", () => {
    expect(FORWARD_APPS.map((a) => a.app)).toEqual(["gmail", "outlook", "yahoo", "proton", "other"]);
    for (const a of FORWARD_APPS) expect(a.byHand).toMatch(/Forward/);
    // Gmail asks for a code: the steps say it shows up in the app.
    expect(FORWARD_APPS[0].rule.join(" ")).toMatch(/code/);
    // An honest line where a rule needs a paid plan.
    expect(FORWARD_APPS.find((a) => a.app === "yahoo")!.note).toMatch(/Plus/);
  });
});

describe("last email received", () => {
  const when = () => "Today, 9:14 AM";
  it("says when and what became of it", () => {
    expect(lastReceivedText({ last_received_at: at(10), last_result: "update" }, when)).toBe(
      "Last email received: Today, 9:14 AM · it was about your jobs",
    );
    expect(lastReceivedText({ last_received_at: at(10), last_result: "nothing_new" }, when)).toMatch(
      /nothing about your jobs/,
    );
    expect(lastReceivedText({ last_received_at: null, last_result: null }, when)).toBe(
      "No email yet. Forward one job email to try it.",
    );
    expect(resultText("confirmation")).toMatch(/confirm/);
  });

  it("Me says forwarding and when the last email came", () => {
    const now = new Date(2026, 11, 10, 15, 0);
    expect(forwardValue({ last_received_at: null }, now)).toBe("Forwarding · no email yet");
    expect(forwardValue({ last_received_at: at(10) }, now)).toBe("Forwarding · last email today");
    expect(forwardValue({ last_received_at: at(8) }, now)).toMatch(/Forwarding · last email Dec 8/);
  });
});

describe("the Forwarded group", () => {
  it("puts forwarded emails in one group, placed by the newest one received", () => {
    const groups: UpdatesGroup[] = [
      { key: "r1", kind: "scan", scan: { id: "r1", kind: "scan", started_at: at(9) }, job: null, count: 1, events: [ev("imap1", { scan_run_id: "r1", created_at: at(9) })] },
      {
        key: "forwarded",
        kind: "forwarded",
        scan: null,
        job: null,
        count: 2,
        events: [ev("f1", { source: "forward", created_at: at(10, 8) }), ev("f2", { source: "forward", created_at: at(10, 11) })],
      },
    ];
    const checks = buildChecks([run("r1", at(9))], groups);
    expect(checks.map((c) => c.check?.id)).toEqual(["forwarded", "r1"]);
    const fwd = checks[0];
    expect(fwd.check!.kind).toBe("forwarded");
    expect(fwd.check!.started_at).toBe(at(10, 11));
    expect(checkKind(fwd.check!)).toBe("Forwarded");
    expect(checkSummary(fwd.check!, 2)).toMatch(/^2 emails you forwarded · last received /);
    expect(fwd.events.map((e) => e.id).sort()).toEqual(["f1", "f2"]);
    // The IMAP check keeps its own email.
    expect(checks[1].events.map((e) => e.id)).toEqual(["imap1"]);
  });

  it("says when a forwarded email was received", () => {
    expect(foundText(ev("f1", { source: "forward" }))).toMatch(/You forwarded it: received /);
    expect(foundText(ev("i1"))).toMatch(/Found by the app/);
  });
});

describe("the confirm link (070 review)", () => {
  it("is only Gmail's own confirm page", async () => {
    const { confirmLinkOk } = await import("@/lib/forwardSteps");
    expect(confirmLinkOk("https://mail-settings.google.com/mail/vf-invented")).toBe(true);
    expect(confirmLinkOk("https://mail.google.com/mail/u/0/vf-invented")).toBe(true);
    for (const bad of [
      "https://sites.google.com/view/invented",
      "https://script.google.com/macros/s/invented/exec",
      "https://www.google.com/url?q=https://phish.example",
      "https://google.com/url?q=https://phish.example",
      "http://mail-settings.google.com/mail/vf-invented",
      "https://mail-settings.google.com.phish.example/mail/vf-invented",
      "https://mail-settings.google.com/settings/other",
      "javascript:alert(1)",
    ])
      expect(confirmLinkOk(bad), bad).toBe(false);
  });
});
