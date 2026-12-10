/**
 * Today (spec 061, US2), pure: where each saved job stands in four plain
 * buckets, the stage counts, the jobs that moved last, the sentence an email
 * update becomes in Needs you, and the greeting's one line. Unit-tested in
 * tests/lib/today061.test.ts.
 */
import { serverDate, serverTime } from "@/lib/dates";
import { dateTimeText } from "@/lib/inboxChecks";
import type { SavedJob } from "@/types/api";

export type Bucket = "saved" | "applied" | "interviewing" | "offer" | "closed";

/** The four buckets Today counts, in the order a job moves through them. */
export const BUCKETS = ["saved", "applied", "interviewing", "offer"] as const;
export type CountedBucket = (typeof BUCKETS)[number];

export const BUCKET_LABEL: Record<CountedBucket, string> = {
  saved: "Saved",
  applied: "Applied",
  interviewing: "Interviewing",
  offer: "Offers",
};

// The same words lib/stageStyle reads, so a custom stage ("Final interview",
// "Coding challenge") lands where its colour says it is.
const CLOSED = /reject|declin|withdraw|ghost|closed|not moving|no longer/i;
const OFFER = /offer|hired|accepted/i;
const TALKING = /interview|screen|phone|take[-\s]?home|assessment|assignment|coding|challenge|onsite|on-site|final|technical/i;
const APPLYING = /applying|in progress|to apply/i;
// Whole words only: "Apply later" and "Reapply" are still before applying.
const APPLIED = /\b(applied|submitted|under review)\b/i;

/** Where a job stands, from its stage's name (and whether it was applied to). */
export function stageBucket(stageName: string | null | undefined, appliedAt?: string | null): Bucket {
  const n = stageName ?? "";
  if (CLOSED.test(n)) return "closed";
  if (OFFER.test(n)) return "offer";
  if (TALKING.test(n)) return "interviewing";
  if (APPLYING.test(n)) return appliedAt ? "applied" : "saved";
  if (APPLIED.test(n) || appliedAt) return "applied";
  return "saved";
}

/** Applied or further on (Interview, Offer, closed): never offered "I
 * applied" again, and Apply treats it as applied. `stages` gives the names. */
export function hasApplied(
  sj: Pick<SavedJob, "pipeline_stage_id" | "applied_at"> | null | undefined,
  stages: { id: string; name: string }[] | undefined,
): boolean {
  if (!sj) return false;
  const name = sj.pipeline_stage_id ? stages?.find((s) => s.id === sj.pipeline_stage_id)?.name : null;
  return stageBucket(name, sj.applied_at) !== "saved";
}

/** A stage still before Applied that says an application is under way. */
export function isApplyingStage(stageName: string | null | undefined): boolean {
  return APPLYING.test(stageName ?? "");
}

/** How many open jobs sit in each bucket (archived and closed ones don't count). */
export function stageCounts(
  jobs: Pick<SavedJob, "pipeline_stage_id" | "applied_at" | "is_archived">[],
  stageNames: Map<string, string>,
): Record<CountedBucket, number> {
  const out: Record<CountedBucket, number> = { saved: 0, applied: 0, interviewing: 0, offer: 0 };
  for (const j of jobs) {
    if (j.is_archived) continue;
    const b = stageBucket(j.pipeline_stage_id ? stageNames.get(j.pipeline_stage_id) : null, j.applied_at);
    if (b !== "closed") out[b] += 1;
  }
  return out;
}

/** The tile Today marks: the furthest bucket with a job in it (an offer
 * before interviews, interviews before applications), or none at all. */
export function furthestBucket(counts: Record<CountedBucket, number>): CountedBucket | null {
  for (const b of [...BUCKETS].reverse()) if (counts[b] > 0) return b;
  return null;
}

// A job's first stage is set as it's saved: only a later change is a move.
const MOVED_AFTER_SAVE_MS = 60_000;

/** The jobs that moved last, newest first (not ones only just saved). */
export function recentlyMoved<
  T extends Pick<SavedJob, "is_archived" | "last_stage_change" | "created_at">,
>(jobs: T[], limit = 4): T[] {
  return jobs
    .filter(
      (j) =>
        !j.is_archived &&
        serverTime(j.last_stage_change) - serverTime(j.created_at) > MOVED_AFTER_SAVE_MS,
    )
    .sort((a, b) => (serverTime(b.last_stage_change) || 0) - (serverTime(a.last_stage_change) || 0))
    .slice(0, limit);
}

/** Next to apply (spec 065): the newest saved jobs not applied to yet, the
 * freshest postings first among those saved the same day. */
export function readyToApply<
  T extends Pick<SavedJob, "is_archived" | "pipeline_stage_id" | "applied_at" | "created_at">,
>(jobs: T[], stageNames: Map<string, string>, limit = 5): T[] {
  return jobs
    .filter(
      (j) =>
        !j.is_archived &&
        stageBucket(j.pipeline_stage_id ? stageNames.get(j.pipeline_stage_id) : null, j.applied_at) === "saved",
    )
    .sort((a, b) => (serverTime(b.created_at) || 0) - (serverTime(a.created_at) || 0))
    .slice(0, limit);
}

/** How old a posting is, as a nudge: "Posted today", "Posted 3 days ago";
 * fresh (3 days or less) postings get answered first. */
export function postedAge(
  iso: string | null | undefined,
  now = new Date(),
): { text: string; fresh: boolean } | null {
  const d = serverDate(iso);
  if (!d) return null;
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.max(0, Math.round((start(now) - start(d)) / 86_400_000));
  const text = days === 0 ? "Posted today" : days === 1 ? "Posted yesterday" : `Posted ${days} days ago`;
  return { text, fresh: days <= 3 };
}

/** "Today", "Yesterday", "Mon" within the week, else "Dec 2". */
export function shortDay(iso: string | null | undefined, now = new Date()): string {
  const d = serverDate(iso);
  if (!d) return "";
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(now) - start(d)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return d.toLocaleDateString(undefined, { weekday: "short" });
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** What an email update says, as one Needs-you sentence. */
export function emailSentence(
  ev: {
    event_type: string;
    company?: string | null;
    title?: string | null;
    target_stage: string | null;
    email_date?: string | null;
    created_at?: string;
  },
  now: Date = new Date(),
): { title: string; detail: string } {
  const who = ev.company?.trim() || "A company";
  const said: Record<string, string> = {
    interview: `${who} invited you to interview`,
    assessment: `${who} sent you an assessment`,
    offer: `${who} made you an offer`,
    rejected: `${who} decided not to go ahead`,
    applied: `${who} got your application`,
    recruiter: `A recruiter wrote about ${who}`,
    action: `${who} needs more from you`,
  };
  const job = ev.title?.trim() || "One of your jobs";
  // Always when: "email came Tue, Dec 8, 12:01 PM" (spec 065).
  const when = ev.email_date
    ? ` · email came ${dateTimeText(ev.email_date, now)}`
    : ev.created_at
      ? ` · found ${dateTimeText(ev.created_at, now)}`
      : "";
  return {
    title: said[ev.event_type] ?? `News from ${who}`,
    detail: ev.target_stage ? `${job}${when}. Move it to ${ev.target_stage}?` : `${job}${when}.`,
  };
}

/** "3 things need you. 12 new jobs since yesterday." */
export function greetingLine(needing: number, newJobs: number): string {
  const first =
    needing <= 0 ? "Nothing needs you right now." : `${needing} ${needing === 1 ? "thing needs" : "things need"} you.`;
  if (newJobs <= 0) return first;
  return `${first} ${newJobs} new ${newJobs === 1 ? "job" : "jobs"} since yesterday.`;
}

export function greeting(hour: number): string {
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}
