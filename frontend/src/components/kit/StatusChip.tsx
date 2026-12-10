/**
 * A small rounded label (spec 061 kit) whose colour means something: done,
 * needs you, a problem, info, Smart boost, new. Or a job's stage, coloured
 * the one way stages are coloured everywhere (lib/stageStyle.ts).
 */
import { stageTone } from "@/lib/stageStyle";
import { cn } from "@/lib/utils";

export type Meaning = "done" | "needs" | "problem" | "info" | "boost" | "new" | "neutral";

export const MEANING_CHIP: Record<Meaning, string> = {
  done: "bg-done-soft text-done",
  needs: "bg-needs-soft text-needs",
  problem: "bg-problem-soft text-problem",
  info: "bg-info-soft text-info",
  boost: "bg-boost-soft text-boost",
  new: "bg-new text-new-foreground",
  neutral: "bg-secondary text-muted-foreground",
};

export function StatusChip({
  tone,
  stage,
  className,
  children,
}: {
  tone?: Meaning;
  /** A stage name ("Applied", "Final interview"): coloured by what it means. */
  stage?: string | null;
  className?: string;
  children?: React.ReactNode;
}) {
  const look = stage !== undefined ? stageTone(stage).chip : MEANING_CHIP[tone ?? "neutral"];
  return (
    <span
      className={cn(
        "inline-flex h-6.5 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[13px] font-medium",
        look,
        className,
      )}
    >
      {children ?? stage}
    </span>
  );
}
