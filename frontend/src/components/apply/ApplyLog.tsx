import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, FileText, Mail } from "lucide-react";
import { BoxRow, StepPhotos } from "@/components/apply/AppBoxes";
import { Pages } from "@/components/apply/Pages";
import { useApplyRun, useJobApplyRuns } from "@/hooks/useApply";
import { type ApplyRun, type ApplyRunShort, isOpenApply, sheetOf } from "@/lib/apply";
import { receiptOf, stepPhotos } from "@/lib/applyForMe";
import { cn } from "@/lib/utils";

/** The files a run used: Apply for me's OK'd files, or Claude's. */
function filesUsed(run: ApplyRun): { resume: string | null; letter: string | null } {
  if (run.driver === "app") {
    const f = run.files;
    return {
      resume: f?.resume?.filename ?? null,
      letter: f?.no_letter ? "No letter" : (f?.letter?.filename ?? null),
    };
  }
  return { resume: run.resume_file?.filename ?? null, letter: run.cover_letter?.filename ?? null };
}

/**
 * An application's log (spec 045): every step with its boxes, where each
 * answer came from and the step's photos, the files used, and the receipt.
 * Apply for me runs, and Claude's runs from their pages.
 */
export function ApplyLogBody({
  run,
  title = "Application log",
  collapsed = true,
}: {
  run: ApplyRun;
  title?: string;
  collapsed?: boolean;
}) {
  const [open, setOpen] = useState(!collapsed);
  const sheet = sheetOf(run);
  const files = filesUsed(run);
  const receipt = receiptOf(run);
  const app = run.driver === "app";
  return (
    <section className="rounded-lg border">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-11 w-full items-center justify-between gap-2 px-4 text-left text-sm font-medium"
      >
        <span>
          {title}
          <span className="ml-1.5 font-normal text-muted-foreground">
            {sheet.steps.length} step{sheet.steps.length === 1 ? "" : "s"}
          </span>
        </span>
        <ChevronDown className={cn("h-4 w-4 shrink-0 transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <div className="space-y-4 border-t px-4 py-3">
          {receipt && (
            <p className="text-sm">
              Sent{" "}
              {receipt.at &&
                new Date(receipt.at).toLocaleString(undefined, {
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                  hour: "numeric",
                  minute: "2-digit",
                })}
              {receipt.words ? `. The site said: “${receipt.words}”` : "."}
            </p>
          )}
          {(files.resume || files.letter) && (
            <ul className="space-y-1 text-sm">
              <li className="flex items-center gap-2">
                <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 truncate">{files.resume ?? "No résumé"}</span>
              </li>
              <li className="flex items-center gap-2">
                <Mail className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 truncate">{files.letter ?? "No letter"}</span>
              </li>
            </ul>
          )}
          {sheet.steps.map((step) => (
            <div key={step.key} className="space-y-2">
              <h3 className="text-sm font-semibold">
                {step.n}. {step.title || "Step"}
              </h3>
              {app && <StepPhotos ids={stepPhotos(run, step.key)} title={step.title || `Step ${step.n}`} />}
              {step.rows.length ? (
                <ul className="divide-y">
                  {step.rows.map((row, i) => (
                    <BoxRow key={i} row={row} chip={app} />
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted-foreground">No boxes on this step.</p>
              )}
            </div>
          ))}
          {!app && run.pages.some((p) => p.photo_ids.length) && <Pages pages={run.pages} photosOnly />}
          {!sheet.steps.length && <p className="text-sm text-muted-foreground">Nothing was filled yet.</p>}
        </div>
      )}
    </section>
  );
}

function LogFor({ id }: { id: string }) {
  const { data: run, isError } = useApplyRun(id);
  if (isError) return <p className="text-sm text-muted-foreground">Couldn't load the application log. Try again later.</p>;
  if (!run) return null;
  return <ApplyLogBody run={run} />;
}

/** The newest application that got somewhere: sent first, else the newest ended one. */
export function logRun(runs: ApplyRunShort[]): ApplyRunShort | undefined {
  return runs.find((r) => r.status === "sent") ?? runs.find((r) => !isOpenApply(r) && r.status !== "stopped");
}

/** On a job's page (app + phone): the application log of its newest sent run. */
export function ApplyLog({ savedJobId }: { savedJobId: string }) {
  const { data: runs = [] } = useJobApplyRuns(savedJobId);
  const run = logRun(runs);
  if (!run) return null;
  return (
    <div className="space-y-1">
      <LogFor id={run.id} />
      <Link to={`/apply/${run.id}`} className="text-xs text-muted-foreground underline-offset-2 hover:underline">
        Open the whole application
      </Link>
    </div>
  );
}
