/**
 * A saved job's steps in one line (spec 067): "Saved Tue, Dec 8, 9:02 AM ·
 * Applied Tue, Dec 8, 3:14 PM · In Interview since Today, 10:05 AM". Each
 * step once: "In Applied since" isn't said when it's the day you applied.
 */
import type { SavedJob } from "@/types/api";
import { dateTimeText } from "@/lib/inboxChecks";

type Steps = Pick<SavedJob, "created_at" | "applied_at" | "last_stage_change">;

const sameMinute = (a: string, b: string) =>
  Math.abs(new Date(a).getTime() - new Date(b).getTime()) < 60_000;

export function stageFacts(stage: string | null, job: Steps, now: Date = new Date()): string {
  const parts = [`Saved ${dateTimeText(job.created_at, now)}`];
  if (job.applied_at) parts.push(`Applied ${dateTimeText(job.applied_at, now)}`);
  const moved = !sameMinute(job.last_stage_change, job.created_at);
  const sameAsApplied = !!job.applied_at && sameMinute(job.last_stage_change, job.applied_at);
  if (stage && moved && !sameAsApplied) parts.push(`In ${stage} since ${dateTimeText(job.last_stage_change, now)}`);
  return parts.join(" · ");
}
