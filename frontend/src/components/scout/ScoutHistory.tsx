/**
 * Claude Scout → History: past runs, newest first. Open one to see every job it
 * reported and what happened to each. Above them, the local companies checked.
 */
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ChevronDown, ChevronRight } from "lucide-react";
import { RunFindings } from "@/components/scout/RunFindings";
import { RunReview, SavedNote } from "@/components/scout/RunReview";
import { ScoutCompanies } from "@/components/scout/ScoutCompanies";
import { useRun, useRuns, type ConfirmResult } from "@/hooks/useScout";
import { RunTip } from "@/components/scout/RunTip";
import { RunLog } from "@/components/scout/RunLog";
import { RunTitles } from "@/components/scout/RunTitles";
import { SuggestedTitles } from "@/components/scout/LastRun";
import {
  companiesLine,
  droppedLine,
  instructionsLine,
  linksLine,
  lookedAt,
  runSummary,
  type Run,
} from "@/lib/scout";
import { Skeleton } from "@/components/ui/skeleton";

export function ScoutHistory() {
  const { data: runs, isLoading, isError } = useRuns();
  // `?run=<id>` opens that run: the link a saved job uses to show its search.
  const [params] = useSearchParams();
  // Results shares the address ("run=all", "run=last"): only a run's id counts.
  const raw = params.get("run");
  const asked = raw && /^[0-9a-f-]{36}$/i.test(raw) ? raw : null;
  const [openId, setOpenId] = useState<string | null>(asked);
  // The list holds the latest runs only; a linked run older than that is
  // fetched on its own and shown first.
  const older =
    asked && runs && !runs.some((r) => r.id === asked) ? asked : null;
  const { data: olderRun } = useRun(older);

  if (isLoading) return <Skeleton className="h-28" />;
  if (isError)
    return (
      <p className="text-sm text-destructive">Couldn't load past searches.</p>
    );
  if (!runs?.length)
    return (
      <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
        No runs yet. Every run of your bots and of Claude's searches shows here.
      </p>
    );

  return (
    <div className="space-y-3">
      <ScoutCompanies />
      <ul className="divide-y rounded-lg border">
        {olderRun && (
          <RunRow
            key={olderRun.id}
            run={olderRun}
            open={openId === olderRun.id}
            onToggle={() =>
              setOpenId(openId === olderRun.id ? null : olderRun.id)
            }
          />
        )}
        {runs.map((run) => (
          <RunRow
            key={run.id}
            run={run}
            open={openId === run.id}
            onToggle={() => setOpenId(openId === run.id ? null : run.id)}
          />
        ))}
      </ul>
    </div>
  );
}

function RunRow({
  run,
  open,
  onToggle,
}: {
  run: Run;
  open: boolean;
  onToggle: () => void;
}) {
  const { data: full, isLoading } = useRun(open ? run.id : null);
  const [saved, setSaved] = useState<ConfirmResult | null>(null);
  const why = lookedAt(full ?? run);
  const checked = companiesLine((full ?? run).looked_at);
  const when = new Date(run.created_at).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  const Icon = open ? ChevronDown : ChevronRight;

  return (
    <li>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-start gap-2 p-3 text-left hover:bg-muted/50"
      >
        <Icon
          className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"
          aria-hidden
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{run.name}</span>
          <span className="block text-sm text-muted-foreground">
            {when} · {runSummary(run)}
          </span>
        </span>
      </button>
      {open && (
        <div className="space-y-2 px-3 pb-3">
          {run.note && (
            <p className="text-sm">
              <span className="font-medium">Claude's note: </span>
              {run.note}
            </p>
          )}
          {/* Why it came back short, in numbers that add up. */}
          {why && <p className="text-sm text-muted-foreground">{why}</p>}
          {linksLine(full ?? run) && (
            <p className="text-sm text-muted-foreground">{linksLine(full ?? run)}</p>
          )}
          {droppedLine(full ?? run) && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              {droppedLine(full ?? run)}
            </p>
          )}
          {why && (full ?? run).tip && <RunTip tip={(full ?? run).tip!} />}
          {checked && (
            <p className="text-sm text-muted-foreground">{checked}</p>
          )}
          {full?.broad && <RunTitles run={full} />}
          {!!full?.widened?.length && (
            <p className="text-xs text-muted-foreground">
              Few results, so Scout widened{" "}
              {full.widened
                .map((w) => `${w.title} to ${w.days} days`)
                .join(", ")}
              .
            </p>
          )}
          {!!full?.suggested_titles?.length && <SuggestedTitles run={full} />}
          {instructionsLine((full ?? run).instructions) && (
            <p className="text-xs text-muted-foreground">
              {instructionsLine((full ?? run).instructions)}
            </p>
          )}
          <RunLog runId={run.id} />
          {saved && (
            <SavedNote result={saved} onDismiss={() => setSaved(null)} />
          )}
          {isLoading && <Skeleton className="h-16" />}
          {full && full.findings.length === 0 && (
            <p className="text-sm text-muted-foreground">No jobs reported.</p>
          )}
          {full &&
            full.findings.length > 0 &&
            (full.needs_review ? (
              <RunReview run={full} onSaved={setSaved} />
            ) : (
              <RunFindings findings={full.findings} />
            ))}
        </div>
      )}
    </li>
  );
}
