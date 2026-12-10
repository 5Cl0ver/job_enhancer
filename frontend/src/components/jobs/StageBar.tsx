/**
 * Where a saved job stands, as a bar (spec 061, US3): Saved → Applied →
 * Interview → Offer, from its real stage. While an application is under way
 * the second step reads "Applying" in amber; a job that ended (rejected,
 * withdrawn) shows its stage in red where it stopped. The stage picker sits
 * beside it, so any stage (custom ones too) is one tap away, with the
 * follow-up line under it.
 */
import { Link } from "react-router-dom";
import { StagePicker } from "@/components/jobs/StagePicker";
import { useJobApplyRuns } from "@/hooks/useApply";
import { useProfile } from "@/hooks/useProfile";
import { usePipelineStages } from "@/hooks/useTracker";
import { isOpenApply } from "@/lib/apply";
import { DEFAULT_FOLLOW_UP_DAYS, followUpLine } from "@/lib/checkIn";
import { localDay } from "@/lib/dates";
import { ME } from "@/lib/me";
import { isApplyingStage, stageBucket } from "@/lib/today";
import { cn } from "@/lib/utils";
import type { SavedJob } from "@/types/api";

const STEPS = ["Saved", "Applied", "Interview", "Offer"] as const;
const AT = { saved: 0, applied: 1, interviewing: 2, offer: 3 } as const;

export interface StageStep {
  label: string;
  state: "done" | "now" | "later";
  tone: "ink" | "needs" | "problem";
}

/** The four steps, pure: what each says and how it's drawn. */
export function stageSteps(
  job: Pick<SavedJob, "created_at" | "applied_at" | "last_stage_change">,
  stageName: string | null | undefined,
  applying: boolean,
): StageStep[] {
  const bucket = stageBucket(stageName, job.applied_at);
  const closed = bucket === "closed";
  const at = closed ? (job.applied_at ? 1 : 0) : AT[bucket];
  const busy = !closed && at === 0 && (applying || isApplyingStage(stageName));
  const now = busy ? 1 : at;
  const since = localDay(job.last_stage_change);
  return STEPS.map((name, i) => {
    const state = i < now ? "done" : i === now ? "now" : "later";
    // The stage's own name where it differs ("Phone Screen", "Rejected").
    const own = stageName && stageName !== name ? stageName : name;
    let label: string = name;
    if (i === 1 && busy) label = "Applying · now";
    else if (state === "now" && (i > 0 || closed)) label = `${own} · ${since}`;
    else if (i === 0) label = `Saved · ${localDay(job.created_at)}`;
    else if (i === 1 && job.applied_at) label = `Applied · ${localDay(job.applied_at)}`;
    const tone = state === "now" && busy ? "needs" : state === "now" && closed ? "problem" : "ink";
    return { label, state, tone };
  });
}

const BAR: Record<StageStep["tone"], string> = {
  ink: "bg-foreground",
  needs: "bg-needs",
  problem: "bg-problem",
};

export function StageBar({ savedJob }: { savedJob: SavedJob }) {
  const { data: stages = [] } = usePipelineStages();
  const { data: profile } = useProfile();
  const { data: runs = [] } = useJobApplyRuns(savedJob.id);
  const stage = stages.find((s) => s.id === savedJob.pipeline_stage_id);
  const steps = stageSteps(savedJob, stage?.name, runs.some(isOpenApply));
  const followUp = stage
    ? followUpLine(savedJob, stage.name, profile?.follow_up_days ?? DEFAULT_FOLLOW_UP_DAYS)
    : null;
  return (
    <section aria-label="Stage" className="flex flex-col gap-4 rounded-card border bg-card px-4 py-4 md:px-6 md:py-5">
      <div className="flex flex-wrap items-start gap-x-6 gap-y-4">
        <ol className="flex min-w-0 flex-[1_1_18rem] gap-1.5">
          {steps.map((s, i) => (
            <li
              key={i}
              aria-current={s.state === "now" ? "step" : undefined}
              className={cn(
                "flex min-w-0 flex-1 flex-col gap-2 text-[13px] md:text-sm",
                s.state === "now" ? "font-semibold text-foreground" : "text-quiet",
              )}
            >
              <span aria-hidden className={cn("h-1.5 rounded-full", s.state === "later" ? "bg-divider" : BAR[s.tone])} />
              <span className="break-words">{s.label}</span>
            </li>
          ))}
        </ol>
        <StagePicker savedJob={savedJob} className="shrink-0" />
      </div>
      {followUp && (
        <p className="text-sm text-muted-foreground">
          {followUp} ·{" "}
          <Link to={`${ME.account}#follow-up`} className="font-medium text-foreground underline-offset-4 hover:underline">
            change days
          </Link>
        </p>
      )}
    </section>
  );
}
