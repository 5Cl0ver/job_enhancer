/**
 * "Where it's been" (spec 070 A): a job's stage moves, newest first, as a
 * short vertical timeline. Each step says when (dateTimeText), from → to,
 * and what moved it ("You", "An email", "Job Catcher", "Apply for me"…).
 * The newest 5, with "Show all".
 */
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useStageHistory } from "@/hooks/useSavedJobs";
import { dateTimeText } from "@/lib/inboxChecks";
import { cn } from "@/lib/utils";
import type { StageChange, StageSource } from "@/types/api";

/** The newest steps shown before "Show all". */
export const SHOWN_STEPS = 5;

/** What moved the job, in a word or two. */
export const CAUSE: Record<StageSource, string> = {
  you: "You",
  email: "An email",
  job_catcher: "Job Catcher",
  apply_for_me: "Apply for me",
  assistant: "The assistant",
  sync: "A job site's list",
  undo: "Undo",
  bot: "A bot",
};

/** The step's move: "Interested → Applied", or "Saved in Interested". */
export function stepMove(step: StageChange): string {
  if (step.from_name === null)
    return step.to_name ? `Saved in ${step.to_name}` : "Saved";
  return `${step.from_name} → ${step.to_name ?? "No stage"}`;
}

/** When and why: "Today, 3:14 PM · An email: “Next steps”". */
export function stepWhy(step: StageChange, now?: Date): string {
  const cause = CAUSE[step.source] ?? "";
  const why =
    step.source === "email" && step.detail
      ? `${cause}: “${step.detail}”`
      : cause;
  return [dateTimeText(step.at, now), why].filter(Boolean).join(" · ");
}

export function StageHistory({
  savedJobId,
  titleClassName,
}: {
  savedJobId: string;
  /** The heading's look, to match the page it's on. */
  titleClassName?: string;
}) {
  const { data, isLoading, isError } = useStageHistory(savedJobId);
  const [all, setAll] = useState(false);
  const steps = Array.isArray(data) ? data : [];
  const shown = all ? steps : steps.slice(0, SHOWN_STEPS);

  return (
    <section aria-label="Where it's been" className="flex flex-col gap-2.5">
      <h3 className={cn("text-sm font-semibold", titleClassName)}>
        Where it&apos;s been
      </h3>
      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : isError ? (
        <p className="text-sm text-muted-foreground">
          Couldn&apos;t load where it&apos;s been.
        </p>
      ) : steps.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No moves yet. Each move from now on shows here.
        </p>
      ) : (
        <>
          <ol className="ml-1 flex flex-col gap-3 border-l border-divider pl-4 text-sm">
            {shown.map((step, i) => (
              <li key={step.id} className="relative" title={step.sentence}>
                <span
                  aria-hidden
                  className={cn(
                    "absolute -left-[21px] top-1.5 h-2 w-2 rounded-full",
                    i === 0 ? "bg-foreground" : "bg-input",
                  )}
                />
                <p className="break-words font-medium">{stepMove(step)}</p>
                <p className="break-words text-muted-foreground">
                  {stepWhy(step)}
                </p>
              </li>
            ))}
          </ol>
          {steps.length > SHOWN_STEPS && (
            <Button
              variant="ghost"
              size="sm"
              className="self-start"
              aria-expanded={all}
              onClick={() => setAll((v) => !v)}
            >
              {all ? "Show fewer" : `Show all ${steps.length}`}
            </Button>
          )}
        </>
      )}
    </section>
  );
}
