/**
 * Find → For you (spec 049; spec 082 C): one list for every bot, Claude's
 * searches and the saved searches, best first. A top line says how many are
 * new, from how many hunters and when; Best / All narrows to the top band.
 * Each job is a calm card: its fit out of 10, Why it fits and Watch out as
 * two lists, and Save · Open · Skip (Save and Skip both offer Undo, spec
 * 066; on a phone a new job swipes right to save, left to skip). Long shots
 * fold at the bottom and are never in a count. The filters (who found it,
 * which runs, résumé type, sort, and Saved / Skipped / Hidden) sit behind
 * one Filter button so they never look like actions; the AI's Second look
 * is its own card that names its cost (spec 082 R6).
 */
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  ChevronDown,
  ExternalLink,
  Loader2,
  Play,
  SlidersHorizontal,
} from "lucide-react";
import { toast } from "sonner";
import { AiNote } from "@/components/bots/AiNote";
import { SecondLookCard } from "@/components/bots/SecondLookButton";
import { errorText } from "@/components/scout/errorText";
import { SavedSearchResults } from "@/components/find/SavedSearchResults";
import { useAttention } from "@/hooks/useAttention";
import { useBots, useStartBot } from "@/hooks/useBots";
import { savedToast } from "@/hooks/useSaveWithUndo";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useFindings,
  usePassFinding,
  useSaveFinding,
  useTracks,
  useUnsaveFinding,
} from "@/hooks/useScout";
import { useIsPhone } from "@/hooks/useIsPhone";
import { useSwipe } from "@/hooks/useSwipe";
import { reasonLists } from "@/lib/bots";
import {
  type FindingFilters,
  type FindingItem,
  type FindingStatus,
  OUTCOME_LABEL,
  STATUS_LABEL,
  STATUSES,
} from "@/lib/scout";
import { lookIds } from "@/lib/boostWords";
import { FIND } from "@/lib/find";
import { cn, formatSalary } from "@/lib/utils";

const ALL = "all";
const PAGE = 100;
/** The most the app sends at once; past it, a filter narrows the list. */
const MAX_SHOWN = 500;

/** Saved searches' new matches, in the From filter. */
const SAVED = "saved";

type Filters = FindingFilters & { from: string | null; best: boolean };

/** Filters live in the address, so "See results" and the back button work.
 * `from` is which hunter: a bot's id, "claude", "saved" (saved searches) or
 * every one (spec 049: one list for all of them). `show=best` keeps only
 * the Best band. */
function useFilters(): [Filters, (f: Partial<Filters>) => void] {
  const [params, setParams] = useSearchParams();
  const status = params.get("status") as FindingStatus | null;
  const filters = {
    // Every run by default: many bots run every day (spec 049).
    run: params.get("run") ?? ALL,
    track: params.get("type"),
    from: params.get("from"),
    status:
      status && STATUSES.includes(status) ? status : ("new" as FindingStatus),
    sort:
      params.get("sort") === "newest" ? ("newest" as const) : ("fit" as const),
    best: params.get("show") === "best",
  };
  const set = (change: Partial<Filters>) =>
    setParams(
      (p) => {
        const next = { ...filters, ...change };
        p.set("run", next.run ?? ALL);
        if (next.track) p.set("type", next.track);
        else p.delete("type");
        if (next.from) p.set("from", next.from);
        else p.delete("from");
        p.set("status", next.status);
        p.set("sort", next.sort);
        if (next.best) p.set("show", "best");
        else p.delete("show");
        return p;
      },
      { replace: true },
    );
  const from = filters.from === ALL ? null : filters.from;
  return [
    {
      ...filters,
      from,
      bot: from && from !== SAVED ? from : null,
      run: filters.run === ALL ? null : filters.run,
    },
    set,
  ];
}

/** "2 h ago", "3 d ago": when the newest of these was found. */
function foundAgo(items: FindingItem[], now = Date.now()): string | null {
  const newest = Math.max(
    ...items.map((i) => new Date(i.found_at).getTime()).filter(Number.isFinite),
  );
  if (!Number.isFinite(newest)) return null;
  const min = Math.max(0, Math.round((now - newest) / 60_000));
  if (min < 60) return min < 1 ? "just now" : `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

/** Small chips for Best / All. */
const chip =
  "inline-flex h-8 items-center rounded-full border px-3 text-sm font-medium transition-colors pointer-coarse:h-11 pointer-coarse:px-4";

export function ScoutResults() {
  const [filters, setFilters] = useFilters();
  const [limit, setLimit] = useState(PAGE);
  const { data: tracks } = useTracks();
  const { data: bots } = useBots();
  const { data: attention } = useAttention();
  const savedOnly = filters.from === SAVED;
  const { data, isLoading, isError } = useFindings(filters, limit);
  const [showLong, setShowLong] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const phone = useIsPhone();
  const counts = data?.counts;
  const oneRun = filters.run && filters.run !== "last";
  const runName = oneRun ? data?.items[0]?.run_name : null;
  const isNew = filters.status === "new";
  const items = data?.items ?? [];
  // New: long shots fold at the bottom, never counted (spec 082). Any other
  // view (Saved, Skipped, Hidden) lists everything its count says (spec 054).
  const top = isNew ? items.filter((i) => i.band !== "long_shot") : items;
  const shown = filters.best ? top.filter((i) => i.band === "best") : top;
  const longShots = isNew ? items.filter((i) => i.band === "long_shot") : [];
  const look = lookIds(shown);
  // The one count every badge shows (spec 082 R2).
  const waiting = attention?.scout_review ?? 0;
  // "New" means Best + Possible, new, everywhere (FR-004): the server's
  // `new_for_you`, or the bands of the new list on an older server.
  const newForYou =
    counts?.new_for_you ??
    (isNew && counts ? counts.best + counts.possible : (counts?.new ?? 0));
  // Narrowed to one bot, run or résumé type: say so, with that number.
  const narrowedTo = filters.from
    ? filters.from === "claude"
      ? "from Claude"
      : "from this bot"
    : filters.run
      ? filters.run === "last"
        ? "from the last run"
        : "from this run"
      : filters.track
        ? "for this résumé type"
        : null;
  const hunters = new Set(
    top.map((i) => (i.driver === "claude" ? "claude" : i.run_name)),
  ).size;
  const when = foundAgo(top);
  const narrowed =
    [filters.from, filters.run, filters.track].filter(Boolean).length +
    (filters.sort === "newest" ? 1 : 0) +
    (isNew ? 0 : 1);

  const fromSelect = (
    <Select
      value={filters.from ?? ALL}
      onValueChange={(v) => setFilters({ from: v === ALL ? null : v })}
    >
      <SelectTrigger aria-label="Found by" className="pointer-coarse:min-h-11">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>All bots and searches</SelectItem>
        {bots?.map((b) => (
          <SelectItem key={b.id} value={b.id}>
            {b.name}
          </SelectItem>
        ))}
        <SelectItem value="claude">Claude searches for me</SelectItem>
        <SelectItem value={SAVED}>Saved searches</SelectItem>
      </SelectContent>
    </Select>
  );

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <p
        data-testid="for-you-line"
        className="min-w-0 text-[15px] text-muted-foreground"
      >
        {isNew ? (
          <>
            {narrowedTo ? (
              <span className="font-semibold text-foreground">
                {newForYou} new {narrowedTo}
              </span>
            ) : (
              <>
                <span className="font-semibold text-foreground">
                  {waiting} new
                </span>
                {hunters > 0 &&
                  ` · from ${hunters} ${hunters === 1 ? "bot" : "bots"}`}
              </>
            )}
            {when && ` · ${when}`}
          </>
        ) : (
          <>
            Showing{" "}
            <span className="font-semibold text-foreground">
              {STATUS_LABEL[filters.status].toLowerCase()}
            </span>{" "}
            ·{" "}
            <button
              type="button"
              className="font-medium text-foreground underline underline-offset-2"
              onClick={() => setFilters({ status: "new" })}
            >
              Back to new
            </button>
          </>
        )}
      </p>
      <div className="flex items-center gap-1.5">
        {isNew && !savedOnly && (
          <div role="group" aria-label="Show" className="flex gap-1.5">
            {(
              [
                [true, "Best"],
                [false, "All"],
              ] as const
            ).map(([best, label]) => (
              <button
                key={label}
                type="button"
                aria-pressed={filters.best === best}
                onClick={() => setFilters({ best })}
                className={cn(
                  chip,
                  filters.best === best
                    ? "border-foreground bg-foreground text-background"
                    : "bg-card text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="h-8 gap-1.5 text-muted-foreground pointer-coarse:h-11"
          aria-expanded={showFilters}
          onClick={() => setShowFilters((s) => !s)}
        >
          <SlidersHorizontal aria-hidden />
          Filter
          {narrowed > 0 && <span className="tabular-nums"> · {narrowed}</span>}
        </Button>
      </div>
    </div>
  );

  const filterPanel = showFilters && (
    <div className="space-y-3 rounded-card border bg-card p-3 md:p-4">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {fromSelect}
        {!savedOnly && (
          <>
            <Select
              value={filters.run ?? ALL}
              onValueChange={(v) => setFilters({ run: v === ALL ? null : v })}
            >
              <SelectTrigger
                aria-label="Which runs"
                className="pointer-coarse:min-h-11"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="last">Last run</SelectItem>
                <SelectItem value={ALL}>All runs</SelectItem>
                {oneRun && (
                  <SelectItem value={filters.run!}>
                    {runName ?? "That run"}
                  </SelectItem>
                )}
              </SelectContent>
            </Select>
            <Select
              value={filters.track ?? ALL}
              onValueChange={(v) => setFilters({ track: v === ALL ? null : v })}
            >
              <SelectTrigger
                aria-label="Résumé type"
                className="pointer-coarse:min-h-11"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All résumé types</SelectItem>
                {tracks?.map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    {t.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={filters.sort}
              onValueChange={(v) =>
                setFilters({ sort: v as FindingFilters["sort"] })
              }
            >
              <SelectTrigger
                aria-label="Sort"
                className="pointer-coarse:min-h-11"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="fit">Best fit first</SelectItem>
                <SelectItem value="newest">Newest first</SelectItem>
              </SelectContent>
            </Select>
          </>
        )}
      </div>
      {!savedOnly && (
        <div
          role="group"
          aria-label="Which jobs"
          className="flex flex-wrap gap-1.5"
        >
          {STATUSES.map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={filters.status === s}
              aria-label={
                counts ? `${STATUS_LABEL[s]} ${s === "new" ? newForYou : counts[s]}` : undefined
              }
              className={cn(
                chip,
                filters.status === s
                  ? "border-foreground bg-foreground text-background"
                  : "bg-card text-muted-foreground hover:text-foreground",
              )}
              onClick={() => setFilters({ status: s })}
            >
              {STATUS_LABEL[s]}
              {counts && (
                <span className="ml-1 tabular-nums">
                  {s === "new" ? newForYou : counts[s]}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );

  // Saved searches find board jobs, not bot finds: their own short list.
  if (savedOnly)
    return (
      <div className="space-y-4">
        {header}
        {filterPanel}
        <SavedSearchResults />
      </div>
    );

  return (
    <div className="space-y-4">
      {header}
      {filterPanel}

      {isLoading && (
        <div className="space-y-3">
          <Skeleton className="h-40 rounded-card" />
          <Skeleton className="h-40 rounded-card" />
        </div>
      )}
      {isError && (
        <p className="text-sm text-destructive">
          Couldn't load the jobs. Try again.
        </p>
      )}
      {data && shown.length === 0 && (
        <div className="space-y-3 rounded-card border border-dashed p-6 text-center text-sm text-muted-foreground">
          <p>{empty(filters, longShots.length)}</p>
          {isNew && !filters.best && <RunABot />}
          {filters.best && top.length > 0 && (
            <Button
              variant="outline"
              className="min-h-11"
              onClick={() => setFilters({ best: false })}
            >
              Show all {top.length}
            </Button>
          )}
        </div>
      )}

      {phone && shown.some((f) => f.status === "new") && (
        <p className="text-xs text-muted-foreground">
          Swipe a job right to save it to My Jobs, left to skip.
        </p>
      )}
      {shown.length > 0 && (
        <ul className="space-y-3" aria-label="Jobs for you">
          {shown.map((f) => (
            <FindingCard key={f.id} finding={f} showRun={!filters.run} />
          ))}
        </ul>
      )}

      {/* Smart boost on: the AI looks again at the top ones (050 F), as an
          action that says what it costs (spec 082 R6). */}
      <SecondLookCard ids={look} />

      {longShots.length > 0 && (
        <section className="space-y-3">
          <button
            type="button"
            className="flex w-full items-center gap-2 rounded-card border bg-card px-4 py-3 text-left text-[15px] font-medium pointer-coarse:min-h-11"
            aria-expanded={showLong}
            onClick={() => setShowLong(!showLong)}
          >
            <ChevronDown
              className={cn(
                "h-4 w-4 shrink-0 transition-transform",
                !showLong && "-rotate-90",
              )}
              aria-hidden
            />
            Long shots ({longShots.length})
            <span className="ml-auto text-xs font-normal text-muted-foreground">
              Well under your bar
            </span>
          </button>
          {showLong && (
            <ul className="space-y-3" aria-label="Long shots">
              {longShots.map((f) => (
                <FindingCard key={f.id} finding={f} showRun={!filters.run} />
              ))}
            </ul>
          )}
        </section>
      )}

      {data?.next != null &&
        (limit < MAX_SHOWN ? (
          <Button
            variant="outline"
            className="w-full"
            onClick={() => setLimit(Math.min(limit + PAGE, MAX_SHOWN))}
          >
            Show more
          </Button>
        ) : (
          <p className="text-center text-sm text-muted-foreground">
            Showing the first {MAX_SHOWN}. Pick a run or a résumé type to see
            the rest.
          </p>
        ))}

      {/* The same list goes on with the saved searches' new matches. */}
      {!filters.from && isNew && <SavedSearchResults quiet />}
    </div>
  );
}

function empty(f: Filters, longShots: number): string {
  const where = f.run === "last" ? " from the last run" : "";
  if (f.status === "new") {
    if (f.best) return `No Best jobs${where} right now.`;
    const more = longShots ? " Only long shots, below." : "";
    return `No new jobs${where}.${more} Your bots look on their schedule.`;
  }
  return `No ${STATUS_LABEL[f.status].toLowerCase()} jobs${where}.`;
}

/** Nothing new: one tap to look now (spec 050). One bot runs straight away;
 * with several, Find's bots each have Run now; none yet, make one. */
function RunABot() {
  const { data: bots } = useBots();
  const start = useStartBot();
  const navigate = useNavigate();
  const ready = (bots ?? []).filter((b) => !b.paused);
  if (!bots) return null;
  if (bots.length === 0)
    return (
      <Button asChild className="min-h-11">
        <Link to="/bots/new">
          <Play aria-hidden /> Make a bot
        </Link>
      </Button>
    );
  if (ready.length === 1)
    return (
      <Button
        className="min-h-11"
        disabled={start.isPending}
        onClick={() =>
          start.mutate(ready[0].id, {
            onSuccess: (run) => navigate(`/bots/runs/${run.id}`),
            onError: (e) => toast.error(errorText(e, "Couldn't start the bot")),
          })
        }
      >
        {start.isPending ? (
          <Loader2 className="animate-spin" aria-hidden />
        ) : (
          <Play aria-hidden />
        )}
        Run a bot now
      </Button>
    );
  return (
    <Button asChild className="min-h-11">
      <Link to={FIND.bots}>
        <Play aria-hidden /> Run a bot
      </Link>
    </Button>
  );
}

/** The one toast a results list shows at a time (069 A). */
const RESULT_TOAST = "bot-result";

/** A phone gets finger-sized buttons (44px) even with a mouse. */
const big = "pointer-coarse:min-h-11 max-md:h-11 max-md:px-5 max-md:text-sm";

/** "8 / 10": lime for Best, pale for the rest. */
function ScoreChip({ f }: { f: FindingItem }) {
  return (
    <span
      className={cn(
        "inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded-full px-2.5 text-[13px] font-semibold tabular-nums",
        f.band === "best"
          ? "bg-new text-new-foreground"
          : f.band === "possible"
            ? "bg-secondary text-foreground"
            : "border bg-card text-muted-foreground",
      )}
      title={`Fit score, against your bar of ${f.min_fit}`}
    >
      {f.fit} / 10
    </span>
  );
}

/** Why it fits (green) and Watch out (amber), two short lists. */
function Reasons({ f }: { f: FindingItem }) {
  const { fits, gaps } = reasonLists(f);
  if (!fits.length && !gaps.length) return null;
  const label = "text-[11px] font-semibold uppercase tracking-[0.06em]";
  const list = "list-disc space-y-0.5 pl-4 text-sm";
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {fits.length > 0 && (
        <div className="min-w-0 space-y-1">
          <p className={cn(label, "text-done")}>Why it fits</p>
          <ul aria-label="Why it fits" className={cn(list, "marker:text-done")}>
            {fits.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      )}
      {gaps.length > 0 && (
        <div className="min-w-0 space-y-1">
          <p className={cn(label, "text-needs")}>Watch out</p>
          <ul aria-label="Watch out" className={cn(list, "marker:text-needs")}>
            {gaps.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export function FindingCard({
  finding: f,
  showRun,
}: {
  finding: FindingItem;
  showRun: boolean;
}) {
  const save = useSaveFinding();
  const unsave = useUnsaveFinding();
  const pass = usePassFinding();
  const navigate = useNavigate();
  const phone = useIsPhone();
  const title = f.title || "Untitled job (open it to see)";
  const pay = formatSalary(f.salary_min, f.salary_max, null, f.salary_period);
  // Compact facts (spec 082 C): company, place, pay, then when it was posted
  // (Claude's finds often have nothing else).
  const posted = f.posted ? (f.posted === "today" ? "Posted today" : f.posted) : null;
  const line = [f.company, f.location, pay, posted].filter(Boolean).join(" · ");
  // Each action waits on its own promise: the shared mutation's callbacks
  // only fire for its latest call, and not at all once this job has left
  // the list, which lost an Undo (069 A). One toast id for the list, so an
  // old Saved can't resurface behind a newer toast.
  const passOrUndo = (undo: boolean) =>
    pass
      .mutateAsync({ id: f.id, undo })
      .then(() => {
        // Skipped: say so, with Undo (spec 066).
        if (!undo)
          toast("Skipped", {
            id: RESULT_TOAST,
            description: f.title,
            action: { label: "Undo", onClick: () => void passOrUndo(true) },
          });
      })
      .catch((e) => toast.error(errorText(e, "Couldn't change that job.")));
  // Saved: off the list at once (spec 060), not after the server answers and
  // the list loads again; back if the save fails.
  const [kept, setKept] = useState(false);
  const keep = (anyway = false) => {
    setKept(true);
    save
      .mutateAsync(
        anyway ? { findingId: f.id, anyway: true } : { findingId: f.id },
      )
      .then((r) => {
        if (r.already) {
          toast("Already in My Jobs", {
            id: RESULT_TOAST,
            description: f.title,
            cancel: r.job_listing_id
              ? {
                  label: "Open",
                  onClick: () => navigate(`/jobs/${r.job_listing_id}`),
                }
              : undefined,
          });
          return;
        }
        // One Saved toast everywhere (spec 066): where it went, Open, Undo.
        savedToast({
          id: RESULT_TOAST,
          folder: r.folder.name,
          listingId: r.job_listing_id,
          title: anyway
            ? "The full posting is added when you open it."
            : f.title,
          open: navigate,
          onUndo: () =>
            unsave
              .mutateAsync(f.id)
              .then(() => setKept(false))
              .catch((e) =>
                toast.error(errorText(e, "Couldn't undo. Try again.")),
              ),
        });
      })
      .catch((e) => {
        setKept(false);
        toast.error(errorText(e, "Couldn't save that job."));
      });
  };
  const canKeep = f.status === "new" && (f.can_save || f.can_save_anyway);
  // On a phone a new job swipes: right keeps it, left skips it.
  const swipe = useSwipe({
    enabled: phone && f.status === "new" && !save.isPending && !pass.isPending,
    onRight: canKeep ? () => keep(!f.can_save) : undefined,
    onLeft: () => passOrUndo(false),
  });

  // Still mounted (so the save's answer is heard), just not shown.
  if (kept && f.status === "new") return null;

  return (
    <li
      data-testid="finding-card"
      className={cn(
        "space-y-3 rounded-card border bg-card p-4 md:p-5",
        phone && f.status === "new" && "touch-pan-y select-none",
        !swipe.dragging && "transition-transform",
      )}
      style={swipe.style}
      {...swipe.handlers}
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          {f.status === "saved" && f.job_listing_id ? (
            <Link
              to={`/jobs/${f.job_listing_id}`}
              className="text-[17px] font-semibold leading-snug break-words text-primary underline-offset-2 hover:underline"
            >
              {title}
            </Link>
          ) : (
            // Look before you act (spec 050): the title opens the posting.
            <a
              href={f.url}
              target="_blank"
              rel="noopener noreferrer"
              className="block text-[17px] font-semibold leading-snug break-words underline-offset-2 hover:underline"
            >
              {title}
            </a>
          )}
          {line && (
            <p className="text-sm text-muted-foreground break-words">{line}</p>
          )}
          {f.facts_from === "claude" && f.title && (
            <p className="text-xs text-muted-foreground">As Claude read it</p>
          )}
        </div>
        <ScoreChip f={f} />
      </div>
      {f.app_note ? (
        <p className="text-xs text-muted-foreground">{f.app_note}</p>
      ) : (
        // Hidden: say why, so every hidden job can be told apart (spec 054).
        f.status === "hidden" && (
          <p className="text-xs text-muted-foreground">
            Hidden: {OUTCOME_LABEL[f.outcome]}
          </p>
        )
      )}
      <Reasons f={f} />
      <AiNote note={f.ai_note} />
      {showRun && f.run_name && (
        <p className="text-xs text-quiet">Found by {f.run_name}</p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {f.status === "new" && f.can_save && (
          <Button
            size="sm"
            className={cn("gap-1.5 max-md:flex-1", big)}
            title="Save it to My Jobs"
            disabled={save.isPending}
            onClick={() => keep()}
          >
            {save.isPending && (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            )}
            Save
          </Button>
        )}
        {f.status === "new" && !f.can_save && f.can_save_anyway && (
          <Button
            size="sm"
            className={cn("gap-1.5 max-md:flex-1", big)}
            disabled={save.isPending}
            onClick={() => keep(true)}
          >
            {save.isPending && (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            )}
            Save anyway
          </Button>
        )}
        {f.status !== "saved" && (
          <Button
            asChild
            size="sm"
            variant="outline"
            className={cn("gap-1.5 max-md:flex-1", big)}
          >
            <a href={f.url} target="_blank" rel="noopener noreferrer">
              {f.status === "new" && !f.can_save
                ? "Open and press Save"
                : "Open"}
              <ExternalLink className="h-3.5 w-3.5" aria-hidden />
            </a>
          </Button>
        )}
        {f.status === "new" && (
          <Button
            size="sm"
            variant="ghost"
            className={cn("text-muted-foreground max-md:flex-1", big)}
            disabled={pass.isPending}
            onClick={() => passOrUndo(false)}
          >
            Skip
          </Button>
        )}
        {f.status === "passed" && (
          <Button
            size="sm"
            variant="outline"
            className={big}
            disabled={pass.isPending}
            onClick={() => passOrUndo(true)}
          >
            Undo skip
          </Button>
        )}
      </div>
    </li>
  );
}
