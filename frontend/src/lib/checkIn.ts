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

/** Today's one line about the bots (spec 049): "Your bots found 14 · 3 great". */
export function findsLine(counts: { new: number; great: number } | undefined): string | null {
  if (!counts || counts.new <= 0) return null;
  return counts.great > 0
    ? `Your bots found ${counts.new} · ${counts.great} great`
    : `Your bots found ${counts.new}`;
}
