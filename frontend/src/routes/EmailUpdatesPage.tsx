/**
 * Email updates (spec 058 E2) — what your inbox says about your applications,
 * kept tidy.
 *
 * Two tabs: New (what you haven't cleared) and Done (cleared or handled in the
 * last 30 days, each with "Move back to New"). New is grouped by the email
 * check that found it ("Scan · Dec 7, 9:14 AM · 6 updates"): the newest check
 * open, the others folded, each with "Clear all"; emails from before checks
 * were kept sit under "Earlier". "By job" regroups them under your jobs.
 * Recruiter messages, unclear emails and job-looking ones not put on a job
 * fold into one "Other emails (n)" line per group and don't count. Clearing
 * never deletes anything and never moves a card. The New count here is the
 * one on the Inbox and My Jobs badges. The inbox itself (Check email, last
 * checked, auto-move) sits on top.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { CheckCircle2, ChevronDown, Loader2 } from "lucide-react";
import {
  useClearUpdates,
  mergePages,
  useEmailUpdates,
  type UpdatesGroup,
  type UpdatesGrouping,
  type UpdatesState,
} from "@/hooks/useEmailAccount";
import { groupTitle, splitOther, updatesText } from "@/lib/emailUpdates";
import { Button } from "@/components/ui/button";
import { InboxBar } from "@/components/settings/EmailConnectCard";
import { UpdateRow } from "@/components/email/UpdateRow";
import { ErrorState } from "@/components/common/ErrorState";
import { Skeleton } from "@/components/ui/skeleton";
import { InfoBubble } from "@/components/common/InfoBubble";
import { cn } from "@/lib/utils";

export default function EmailUpdatesPage() {
  const [state, setState] = useState<UpdatesState>("new");
  const [grouping, setGrouping] = useState<UpdatesGrouping>("scan");
  const { data, isLoading, isError, refetch, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useEmailUpdates(state, grouping);
  const pages = data?.pages ?? [];
  const groups = mergePages(pages);
  const newCount = pages[0]?.new_count;

  return (
    <div className="container mx-auto max-w-3xl md:px-4 md:py-6">
      <header className="mb-6 space-y-1 max-md:hidden">
        <h1 className="flex items-center gap-1 text-2xl font-bold tracking-tight">
          Inbox <InfoBubble topic="emailUpdates" />
        </h1>
        <p className="text-sm text-muted-foreground">What your inbox says about your applications.</p>
      </header>

      <InboxBar />

      <div className="mb-4 flex items-center justify-between gap-3">
        <div role="tablist" aria-label="Email updates" className="flex rounded-lg bg-muted p-1">
          {(["new", "done"] as const).map((s) => (
            <button
              key={s}
              role="tab"
              aria-selected={state === s}
              onClick={() => setState(s)}
              className={cn(
                "min-h-11 rounded-md px-4 text-sm font-medium transition-colors sm:min-h-9",
                state === s ? "bg-background shadow-sm" : "text-muted-foreground",
              )}
            >
              {s === "new" ? `New${newCount ? ` ${newCount}` : ""}` : "Done"}
            </button>
          ))}
        </div>
        <button
          aria-pressed={grouping === "job"}
          onClick={() => setGrouping((g) => (g === "job" ? "scan" : "job"))}
          className={cn(
            "min-h-11 rounded-full border px-4 text-sm font-medium transition-colors sm:min-h-9",
            grouping === "job" ? "border-primary/40 bg-primary/10 text-primary" : "text-muted-foreground",
          )}
        >
          By job
        </button>
      </div>

      {isLoading && (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-20 w-full" />
          ))}
        </div>
      )}
      {isError && !data && (
        <ErrorState title="Couldn't load your email updates" onRetry={() => refetch()}>
          The server didn&apos;t answer. Nothing was lost.
        </ErrorState>
      )}

      {data && groups.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-lg border py-12 text-center">
          <CheckCircle2 className="h-8 w-8 text-emerald-500" aria-hidden />
          <p className="font-medium">{state === "new" ? "You're all caught up" : "Nothing done yet"}</p>
          <p className="px-4 text-sm text-muted-foreground">
            {state === "new" ? (
              <>
                New updates from your inbox show up here.{" "}
                <Link to="/me/email" className="text-primary underline">
                  Email settings
                </Link>
              </>
            ) : (
              "What you clear or handle stays here for 30 days."
            )}
          </p>
        </div>
      )}

      {groups.map((g, i) => (
        <Group key={`${state}-${grouping}-${g.key}`} g={g} done={state === "done"} startOpen={i === 0} />
      ))}
      {hasNextPage && (
        <Button
          variant="outline"
          className="w-full max-sm:h-11"
          disabled={isFetchingNextPage}
          onClick={() => fetchNextPage()}
        >
          {isFetchingNextPage && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
          Show more
        </Button>
      )}
    </div>
  );
}

function Group({ g, done, startOpen }: { g: UpdatesGroup; done: boolean; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const [showOther, setShowOther] = useState(false);
  const clear = useClearUpdates();
  const { main, other } = splitOther(g.events);
  const title = groupTitle(g);
  const ids = g.events.map((e) => e.id);
  const count = done ? main.length : g.count;

  const clearAll = () =>
    clear.mutate(
      // Exactly the rows on screen: an email found after the page loaded is
      // never cleared unseen, and Undo puts back exactly these.
      { pick: { ids }, back: done },
      {
        onSuccess: (r) =>
          done
            ? toast(`Moved ${updatesText(r.changed)} back to New.`)
            : toast(`Cleared ${updatesText(r.changed)}. They're under Done.`, {
                // Undo puts back exactly what this cleared.
                action: { label: "Undo", onClick: () => clear.mutate({ pick: { ids }, back: true }) },
              }),
      },
    );

  return (
    <section className="mb-4 rounded-xl border bg-muted/20" aria-label={title}>
      <div className="flex items-center gap-2 px-3 py-2 sm:px-4">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left"
        >
          <ChevronDown
            className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", !open && "-rotate-90")}
            aria-hidden
          />
          <span className="min-w-0" data-group-title>
            <span className="block truncate text-sm font-semibold">{title}</span>
            <span className="block text-xs text-muted-foreground">
              {updatesText(count)}
              {other.length > 0 && ` · ${other.length} other`}
            </span>
          </span>
        </button>
        <Button
          size="sm"
          variant="ghost"
          className="shrink-0 max-sm:h-11 pointer-coarse:h-11"
          disabled={clear.isPending}
          onClick={clearAll}
        >
          {clear.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
          {done ? "Move all back" : "Clear all"}
        </Button>
      </div>
      {clear.isError && (
        <p className="px-4 pb-2 text-xs text-destructive">That didn&apos;t work. Try again.</p>
      )}

      {open && (
        <div className="space-y-1.5 px-2 pb-3 sm:px-3">
          <ul className="space-y-1.5">
            {main.map((ev) => (
              <UpdateRow key={ev.id} ev={ev} done={done} />
            ))}
          </ul>
          {other.length > 0 && (
            <div className="rounded-lg border border-dashed">
              <button
                type="button"
                onClick={() => setShowOther((o) => !o)}
                aria-expanded={showOther}
                className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm text-muted-foreground"
              >
                <span>
                  Other emails ({other.length})
                  <span className="block text-xs">Recruiters, unclear emails, and job alerts. Nothing to do.</span>
                </span>
                <ChevronDown
                  className={cn("h-4 w-4 shrink-0 transition-transform", showOther && "rotate-180")}
                  aria-hidden
                />
              </button>
              {showOther && (
                <ul className="space-y-1.5 border-t p-2">
                  {other.map((ev) => (
                    <UpdateRow key={ev.id} ev={ev} done={done} />
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
