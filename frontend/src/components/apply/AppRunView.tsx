import { Link } from "react-router-dom";
import { ArrowLeft, CheckCircle2, ExternalLink, Hand, Loader2, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppFiles } from "@/components/apply/AppFiles";
import { AppFinalCheck } from "@/components/apply/AppFinalCheck";
import { AppNeeds } from "@/components/apply/AppNeeds";
import { AppStepReview } from "@/components/apply/AppBoxes";
import { ApplyLogBody } from "@/components/apply/ApplyLog";
import { useMarkSent, useNotSent, useStopApply } from "@/hooks/useApply";
import { useIsPhone } from "@/hooks/useIsPhone";
import { type ApplyRun, isOpenApply, statusLine } from "@/lib/apply";
import { APP_STEPS, appStage, appStep, fillingLine, receiptOf } from "@/lib/applyForMe";
import { cn } from "@/lib/utils";

function Card({ title, children, tone }: { title: string; children: React.ReactNode; tone?: "you" | "done" | "warn" }) {
  return (
    <section
      className={cn(
        "space-y-3 rounded-lg border p-4",
        tone === "you" && "border-primary/50 bg-primary/5",
        tone === "done" && "border-done/40 bg-done-soft",
        tone === "warn" && "border-needs/50 bg-needs-soft",
      )}
    >
      <h2 className="text-base font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Stepper({ run }: { run: ApplyRun }) {
  const at = APP_STEPS.findIndex((s) => s.key === appStep(run));
  const sent = run.status === "sent";
  return (
    <ol className="grid grid-cols-4 gap-1.5" aria-label="Steps">
      {APP_STEPS.map((s, i) => {
        const done = i < at || (sent && i === at);
        const now = i === at && !sent;
        return (
          <li key={s.key} aria-current={now ? "step" : undefined} className="space-y-1">
            <span className={cn("block h-1.5 rounded-full bg-muted", done && "bg-done", now && "bg-primary")} />
            <span className={cn("block truncate text-xs", now ? "font-medium" : "text-muted-foreground")}>{s.label}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** "Open the application": Job Catcher takes it from there. */
function OpenApplication({ run, again = false }: { run: ApplyRun; again?: boolean }) {
  if (!run.apply_url) return <p className="text-sm text-destructive">This job has no application link. Add one on the job's page.</p>;
  return (
    <Button asChild variant={again ? "outline" : "default"} size={again ? "sm" : "lg"} className={cn("gap-1.5", !again && "w-full")}>
      <a href={run.apply_url} target="_blank" rel="noopener noreferrer">
        <ExternalLink className="h-4 w-4" aria-hidden />
        {again ? "Open the application again" : "Open the application"}
      </a>
    </Button>
  );
}

function DidItGo({ run }: { run: ApplyRun }) {
  const sent = useMarkSent();
  const notSent = useNotSent();
  if (!run.ask_if_sent) return null;
  return (
    <Card title="Did it go through?" tone="you">
      <p className="text-sm">You pressed Submit, but no "thank you for applying" page was seen. Check the site (or the company's email).</p>
      <div className="flex flex-wrap gap-2">
        <Button className="gap-1.5" disabled={sent.isPending} onClick={() => sent.mutate(run.id)}>
          <CheckCircle2 className="h-4 w-4" aria-hidden /> It was sent
        </Button>
        <Button variant="outline" disabled={notSent.isPending} onClick={() => notSent.mutate(run.id)}>
          It wasn't: back to the final check
        </Button>
      </div>
      {(sent.isError || notSent.isError) && <p className="text-sm text-destructive">Couldn't save that. Try again.</p>}
    </Card>
  );
}

/** Step 4: the receipt. */
export function Receipt({ run }: { run: ApplyRun }) {
  const r = receiptOf(run);
  if (!r) return null;
  const when = r.at
    ? new Date(r.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
    : null;
  return (
    <Card title={r.words ? "Sent, confirmed" : "Sent"} tone="done">
      <dl className="grid gap-1 text-sm sm:grid-cols-[8rem_1fr]">
        {when && (
          <>
            <dt className="text-muted-foreground">When</dt>
            <dd>{when}</dd>
          </>
        )}
        <dt className="text-muted-foreground">The site said</dt>
        <dd className="break-words">{r.words ? `“${r.words}”` : "Nothing seen. You said it went through."}</dd>
      </dl>
      <p className="text-sm">Your job is in Applied. The photos stay 30 days; the answers stay with the job.</p>
      <Button asChild variant="outline" size="sm">
        <Link to={`/jobs/${run.job.listing_id}`}>Go to the job</Link>
      </Button>
    </Card>
  );
}

/**
 * Apply for me (spec 045), the run screen: your files → Job Catcher fills
 * each step (needs you, look over each step) → the final check → sent, with
 * a receipt. The part waiting for the user comes first and is framed.
 */
export function AppRunView({ run, reconnecting }: { run: ApplyRun; reconnecting?: boolean }) {
  const phone = useIsPhone();
  const stop = useStopApply();
  const stage = appStage(run);
  const open = isOpenApply(run);
  const job = [run.job.title, run.job.company].filter(Boolean).join(" at ");
  const waiting = ["files", "needs", "review", "final"].includes(stage) || !!run.ask_if_sent;
  const opened = !!run.files?.ok_at;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4">
      <Link
        to={`/jobs/${run.job.listing_id}`}
        // On a phone the top bar has the way back.
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground max-md:hidden"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden /> Back to the job
      </Link>

      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight">Apply for me</h1>
          <p className="truncate text-sm text-muted-foreground">{job}</p>
          <p className="mt-1 flex items-center gap-1.5 text-sm font-medium" aria-live="polite">
            {open && !waiting && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
            {open && waiting && <Hand className="h-3.5 w-3.5 text-primary" aria-hidden />}
            {run.status === "sent" && <CheckCircle2 className="h-4 w-4 text-done" aria-hidden />}
            {statusLine(run)}
          </p>
        </div>
        {open && !run.ask_if_sent && (
          <Button
            variant="outline"
            size="sm"
            className="shrink-0 gap-1.5"
            disabled={stop.isPending}
            onClick={() => {
              if (window.confirm("Stop this application? Job Catcher stops filling, and nothing is sent.")) stop.mutate(run.id);
            }}
          >
            <Square className="h-3.5 w-3.5" aria-hidden /> Stop
          </Button>
        )}
      </header>
      {stop.isError && <p className="text-sm text-destructive">Couldn't stop it. Try again.</p>}
      {reconnecting && (
        <p className="text-xs text-muted-foreground" role="status">
          Reconnecting…
        </p>
      )}

      <Stepper run={run} />

      {phone && open && opened && (
        <p className="rounded-md bg-muted px-3 py-2 text-sm">
          Job Catcher fills it on your computer, in Chrome. Answer and check each step here or there.
        </p>
      )}

      {stage === "files" && (
        <Card title="1. Your files" tone="you">
          <AppFiles run={run} />
        </Card>
      )}

      {stage === "filling" && (
        <Card title="2. Filling" tone={run.pages.length ? undefined : "you"}>
          <p className="flex items-start gap-2 text-sm" aria-live="polite">
            {run.pages.length > 0 && <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin" aria-hidden />}
            {fillingLine(run)}
          </p>
          {!run.pages.length ? (
            <>
              <OpenApplication run={run} />
              <p className="text-xs text-muted-foreground">
                Keep Job Catcher on in Chrome. It fills every step and stops before anything is sent.
              </p>
            </>
          ) : (
            <OpenApplication run={run} again />
          )}
        </Card>
      )}

      {stage === "needs" && (
        <Card title="Needs you" tone="you">
          <AppNeeds run={run} />
        </Card>
      )}

      {stage === "review" && (
        <Card title={`Look over ${run.paused_title || "this step"}`} tone="you">
          <AppStepReview run={run} />
        </Card>
      )}

      {stage === "final" && (
        <Card title="3. Final check" tone="you">
          <AppFinalCheck run={run} />
        </Card>
      )}

      {stage === "submitting" &&
        (run.ask_if_sent ? (
          <DidItGo run={run} />
        ) : (
          <Card title="Press Submit on the site" tone="you">
            <p className="text-sm">
              The site's Submit button is unlocked for one press. Press it yourself; when the "thank you" page shows,
              this moves to Sent by itself.
            </p>
            <OpenApplication run={run} again />
          </Card>
        ))}

      <Receipt run={run} />

      {stage === "ended" && (
        <Card title={run.status === "stopped" ? "Stopped" : "Not sent"} tone="warn">
          <p className="text-sm">Nothing more is filled. To try again, press Apply for me on the job.</p>
          <Button asChild variant="outline" size="sm">
            <Link to={`/jobs/${run.job.listing_id}`}>Go to the job</Link>
          </Button>
        </Card>
      )}

      {run.pages.length > 0 && <ApplyLogBody run={run} title="What's filled so far" collapsed={open} />}
    </div>
  );
}
