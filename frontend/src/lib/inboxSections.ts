/**
 * The Inbox (spec 051 US2, 061 US8): what needs you first, then what the app
 * already did, then everything else. Each update reads as one sentence about
 * a job, with one main and one quiet action. Pure, so the words and the
 * grouping are tested alone (tests/lib/inboxSections.test.ts).
 *
 * The sections are computed from the same New updates the server sends
 * (/v1/email/updates); nothing new is stored.
 */
import type { DetectedEvent } from "@/hooks/useEmailAccount";
import { rowState, rowStatus, sharedCompany, type RowState } from "@/lib/emailUpdates";

export type InboxSection = "needs" | "done" | "other";

/** Which section an update goes under. */
export function inboxSection(ev: Pick<DetectedEvent, "status">): InboxSection {
  switch (rowState(ev)) {
    case "question":
    case "unsure":
    case "waiting":
    case "noted":
      return "needs";
    case "moved":
    case "handled":
      return "done";
    default:
      return "other";
  }
}

/** Questions first, then clear updates waiting for a tap, then jobs the app
 * couldn't place, then new emails on your jobs; newest first within each. */
const NEEDS_ORDER: RowState[] = ["question", "waiting", "unsure", "noted"];

const when = (ev: Pick<DetectedEvent, "email_date" | "created_at">) => ev.email_date ?? ev.created_at;
const newestFirst = (a: DetectedEvent, b: DetectedEvent) => when(b).localeCompare(when(a));

export interface InboxGroups {
  needs: DetectedEvent[];
  done: DetectedEvent[];
  other: DetectedEvent[];
}

export function inboxSections(events: DetectedEvent[]): InboxGroups {
  const out: InboxGroups = { needs: [], done: [], other: [] };
  for (const ev of events) out[inboxSection(ev)].push(ev);
  out.needs.sort(
    (a, b) => NEEDS_ORDER.indexOf(rowState(a)) - NEEDS_ORDER.indexOf(rowState(b)) || newestFirst(a, b),
  );
  out.done.sort(newestFirst);
  out.other.sort(newestFirst);
  return out;
}

/** "Talent team at Orion" from "Talent team at Orion <jobs@orion.example>". */
export function senderName(from: string | null | undefined): string | null {
  if (!from) return null;
  const name = from.replace(/<[^>]*>/g, "").replace(/["']/g, "").trim();
  if (name && !name.includes("@")) return name;
  const addr = (from.match(/<([^>]+)>/)?.[1] ?? from).trim();
  const domain = addr.split("@")[1];
  return domain ? domain.split(".").slice(-2, -1)[0] || domain : null;
}

/** Who the update is from: the company, else the sender. */
export function whoOf(ev: DetectedEvent): string {
  return ev.company || sharedCompany(ev.candidates) || senderName(ev.from_addr) || "A company";
}

/** What the email said, as "They …" (the company is named above it). */
export function saidOf(ev: Pick<DetectedEvent, "event_type">): string {
  switch (ev.event_type) {
    case "interview":
      return "They want to schedule an interview.";
    case "assessment":
      return "They sent you an assessment.";
    case "offer":
      return "They made you an offer.";
    case "rejected":
      return "They decided not to go ahead.";
    case "applied":
      return "They got your application.";
    case "recruiter":
      return "A recruiter wrote to you.";
    case "action":
      return "They need more from you: your application isn't finished.";
    default:
      return "They wrote about your application.";
  }
}

/** The question or result after what was said, for this row's state. */
export function askOf(ev: DetectedEvent): string {
  const target = ev.target_stage;
  switch (rowState(ev)) {
    case "question":
      return "Which job is it?";
    case "unsure":
      return "It isn't one of your saved jobs yet. Which job is it?";
    case "waiting":
      if (ev.stage_missing) return `Your “${target}” stage no longer exists, so it can't move.`;
      if (!target) return "Put this update on the job?";
      if (ev.current_stage === target) return `This job is already in ${target}.`;
      return `Move this job to ${target}?`;
    case "noted":
      return ev.current_stage ? `It's on this job, which stays in ${ev.current_stage}.` : "It's on this job.";
    case "moved":
      return target ? `Moved this job to ${target} for you.` : "Put on this job for you.";
    case "handled":
      return ev.status === "applied" && target ? `You moved this job to ${target}.` : "Done.";
    default:
      return `${rowStatus(ev)}.`;
  }
}

/** The whole row in one sentence (read out, and for the job's own page). */
export function inboxSentence(ev: DetectedEvent): string {
  const job = ev.title ? ` · ${ev.title}` : "";
  return `${whoOf(ev)}${job}: ${saidOf(ev)} ${askOf(ev)}`;
}

/** The main button's words for a clear update waiting for a tap. */
export function mainLabel(ev: DetectedEvent): string {
  if (!ev.target_stage) return "Apply update";
  if (ev.current_stage === ev.target_stage) return "Got it";
  return `Move to ${ev.target_stage}`;
}

/** The job's short name for a result line: "Platform Engineer". */
export const jobName = (ev: Pick<DetectedEvent, "title" | "company">): string =>
  ev.title || ev.company || "the job";

const clockOf = (d: Date) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** "9:14 AM" today, "yesterday 4:02 PM", else "Dec 5". */
export function checkedText(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const ago = Math.round((day(now) - day(d)) / 86_400_000);
  if (ago <= 0) return clockOf(d);
  if (ago === 1) return `yesterday ${clockOf(d)}`;
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

/** A row's time: "8:02 AM" today, "Yesterday", "Mon" this week, else "Dec 5". */
export function rowWhen(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const ago = Math.round((day(now) - day(d)) / 86_400_000);
  if (ago <= 0) return clockOf(d);
  if (ago === 1) return "Yesterday";
  if (ago < 7) return d.toLocaleDateString([], { weekday: "short" });
  return d.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}
