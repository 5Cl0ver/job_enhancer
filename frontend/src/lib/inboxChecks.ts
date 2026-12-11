/**
 * The Inbox by email check (spec 062): every check the app ran, under its own
 * date and time ("Today, 9:14 AM · Read 120 emails · moved 1 job"), and under
 * it each email it found with when the email came and exactly what happened to
 * its job ("Moved by itself: Applied → Interview"). Pure, so the words are
 * tested alone (tests/lib/inboxChecks.test.ts).
 */
import type { DetectedEvent, ScanRun, UpdatesGroup } from "@/hooks/useEmailAccount";
import { rowState } from "@/lib/emailUpdates";

const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const clock = (d: Date) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** A date and a time, always both: "Today, 9:14 AM", "Yesterday, 4:02 PM",
 * "Tue, Dec 9, 4:02 PM" this week, "Nov 28, 4:02 PM", "Nov 28, 2025, 4:02 PM". */
export function dateTimeText(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  const ago = Math.round((dayStart(now) - dayStart(d)) / 86_400_000);
  if (ago === 0) return `Today, ${clock(d)}`;
  if (ago === 1) return `Yesterday, ${clock(d)}`;
  if (ago > 1 && ago < 7)
    return `${d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}, ${clock(d)}`;
  return `${d.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  })}, ${clock(d)}`;
}

/** One check as the Inbox shows it: from the checks list, or (for an older
 * check) only from the updates it found. */
export interface CheckInfo {
  id: string;
  /** "forwarded": the emails you forwarded to the app (spec 070), one group
   * whose started_at is when the newest came. */
  kind: "scan" | "look_back" | "forwarded";
  started_at: string;
  state?: ScanRun["state"] | null;
  finished_at?: string | null;
  read_count?: number;
  found?: number;
  moved?: number;
}

export interface Check {
  /** null: emails found before checks were kept. */
  check: CheckInfo | null;
  events: DetectedEvent[];
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** "Email check", "Looked further back" or "Forwarded". */
export function checkKind(c: CheckInfo): string {
  if (c.kind === "forwarded") return "Forwarded";
  return c.kind === "look_back" ? "Looked further back" : "Email check";
}

/** The id of the one group of forwarded emails (spec 070). */
export const FORWARDED_ID = "forwarded";

/** Under a check's time: "Read 120 emails · 3 about your jobs · moved 1 job". */
export function checkSummary(c: CheckInfo, shown: number): string {
  if (c.kind === "forwarded")
    return `${plural(c.found ?? shown, "email")} you forwarded · last received ${dateTimeText(c.started_at)}`;
  if (c.state === "queued" || c.state === "running") return `Checking now… ${c.read_count ?? 0} read so far`;
  const parts: string[] = [];
  if (c.read_count) parts.push(`Read ${plural(c.read_count, "email")}`);
  const found = Math.max(c.found ?? 0, shown);
  parts.push(found ? `${found} about your jobs` : "nothing new about your jobs");
  if (c.moved) parts.push(`moved ${plural(c.moved, "job")} by itself`);
  if (c.state === "stopped" || c.state === "failed") parts.push("stopped early");
  return parts.join(" · ");
}

/** Every check, newest first, each with the emails it found (newest email
 * first). Checks that found nothing are still listed: you can see they ran. */
export function buildChecks(runs: ScanRun[], groups: UpdatesGroup[]): Check[] {
  const byId = new Map<string, Check>();
  for (const r of runs) byId.set(r.id, { check: { ...r }, events: [] });
  const earlier: DetectedEvent[] = [];
  const forwarded: DetectedEvent[] = [];
  const seen = new Set<string>();
  for (const g of groups) {
    for (const ev of g.events) {
      if (seen.has(ev.id)) continue;
      seen.add(ev.id);
      if (ev.source === "forward" || g.kind === "forwarded") {
        forwarded.push(ev);
        continue;
      }
      const id = ev.scan_run_id ?? g.scan?.id ?? null;
      if (!id) {
        earlier.push(ev);
        continue;
      }
      let c = byId.get(id);
      if (!c) {
        const info: CheckInfo = g.scan && g.scan.id === id ? { ...g.scan } : { id, kind: "scan", started_at: ev.created_at };
        c = { check: info, events: [] };
        byId.set(id, c);
      }
      c.events.push(ev);
    }
  }
  const at = (ev: DetectedEvent) => ev.email_date ?? ev.created_at;
  if (forwarded.length) {
    // Placed among the checks by when the newest forwarded email came in.
    const newest = forwarded.map((e) => e.created_at).sort().at(-1)!;
    byId.set(FORWARDED_ID, {
      check: { id: FORWARDED_ID, kind: "forwarded", started_at: newest, found: forwarded.length },
      events: forwarded,
    });
  }
  const out = [...byId.values()].sort((a, b) => b.check!.started_at.localeCompare(a.check!.started_at));
  if (earlier.length) out.push({ check: null, events: earlier });
  for (const c of out) c.events.sort((a, b) => at(b).localeCompare(at(a)));
  return out;
}

/** "Help Desk Analyst" (the job's title), for "on your … job". */
const jobOf = (ev: DetectedEvent) => ev.title || ev.company || "saved";

export type OutcomeTone = "moved" | "needs" | "kept" | "none";

/** What happened to an email's job, in one line, and how it reads. */
export function outcomeOf(ev: DetectedEvent): { text: string; tone: OutcomeTone } {
  const to = ev.target_stage;
  const from = ev.previous_stage;
  const path = to ? (from && from !== to ? `${from} → ${to}` : `to ${to}`) : null;
  const now =
    ev.current_stage && to && ev.current_stage !== to ? ` · now in ${ev.current_stage}` : "";
  switch (rowState(ev)) {
    case "moved":
      return {
        text: path ? `Moved by itself: ${path}${now}` : "Put on this job by itself",
        tone: "moved",
      };
    case "handled":
      if (ev.status === "applied")
        return { text: path ? `You moved it: ${path}${now}` : "You put it on this job", tone: "moved" };
      // Set aside, or a move you undid: say where the job is now, which is true for both.
      return {
        text: ev.current_stage ? `Set aside · the job is in ${ev.current_stage}` : "Set aside · no job moved",
        tone: "none",
      };
    case "question":
    case "unsure":
      return { text: "Not sure which job · waiting for you under Needs you", tone: "needs" };
    case "waiting":
      return {
        text: to ? `Waiting for you: move to ${to}? (under Needs you)` : "Waiting for you under Needs you",
        tone: "needs",
      };
    case "noted":
      if (ev.event_type === "action")
        return { text: "They need more from you · finish the application · no job moved", tone: "needs" };
      return {
        text: ev.current_stage
          ? `On your ${jobOf(ev)} job · it stays in ${ev.current_stage}`
          : `On your ${jobOf(ev)} job`,
        tone: "kept",
      };
    default: {
      // Say plainly whether it sits on one of your jobs (064).
      const what =
        ev.event_type === "recruiter"
          ? "A recruiter"
          : ev.skip_reason === "job_alert" || ev.skip_reason === "digest"
            ? "A job alert"
            : "An email";
      if (ev.saved_job_id)
        return {
          text: `${what} · on your ${jobOf(ev)} job${ev.current_stage ? `, still in ${ev.current_stage}` : ""} · nothing moved`,
          tone: "none",
        };
      return { text: `${what} · not on any of your jobs · nothing moved`, tone: "none" };
    }
  }
}

/** Updates that moved or need a job come first in a check; the rest (job
 * alerts, recruiters, set aside) fold under "other emails". */
export function splitCheck(events: DetectedEvent[]): { main: DetectedEvent[]; other: DetectedEvent[] } {
  const main: DetectedEvent[] = [];
  const other: DetectedEvent[] = [];
  for (const ev of events) (outcomeOf(ev).tone === "none" ? other : main).push(ev);
  return { main, other };
}
