/**
 * The daily check-in's follow-ups (spec 048 B), pure: the saved jobs whose
 * page says "Follow up now" (one rule for both, spec 066), longest waiting
 * first.
 */
import { waitingSince } from "@/lib/nextAction";
import { stageBucket } from "@/lib/today";
import type { SavedJob } from "@/types/api";

export const DEFAULT_FOLLOW_UP_DAYS = 7;

export interface FollowUp {
  job: SavedJob;
  label: string;
}

export function followUpsDue(
  jobs: SavedJob[],
  stageNames: Map<string, string>,
  followUpDays: number,
  limit = 3,
  now = Date.now(),
): FollowUp[] {
  // The same rule as the job page's line: due once it says "Follow up now".
  return jobs
    .filter((sj) => !sj.is_archived)
    .map((sj) => ({
      job: sj,
      days: followUpDue(sj, sj.pipeline_stage_id ? (stageNames.get(sj.pipeline_stage_id) ?? null) : null, followUpDays, now),
    }))
    .filter((x): x is { job: SavedJob; days: number } => x.days !== null)
    .sort((a, b) => b.days - a.days)
    .slice(0, limit)
    .map((x) => ({ job: x.job, label: `No reply in ${x.days}d — follow up` }));
}

const DAY_MS = 86_400_000;

/** Whole days waiting for news since applying (from the later of the last
 * move and the last email), or null when there's nothing to wait for:
 * before applying, in an interview, with an offer, or once it's over. */
function daysWaiting(
  sj: Pick<SavedJob, "applied_at" | "last_stage_change" | "emailed_at">,
  stageName: string | null,
  now: number,
): number | null {
  if (stageBucket(stageName, sj.applied_at) !== "applied") return null;
  return Math.max(0, Math.floor((now - waitingSince(sj)) / DAY_MS));
}

/** Days waiting when a follow-up is due now, else null. */
function followUpDue(
  sj: Pick<SavedJob, "applied_at" | "last_stage_change" | "emailed_at">,
  stageName: string | null,
  followUpDays: number,
  now: number,
): number | null {
  const since = daysWaiting(sj, stageName, now);
  return since !== null && since >= followUpDays ? since : null;
}

/**
 * The job page's follow-up line (spec 049 F): once you've applied, when to
 * follow up if there's no news ("Follow up in 5 days", "Follow up now (9
 * days, no news)"). Nothing before applying, in an interview, or once it's
 * over. `followUpDays` is Me › Account's setting.
 */
export function followUpLine(
  sj: Pick<SavedJob, "applied_at" | "last_stage_change"> & Partial<Pick<SavedJob, "emailed_at">>,
  stageName: string | null,
  followUpDays: number,
  now = Date.now(),
): string | null {
  const since = daysWaiting({ emailed_at: null, ...sj }, stageName, now);
  if (since === null) return null;
  const left = followUpDays - since;
  if (left > 0) return `Follow up in ${left} ${left === 1 ? "day" : "days"} if there's no news`;
  return `Follow up now (${since} ${since === 1 ? "day" : "days"}, no news)`;
}

/** Today's one line about found jobs (spec 050): "14 found jobs to look at",
 * the same count and words as Needs you and the Results list it opens. */
export function findsLine(counts: { to_review?: number } | undefined): string | null {
  const n = counts?.to_review ?? 0;
  if (n <= 0) return null;
  return `${n} found ${n === 1 ? "job" : "jobs"} to look at`;
}
