/**
 * The daily check-in's follow-ups (spec 048 B), pure: the saved jobs whose
 * next step is "follow up" (lib/nextAction's own rule), longest waiting first.
 */
import { getNextAction } from "@/lib/nextAction";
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
): FollowUp[] {
  return jobs
    .filter((sj) => !sj.is_archived)
    .map((sj) => ({
      job: sj,
      next: getNextAction(sj, {
        followUpDays,
        stageName: sj.pipeline_stage_id ? (stageNames.get(sj.pipeline_stage_id) ?? null) : null,
      }),
    }))
    .filter((x) => !!x.next && /follow up/i.test(x.next.label))
    .sort((a, b) => Date.parse(a.job.last_stage_change) - Date.parse(b.job.last_stage_change))
    .slice(0, limit)
    .map((x) => ({ job: x.job, label: x.next!.label }));
}

const DAY_MS = 86_400_000;
const NO_FOLLOW_UP = /offer|hired|accepted|reject|declin|withdraw|ghost|no longer|not moving|closed|pass|interview|screen/i;
const APPLIED_STAGE = /applied|submitted|in\s*review|under\s*review/i;

/**
 * The job page's follow-up line (spec 049 F): once you've applied, when to
 * follow up if there's no news ("Follow up in 5 days", "Follow up now (9
 * days, no news)"). Nothing before applying, in an interview, or once it's
 * over. `followUpDays` is Me › Account's setting.
 */
export function followUpLine(
  sj: Pick<SavedJob, "applied_at" | "last_stage_change">,
  stageName: string | null,
  followUpDays: number,
  now = Date.now(),
): string | null {
  const stage = stageName ?? "";
  if (NO_FOLLOW_UP.test(stage)) return null;
  if (!sj.applied_at && !APPLIED_STAGE.test(stage)) return null;
  const since = Math.max(0, Math.floor((now - Date.parse(sj.last_stage_change)) / DAY_MS));
  const left = followUpDays - since;
  if (left > 0) return `Follow up in ${left} ${left === 1 ? "day" : "days"} if there's no news`;
  return `Follow up now (${since} ${since === 1 ? "day" : "days"}, no news)`;
}

/** Today's one line about the bots (spec 049): "Your bots found 14 · 3 great". */
export function findsLine(counts: { new: number; great: number } | undefined): string | null {
  if (!counts || counts.new <= 0) return null;
  return counts.great > 0
    ? `Your bots found ${counts.new} · ${counts.great} great`
    : `Your bots found ${counts.new}`;
}
