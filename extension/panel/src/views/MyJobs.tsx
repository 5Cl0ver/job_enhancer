// "My Jobs": the saved jobs, newest first. A tap on a job opens its details
// (the whole title, company and place, Open posting, Open in app); Mark
// applied has a few seconds of Undo before it's sent (spec 050).
import * as React from "react";
import { CheckCircle2, ChevronDown, ExternalLink, RotateCw, Search, Undo2 } from "lucide-react";
import { Alert, Badge, Button, Input, Muted, SectionTitle, Spinner } from "@/ui";
import { appUrl, send } from "@/lib/chrome";
import { myJobsUrl } from "@/lib/nav";
import { cn } from "@/lib/utils";
import { usePanel } from "@/lib/store";
import type { SavedJob } from "@/lib/context";

const SHOWN = 50;
/** How long Mark applied can be taken back before it's sent. */
export const UNDO_MS = 5000;

export function MyJobs() {
  const { saved, reloadSaved } = usePanel();
  const [q, setQ] = React.useState("");
  const [retrying, setRetrying] = React.useState(false);

  const needle = q.trim().toLowerCase();
  const jobs = needle
    ? saved.jobs.filter((j) => `${j.title} ${j.company} ${j.location}`.toLowerCase().includes(needle))
    : saved.jobs;

  async function retry() {
    setRetrying(true);
    await reloadSaved();
    setRetrying(false);
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between">
        <SectionTitle>
          My Jobs{" "}
          {saved.loaded && (
            <span className="font-normal text-muted-foreground" data-testid="jobs-count">
              ({needle ? `${jobs.length} of ${saved.jobs.length}` : saved.jobs.length})
            </span>
          )}
        </SectionTitle>
        <Button variant="link" size="sm" onClick={() => chrome.tabs.create({ url: myJobsUrl(appUrl()) })}>
          Open in the app
        </Button>
      </div>

      {saved.error && (
        <Alert tone="error">
          {saved.error}
          {saved.loaded ? " Showing the last list." : ""}{" "}
          <Button variant="link" size="sm" className="text-xs" onClick={retry} busy={retrying}>
            {!retrying && <RotateCw className="size-3!" />}Retry
          </Button>
        </Alert>
      )}

      {!saved.loaded && !saved.error && <Spinner label="Loading your jobs…" />}

      {saved.loaded && saved.jobs.length > 0 && (
        <div className="relative">
          <Search className="pointer-events-none absolute top-3.5 left-2.5 size-4 text-muted-foreground" aria-hidden />
          <Input aria-label="Search my jobs" placeholder="Search title or company" className="pl-8" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      )}

      {saved.loaded && saved.jobs.length === 0 && (
        <Muted className="py-8 text-center">No saved jobs yet. Open a posting and press Save this job.</Muted>
      )}

      {saved.loaded && saved.jobs.length > 0 && jobs.length === 0 && (
        <Muted className="py-4 text-center">No jobs match “{q}”.</Muted>
      )}

      <ul className="flex flex-col divide-y rounded-xl bg-card ring-1 ring-foreground/10 empty:hidden">
        {jobs.slice(0, SHOWN).map((j) => (
          <JobRow key={j.id} job={j} />
        ))}
      </ul>
      {jobs.length > SHOWN && <Muted className="text-center">Showing {SHOWN} of {jobs.length}. Search to find the rest.</Muted>}
    </div>
  );
}

function JobRow({ job }: { job: SavedJob }) {
  const { reloadSaved } = usePanel();
  const [open, setOpen] = React.useState(false);
  // "Applied" shown at once; sent after UNDO_MS unless Undo is pressed.
  const [pending, setPending] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const details = React.useId();

  const commit = React.useCallback(async () => {
    timer.current = null;
    setBusy(true);
    const r = (await send({ type: "markApplied", job: { id: job.id, title: job.title, company: job.company } })) as { ok?: boolean; matched?: boolean } | null;
    if (!r?.ok || r.matched === false) setError("Couldn't mark it applied. Try again.");
    await reloadSaved();
    setPending(false);
    setBusy(false);
  }, [job.id, job.title, job.company, reloadSaved]);

  // The panel closing mid-Undo still sends it: the user did press it.
  React.useEffect(() => {
    const flush = () => {
      if (!timer.current) return;
      clearTimeout(timer.current);
      timer.current = null;
      void send({ type: "markApplied", job: { id: job.id, title: job.title, company: job.company } });
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [job.id, job.title, job.company]);

  function markApplied() {
    setError("");
    setPending(true);
    timer.current = setTimeout(() => void commit(), UNDO_MS);
  }

  function undo() {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setPending(false);
  }

  const where = [job.company, job.location].filter(Boolean).join(" · ");
  const base = appUrl();
  const openTab = (url: string) => chrome.tabs.create({ url }).catch(() => {});
  const applied = job.applied || pending;

  return (
    <li className="flex flex-col px-3 py-1.5">
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={details}
          onClick={() => setOpen((v) => !v)}
          className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="min-w-0 flex-1">
            <span className={cn("block font-medium", open ? "break-words" : "truncate")}>{job.title || "Untitled"}</span>
            {where && <span className={cn("block text-xs text-muted-foreground", open ? "break-words" : "truncate")}>{where}</span>}
          </span>
          <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
        </button>
        {applied ? (
          <Badge variant="success">
            <CheckCircle2 aria-hidden /> Applied
          </Badge>
        ) : (
          <Button variant="outline" size="sm" onClick={markApplied} title="Move this job to Applied" aria-label={`Mark ${job.title} applied`}>
            Mark applied
          </Button>
        )}
      </div>
      {pending && (
        <div className="flex items-center justify-end gap-2 text-xs text-muted-foreground" role="status">
          {busy ? "Marking it applied…" : "Marked applied."}
          {!busy && (
            <Button variant="ghost" size="sm" onClick={undo} aria-label={`Undo marking ${job.title} applied`}>
              <Undo2 />
              Undo
            </Button>
          )}
        </div>
      )}
      {error && <p className="pb-1 text-xs text-destructive">{error}</p>}
      {open && (
        <div id={details} className="flex flex-wrap gap-2 pt-1 pb-1.5">
          {job.url && (
            <Button variant="outline" size="sm" onClick={() => openTab(job.url)} aria-label={`Open the posting for ${job.title}`}>
              <ExternalLink />
              Open posting
            </Button>
          )}
          {base && job.job_listing_id && (
            <Button variant="outline" size="sm" onClick={() => openTab(`${base}/jobs/${encodeURIComponent(job.job_listing_id)}`)} aria-label={`Open ${job.title} in the app`}>
              <ExternalLink />
              Open in app
            </Button>
          )}
        </div>
      )}
    </li>
  );
}
