/**
 * "Where this came from", on a saved job's page and pop-up: how it got into My
 * Jobs, which collection it is in, and the way back to its source: the Scout
 * search that found it (with Claude's reasons) or the email it was made from.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { Folder } from "lucide-react";
import { EmailViewer } from "@/components/email/EmailViewer";
import { OriginLabel } from "@/components/jobs/OriginLabel";
import { Button } from "@/components/ui/button";
import { useMoveJob } from "@/hooks/useMoveJob";
import { useCollections, useJobSource } from "@/hooks/useSavedJobs";
import { folderLink, originOf, runLink } from "@/lib/origin";
import { sourceLabel } from "@/lib/scout";
import type { SavedJob } from "@/types/api";

function day(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function WhereFrom({ savedJob }: { savedJob: SavedJob }) {
  const { data: source } = useJobSource(savedJob.id);
  const [emailOpen, setEmailOpen] = useState(false);
  const origin = originOf(savedJob);
  const scout = source?.scout ?? null;
  const email = source?.email ?? null;
  const folder = source?.collection ?? null;
  const { data: collections = [] } = useCollections();
  const moveJob = useMoveJob();
  const [moveTo, setMoveTo] = useState("");
  const here = folder?.id ?? savedJob.collection_id ?? null;
  const elsewhere = collections.filter((c) => c.id !== here);
  // Nothing to say about a job the app can't place that sits in no collection
  // and has nowhere to move to.
  if (!origin && !folder && !scout && elsewhere.length === 0) return null;

  const found = !!(origin || scout || email);
  return (
    <section aria-label="Where this came from" className="space-y-3 text-sm">
      {found && (
        <div className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">How you found it</h3>
          <div className="space-y-2 rounded-xl border p-3">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <OriginLabel savedJob={savedJob} className="text-sm font-medium text-foreground" />
              <span className="text-muted-foreground">
                {!origin ? "Saved " : scout ? `on ${sourceLabel(scout.source)} · ` : "· "}
                {day(scout?.found_at ?? savedJob.created_at)}
              </span>
            </div>
            {scout && (scout.why_fit || scout.gaps) && <Reasons why={scout.why_fit} gaps={scout.gaps} />}
            {(scout || email) && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                {scout && (
                  <Link
                    to={runLink(scout.run_id)}
                    className="inline-flex items-center font-medium text-primary underline-offset-2 hover:underline pointer-coarse:min-h-11"
                  >
                    See the search that found it
                  </Link>
                )}
                {email && (
                  <Button variant="outline" size="sm" onClick={() => setEmailOpen(true)}>
                    View the email
                  </Button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {(folder || elsewhere.length > 0) && (
        // Which folder, and the way to move it without dragging: phones,
        // keyboards (spec 043). Picking only chooses; Move does it.
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2" aria-label="Folder">
          <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Folder</span>
          {folder ? (
            <Link
              to={folderLink(folder.id)}
              className="inline-flex min-w-0 items-center gap-1.5 underline-offset-2 hover:underline pointer-coarse:min-h-11"
            >
              <Folder className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="truncate">
                In <span className="font-medium text-foreground">{folder.name}</span>
              </span>
            </Link>
          ) : (
            <span className="text-muted-foreground">In no folder</span>
          )}
          {elsewhere.length > 0 && (
            <form
              className="flex items-center gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                const to = elsewhere.find((c) => c.id === moveTo);
                if (!to) return;
                moveJob({ id: savedJob.id, collection_id: here }, to);
                setMoveTo("");
              }}
            >
              <select
                aria-label="Move to folder"
                className="h-8 max-w-[12rem] rounded-md border bg-background px-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring pointer-coarse:h-11"
                value={moveTo}
                onChange={(e) => setMoveTo(e.target.value)}
              >
                <option value="">Move to…</option>
                {elsewhere.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <Button type="submit" variant="outline" size="sm" disabled={!moveTo} className="pointer-coarse:h-11">
                Move
              </Button>
            </form>
          )}
        </div>
      )}

      {email && (
        <EmailViewer
          eventId={emailOpen ? email.event_id : null}
          mailLink={email.mail_link}
          searchLink={email.mail_search_link}
          onClose={() => setEmailOpen(false)}
        />
      )}
    </section>
  );
}

/** Why it fits and its gaps: two short lines, the rest one tap away. */
function Reasons({ why, gaps }: { why?: string | null; gaps?: string | null }) {
  const [all, setAll] = useState(false);
  const long = (why?.length ?? 0) + (gaps?.length ?? 0) > 220;
  const clamp = long && !all ? "line-clamp-2" : "";
  return (
    <div className="space-y-1">
      {why && (
        <p className={clamp}>
          <span className="font-medium">Why it fits · </span>
          <span className="text-muted-foreground">{why}</span>
        </p>
      )}
      {gaps && (
        <p className={clamp}>
          <span className="font-medium">Gaps · </span>
          <span className="text-muted-foreground">{gaps}</span>
        </p>
      )}
      {long && (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll((v) => !v)}
          className="min-h-9 text-sm font-medium text-primary underline-offset-2 hover:underline"
        >
          {all ? "Show less" : "Read all of it"}
        </button>
      )}
    </div>
  );
}
