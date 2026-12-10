/**
 * Inbox › All updates (spec 058 E2, kept under the 051 Inbox): every update
 * in time order.
 *
 * One continuous list, strictly in date order (by when the email came, or
 * when the app found it), under sticky headings: Today, Yesterday, the days
 * of the last week ("Fri, Dec 5"), then months ("November 2026"). A small bar
 * sorts (newest / oldest first), picks the date, filters by type, and jumps to
 * a month; the choice is remembered. The top line says what the last check
 * found and filters to those (they carry a dot). Each heading has "Clear
 * today" / "Clear all". Two tabs: New and Done (30 days); "By job" is the
 * other view. Recruiter, unclear and looked-at emails sit apart under one
 * "Other emails (n)" line at the bottom. Clearing never deletes anything and
 * never moves a job; the New count is the Inbox badge's.
 */
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { CheckCircle2, ChevronDown, Loader2 } from "lucide-react";
import {
  mergePages,
  useClearUpdates,
  stillNeedText,
  useEmailUpdates,
  useHiddenEmails,
  useScanRun,
  type DetectedEvent,
  type UpdatesGroup,
  type UpdatesGrouping,
  type UpdatesState,
} from "@/hooks/useEmailAccount";
import { groupTitle, splitOther, updatesText } from "@/lib/emailUpdates";
import {
  TYPE_CHIPS,
  clearLabel,
  foundText,
  monthLabel,
  rowTime,
  sections,
  typeOf,
  whenOf,
  type DateBy,
  type SortOrder,
  type TypeChip,
} from "@/lib/emailDays";
import { Button } from "@/components/ui/button";
import { UpdateRow } from "@/components/email/UpdateRow";
import { ErrorState } from "@/components/common/ErrorState";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

type Check = UpdatesGroup["scan"];

interface Prefs {
  sort: SortOrder;
  by: DateBy;
  type: TypeChip;
}
const PREFS_KEY = "email-updates-view";
const DEFAULT_PREFS: Prefs = { sort: "newest", by: "email", type: "all" };

function loadPrefs(): Prefs {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") as Partial<Prefs>;
    return {
      sort: saved.sort === "oldest" ? "oldest" : "newest",
      by: saved.by === "found" ? "found" : "email",
      type: TYPE_CHIPS.some((c) => c.key === saved.type) ? saved.type! : "all",
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function savePrefs(p: Prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    // Private window or storage off: the choice just isn't remembered.
  }
}

/** Sticky under the desktop Ask bar; at the very top on a phone. */
const STICKY = "sticky top-0 z-10 md:top-[3.6rem]";

export function InboxHistory() {
  // "Show me" after Ignore opens on Done (068).
  const [params] = useSearchParams();
  const [state, setState] = useState<UpdatesState>(() => (params.get("state") === "done" ? "done" : "new"));
  const [grouping, setGrouping] = useState<UpdatesGrouping>("scan");
  const [prefs, setPrefsState] = useState<Prefs>(loadPrefs);
  const [justFoundOnly, setJustFoundOnly] = useState(false);
  const [jumpTo, setJumpTo] = useState<string | null>(null);
  const setPrefs = (p: Partial<Prefs>) =>
    setPrefsState((old) => {
      const next = { ...old, ...p };
      savePrefs(next);
      return next;
    });

  const { data, isLoading, isError, refetch, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useEmailUpdates(state, grouping, prefs.sort, prefs.by);
  const { run } = useScanRun();
  const pages = useMemo(() => data?.pages ?? [], [data]);
  // Emails "Wrong?" is hiding while its toast waits for Undo (068).
  const hidden = useHiddenEmails();
  const groups = useMemo(
    () => mergePages(pages).map((g) => ({ ...g, events: g.events.filter((e) => !hidden.includes(e.id)) })),
    [pages, hidden],
  );
  const newCount = pages[0]?.new_count;
  const months = pages[0]?.months ?? [];
  const done = state === "done";

  // Every row once, with the check that found it (for "Found by the app").
  const { rows, checkOf } = useMemo(() => {
    const checkOf = new Map<string, Check>();
    const rows: DetectedEvent[] = [];
    for (const g of groups)
      for (const ev of g.events) {
        rows.push(ev);
        checkOf.set(ev.id, g.scan);
      }
    return { rows, checkOf };
  }, [groups]);

  const lastRun = run && run.kind === "scan" && run.state === "done" ? run : null;
  const isJustFound = (ev: DetectedEvent) => !done && !!lastRun && ev.scan_run_id === lastRun.id;
  const { main, other } = splitOther(rows);
  const justFound = main.filter(isJustFound);
  const shown = main.filter(
    (ev) => (prefs.type === "all" || typeOf(ev) === prefs.type) && (!justFoundOnly || isJustFound(ev)),
  );
  const list = sections(shown, prefs.by, prefs.sort);

  // "Jump to month": scroll to the month's first heading, loading more pages
  // until it's there.
  useEffect(() => {
    if (!jumpTo) return;
    const target = document.querySelector(`[data-month="${jumpTo}"]`);
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
      setJumpTo(null);
    } else if (hasNextPage && !isFetchingNextPage) {
      fetchNextPage();
    } else if (!hasNextPage) {
      toast("Nothing from that month with these filters.");
      setJumpTo(null);
    }
  }, [jumpTo, list.length, hasNextPage, isFetchingNextPage, fetchNextPage]);

  const rowProps = (ev: DetectedEvent) => ({
    ev,
    done,
    when: rowTime(whenOf(ev, prefs.by)),
    found: foundText(ev, checkOf.get(ev.id)),
    justFound: isJustFound(ev),
  });

  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-3">
        <div role="tablist" aria-label="Inbox updates" className="flex rounded-lg bg-muted p-1">
          {(["new", "done"] as const).map((s) => (
            <button
              key={s}
              role="tab"
              aria-selected={state === s}
              onClick={() => {
                setState(s);
                setJustFoundOnly(false);
              }}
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

      {!done && lastRun && (
        <button
          type="button"
          aria-pressed={justFoundOnly}
          onClick={() => setJustFoundOnly((v) => !v)}
          className={cn(
            "mb-3 flex min-h-11 w-full items-center gap-2 rounded-lg border px-3 text-left text-sm",
            justFoundOnly ? "border-primary/40 bg-primary/10" : "bg-card",
          )}
        >
          <span className="h-2 w-2 shrink-0 rounded-full bg-primary" aria-hidden />
          <span className="min-w-0 flex-1">
            Last check{" "}
            {new Date(lastRun.finished_at ?? lastRun.started_at).toLocaleTimeString([], {
              hour: "numeric",
              minute: "2-digit",
            })}{" "}
            · found {justFound.length} new email{justFound.length === 1 ? "" : "s"}
          </span>
          <span className="shrink-0 text-xs font-medium text-primary">
            {justFoundOnly ? "Show all" : "Show these"}
          </span>
        </button>
      )}

      {grouping === "scan" && (
        <div className="mb-3 space-y-2" aria-label="Sort and filter">
          <div className="grid grid-cols-3 gap-2">
            <label className="text-xs text-muted-foreground">
              Sort
              <select
                className="mt-0.5 h-11 w-full rounded-md border bg-background px-2 text-sm sm:h-9"
                aria-label="Sort"
                value={prefs.sort}
                onChange={(e) => setPrefs({ sort: e.target.value as SortOrder })}
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
              </select>
            </label>
            <label className="text-xs text-muted-foreground">
              Date
              <select
                className="mt-0.5 h-11 w-full rounded-md border bg-background px-2 text-sm sm:h-9"
                aria-label="Date"
                value={prefs.by}
                onChange={(e) => setPrefs({ by: e.target.value as DateBy })}
              >
                <option value="email">Email came</option>
                <option value="found">Found by app</option>
              </select>
            </label>
            <label className="text-xs text-muted-foreground">
              Jump to month
              <select
                className="mt-0.5 h-11 w-full rounded-md border bg-background px-2 text-sm sm:h-9"
                aria-label="Jump to month"
                value=""
                onChange={(e) => e.target.value && setJumpTo(e.target.value)}
              >
                <option value="">Month…</option>
                {months.map((m) => (
                  <option key={m} value={m}>
                    {monthLabel(m)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex gap-1.5 overflow-x-auto pb-1" role="group" aria-label="Type">
            {TYPE_CHIPS.map((c) => (
              <button
                key={c.key}
                aria-pressed={prefs.type === c.key}
                onClick={() => setPrefs({ type: c.key })}
                className={cn(
                  "min-h-11 shrink-0 rounded-full border px-3 text-sm sm:min-h-8",
                  prefs.type === c.key
                    ? "border-primary/40 bg-primary/10 font-medium text-primary"
                    : "text-muted-foreground",
                )}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {isLoading && (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-16 w-full" />
          ))}
        </div>
      )}
      {isError && !data && (
        <ErrorState title="Couldn't load your Inbox" onRetry={() => refetch()}>
          The server didn&apos;t answer. Nothing was lost.
        </ErrorState>
      )}

      {data && rows.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-lg border py-12 text-center">
          <CheckCircle2 className="h-8 w-8 text-done" aria-hidden />
          <p className="font-medium">{done ? "Nothing done yet" : "You're all caught up"}</p>
          <p className="px-4 text-sm text-muted-foreground">
            {done ? (
              "What you clear or handle stays here for 30 days."
            ) : (
              <>
                New updates from your inbox show up here.{" "}
                <Link to="/me/email" className="text-primary underline">
                  Email settings
                </Link>
              </>
            )}
          </p>
        </div>
      )}
      {data && rows.length > 0 && grouping === "scan" && list.length === 0 && (
        <p className="rounded-lg border py-8 text-center text-sm text-muted-foreground">
          Nothing here with these filters.
        </p>
      )}

      {grouping === "scan"
        ? list.map((s) => (
            <Block
              key={s.key}
              title={s.label}
              month={s.month}
              ids={s.events.map((e) => e.id)}
              clear={clearLabel(s, done)}
              done={done}
            >
              {s.events.map((ev) => (
                <UpdateRow key={ev.id} {...rowProps(ev)} />
              ))}
            </Block>
          ))
        : groups
            .filter((g) => splitOther(g.events).main.length > 0)
            .map((g) => {
              const evs = splitOther(g.events).main;
              return (
                <Block
                  key={g.key}
                  title={`${groupTitle(g)} · ${updatesText(evs.length)}`}
                  ids={evs.map((e) => e.id)}
                  clear={done ? "Move back" : "Clear all"}
                  done={done}
                >
                  {sections(evs, prefs.by, prefs.sort).flatMap((s) =>
                    s.events.map((ev) => <UpdateRow key={ev.id} {...rowProps(ev)} />),
                  )}
                </Block>
              );
            })}

      {hasNextPage && (
        <Button
          variant="outline"
          className="mb-4 w-full max-sm:h-11"
          disabled={isFetchingNextPage}
          onClick={() => fetchNextPage()}
        >
          {isFetchingNextPage && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
          Show more
        </Button>
      )}

      {other.length > 0 && (
        <OtherEmails count={other.length}>
          {sections(other, prefs.by, prefs.sort).map((s) => (
            <Block
              key={s.key}
              title={s.label}
              ids={s.events.map((e) => e.id)}
              clear={clearLabel(s, done)}
              done={done}
              plain
            >
              {s.events.map((ev) => (
                <UpdateRow key={ev.id} {...rowProps(ev)} />
              ))}
            </Block>
          ))}
        </OtherEmails>
      )}
    </div>
  );
}

/** A heading (sticky) with its rows and one Clear button for exactly them. */
function Block({
  title,
  month,
  ids,
  clear,
  done,
  plain,
  children,
}: {
  title: string;
  month?: string;
  ids: string[];
  clear: string;
  done: boolean;
  plain?: boolean;
  children: React.ReactNode;
}) {
  const mutation = useClearUpdates();
  const run = () =>
    mutation.mutate(
      { pick: { ids }, back: done },
      {
        onSuccess: (r) => {
          if (done) return void toast(`Moved ${updatesText(r.changed)} back to New.`);
          // What still waits for an answer stays: say how many.
          const still = r.skipped ? ` ${stillNeedText(r.skipped)}` : "";
          if (!r.changed) return void toast(`Nothing cleared.${still}`);
          toast(`Cleared ${updatesText(r.changed)}. They're under Done.${still}`, {
            // Undo puts back exactly what this cleared.
            action: { label: "Undo", onClick: () => mutation.mutate({ pick: { ids }, back: true }) },
          });
        },
      },
    );
  return (
    <section className="mb-3" aria-label={title} data-month={month}>
      <div
        className={cn(
          "flex min-h-11 items-center justify-between gap-2 bg-background/95 py-1 backdrop-blur",
          !plain && STICKY,
        )}
      >
        <h2 className="truncate text-sm font-semibold">{title}</h2>
        <Button
          size="sm"
          variant="ghost"
          className="shrink-0 max-sm:h-11 pointer-coarse:h-11"
          disabled={mutation.isPending}
          onClick={run}
        >
          {mutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
          {clear}
        </Button>
      </div>
      {mutation.isError && <p className="pb-1 text-xs text-destructive">That didn&apos;t work. Try again.</p>}
      <ul className="space-y-1.5">{children}</ul>
    </section>
  );
}

function OtherEmails({ count, children }: { count: number; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-4 rounded-lg border border-dashed">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm text-muted-foreground"
      >
        <span>
          Other emails ({count})
          <span className="block text-xs">Recruiters, unclear emails, and job alerts. Nothing to do.</span>
        </span>
        <ChevronDown className={cn("h-4 w-4 shrink-0 transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open && <div className="border-t p-2">{children}</div>}
    </div>
  );
}
