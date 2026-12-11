/**
 * Find → Results (spec 049): one list for every bot, Claude's searches and the
 * saved searches, filtered by who found it. Grouped Best /
 * Possible / Long shots against each run's own bar (the app works the groups
 * out, so phone and computer match), filtered by run, resume type and what
 * the user did with it. Each job opens, is saved to My Jobs or skipped; on a phone a new
 * job swipes right to save, left to skip. Save and Skip both offer Undo
 * (spec 066). On a phone the filters fold behind one Filters button.
 */
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ChevronDown, ChevronRight, ExternalLink, Loader2, Play, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { AiNote } from "@/components/bots/AiNote";
import { SecondLookButton } from "@/components/bots/SecondLookButton";
import { errorText } from "@/components/scout/errorText";
import { SavedSearchResults } from "@/components/find/SavedSearchResults";
import { useBots, useStartBot } from "@/hooks/useBots";
import { savedToast } from "@/hooks/useSaveWithUndo";
import { Badge } from "@/components/ui/badge";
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
import {
  BAND_HINT,
  BAND_LABEL,
  BANDS,
  type Band,
  type FindingFilters,
  type FindingItem,
  type FindingStatus,
  findingFacts,
  OUTCOME_LABEL,
  STATUS_LABEL,
  STATUSES,
} from "@/lib/scout";
import { lookIds } from "@/lib/boostWords";
import { FIND } from "@/lib/find";
import { cn } from "@/lib/utils";

const ALL = "all";
const PAGE = 100;
/** The most the app sends at once; past it, a filter narrows the list. */
const MAX_SHOWN = 500;

const BAND_STYLE: Record<Band, string> = {
  best: "bg-done text-background hover:bg-done",
  possible: "bg-needs text-background hover:bg-needs",
  long_shot: "",
};

/** Saved searches' new matches, in the From filter. */
const SAVED = "saved";

/** Filters live in the address, so "See results" and the back button work.
 * `from` is which hunter: a bot's id, "claude", "saved" (saved searches) or
 * every one (spec 049: one Results list for all of them). */
function useFilters(): [
  FindingFilters & { from: string | null },
  (f: Partial<FindingFilters & { from: string | null }>) => void,
] {
  const [params, setParams] = useSearchParams();
  const status = params.get("status") as FindingStatus | null;
  const filters = {
    // Every run by default: many bots run every day (spec 049).
    run: params.get("run") ?? ALL,
    track: params.get("type"),
    from: params.get("from"),
    status: status && STATUSES.includes(status) ? status : ("new" as FindingStatus),
    sort: params.get("sort") === "newest" ? ("newest" as const) : ("fit" as const),
  };
  const set = (change: Partial<FindingFilters & { from: string | null }>) =>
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

export function ScoutResults() {
  const [filters, setFilters] = useFilters();
  const [limit, setLimit] = useState(PAGE);
  const { data: tracks } = useTracks();
  const { data: bots } = useBots();
  const savedOnly = filters.from === SAVED;
  const { data, isLoading, isError } = useFindings(filters, limit);
  const [showLong, setShowLong] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const phone = useIsPhone();
  const counts = data?.counts;
  const oneRun = filters.run && filters.run !== "last";
  const runName = oneRun ? data?.items[0]?.run_name : null;
  const look = lookIds(data?.items ?? []);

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

  // Saved searches find board jobs, not bot finds: their own short list.
  if (savedOnly)
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">{fromSelect}</div>
        <SavedSearchResults />
      </div>
    );

  // A phone: the four selects fold behind one Filters button.
  const narrowed =
    [filters.from, filters.run, filters.track].filter(Boolean).length +
    (filters.sort === "newest" ? 1 : 0);
  return (
    <div className="space-y-4">
      {phone && (
        <Button
          variant="outline"
          className="min-h-11 gap-1.5"
          aria-expanded={showFilters}
          onClick={() => setShowFilters((s) => !s)}
        >
          <SlidersHorizontal aria-hidden />
          Filters
          {narrowed > 0 && <span className="tabular-nums"> · {narrowed}</span>}
        </Button>
      )}
      {(!phone || showFilters) && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {fromSelect}
          <Select
            value={filters.run ?? ALL}
            onValueChange={(v) => setFilters({ run: v === ALL ? null : v })}
          >
            <SelectTrigger aria-label="Which runs">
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
            <SelectTrigger aria-label="Résumé type">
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
            <SelectTrigger aria-label="Sort">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="fit">Best fit first</SelectItem>
              <SelectItem value="newest">Newest first</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      <div role="group" aria-label="Show" className="flex flex-wrap gap-1.5">
        {STATUSES.map((s) => (
          <Button
            key={s}
            size="sm"
            variant={filters.status === s ? "default" : "outline"}
            aria-pressed={filters.status === s}
            aria-label={counts ? `${STATUS_LABEL[s]} ${counts[s]}` : undefined}
            className="pointer-coarse:min-h-11"
            onClick={() => setFilters({ status: s })}
          >
            {STATUS_LABEL[s]}
            {counts && <span className="tabular-nums"> {counts[s]}</span>}
          </Button>
        ))}
      </div>

      {isLoading && <Skeleton className="h-40" />}
      {isError && (
        <p className="text-sm text-destructive">
          Couldn't load the jobs. Try again.
        </p>
      )}
      {data && data.items.length === 0 && (
        <div className="space-y-3 rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          <p>{empty(filters)}</p>
          {filters.status === "new" && <RunABot />}
        </div>
      )}

      {/* Smart boost on: the AI looks again at the top ones (050 F). */}
      {look.length > 0 && <SecondLookButton ids={look} className="min-h-11 gap-1.5 max-md:w-full" />}

      {phone && data?.items.some((f) => f.status === "new") && (
        <p className="text-xs text-muted-foreground">
          Swipe a job right to save it to My Jobs, left to skip.
        </p>
      )}
      {data &&
        data.items.length > 0 &&
        (filters.sort === "newest" ? (
          <FindingList items={data.items} showRun={!filters.run} />
        ) : (
          BANDS.map((band) => {
            const items = data.items.filter((i) => i.band === band);
            if (!items.length) return null;
            // Long shots fold under New only, and only below other jobs: a
            // tab of nothing but long shots (Hidden, Skipped) shows them, so
            // its count and its list always agree (spec 054).
            const foldable =
              band === "long_shot" &&
              filters.status === "new" &&
              data.items.some((i) => i.band !== "long_shot");
            const folded = foldable && !showLong;
            return (
              <section key={band} className="space-y-2">
                <button
                  type="button"
                  className="flex w-full items-baseline gap-2 text-left pointer-coarse:min-h-11"
                  aria-expanded={foldable ? !folded : undefined}
                  onClick={foldable ? () => setShowLong(!showLong) : undefined}
                  disabled={!foldable}
                >
                  {foldable &&
                    (folded ? (
                      <ChevronRight
                        className="h-4 w-4 self-center"
                        aria-hidden
                      />
                    ) : (
                      <ChevronDown
                        className="h-4 w-4 self-center"
                        aria-hidden
                      />
                    ))}
                  <h3 className="font-semibold">
                    {BAND_LABEL[band]}{" "}
                    <span className="tabular-nums text-muted-foreground">
                      {counts?.[band] ?? items.length}
                    </span>
                  </h3>
                  <span className="text-xs text-muted-foreground">
                    {BAND_HINT[band]}
                  </span>
                </button>
                {!folded && (
                  <FindingList items={items} showRun={!filters.run} />
                )}
              </section>
            );
          })
        ))}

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
      {!filters.from && filters.status === "new" && <SavedSearchResults quiet />}
    </div>
  );
}

function empty(f: FindingFilters): string {
  const where = f.run === "last" ? " from the last run" : "";
  if (f.status === "new") return `No new jobs${where}. Your bots look on their schedule.`;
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
        {start.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <Play aria-hidden />}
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

function FindingList({
  items,
  showRun,
}: {
  items: FindingItem[];
  showRun: boolean;
}) {
  return (
    <ul className="divide-y overflow-hidden rounded-lg border bg-card">
      {items.map((f) => (
        <FindingCard key={f.id} finding={f} showRun={showRun} />
      ))}
    </ul>
  );
}

/** The one toast a results list shows at a time (069 A). */
const RESULT_TOAST = "bot-result";

const linkClass =
  "inline-flex items-center gap-1 text-sm text-primary underline-offset-2 hover:underline pointer-coarse:min-h-11 max-md:min-h-11";
/** A phone gets finger-sized buttons (44px) even with a mouse. */
const big = "pointer-coarse:min-h-11 max-md:h-11 max-md:px-5 max-md:text-sm";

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
  const facts = findingFacts(f);
  const title = f.title || "Untitled job (open it to see)";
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
      .mutateAsync(anyway ? { findingId: f.id, anyway: true } : { findingId: f.id })
      .then((r) => {
        if (r.already) {
          toast("Already in My Jobs", {
            id: RESULT_TOAST,
            description: f.title,
            cancel: r.job_listing_id
              ? { label: "Open", onClick: () => navigate(`/jobs/${r.job_listing_id}`) }
              : undefined,
          });
          return;
        }
        // One Saved toast everywhere (spec 066): where it went, Open, Undo.
        savedToast({
          id: RESULT_TOAST,
          folder: r.folder.name,
          listingId: r.job_listing_id,
          title: anyway ? "The full posting is added when you open it." : f.title,
          open: navigate,
          onUndo: () =>
            unsave
              .mutateAsync(f.id)
              .then(() => setKept(false))
              .catch((e) => toast.error(errorText(e, "Couldn't undo. Try again."))),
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
        "space-y-1.5 bg-card p-3 sm:p-4",
        phone && f.status === "new" && "touch-pan-y select-none",
        !swipe.dragging && "transition-transform",
      )}
      style={swipe.style}
      {...swipe.handlers}
    >
      <div className="flex items-start gap-3">
        <Badge
          variant={f.band === "long_shot" ? "secondary" : "default"}
          className={`shrink-0 tabular-nums ${BAND_STYLE[f.band]}`}
          title={`Claude's fit score, against your bar of ${f.min_fit}`}
        >
          {f.fit}/10
        </Badge>
        <div className="min-w-0 flex-1">
          {f.status === "saved" && f.job_listing_id ? (
            <Link
              to={`/jobs/${f.job_listing_id}`}
              className="font-medium text-primary underline-offset-2 hover:underline"
            >
              {title}
            </Link>
          ) : (
            // Look before you act (spec 050): the title opens the posting.
            <a
              href={f.url}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium break-words underline-offset-2 hover:underline"
            >
              {title}
            </a>
          )}
          <p className="text-sm text-muted-foreground break-words">
            {[f.company, facts].filter(Boolean).join(" · ")}
          </p>
          {f.facts_from === "claude" && f.title && (
            <p className="text-xs text-muted-foreground">As Claude read it</p>
          )}
        </div>
      </div>
      {f.app_note ? (
        <p className="text-xs text-muted-foreground">{f.app_note}</p>
      ) : (
        // Hidden: say why, so every hidden job can be told apart (spec 054).
        f.status === "hidden" && (
          <p className="text-xs text-muted-foreground">Hidden: {OUTCOME_LABEL[f.outcome]}</p>
        )
      )}
      <AiNote note={f.ai_note} />
      {(f.why_fit || f.gaps) && (
        <div className="space-y-0.5 text-xs">
          {f.why_fit && (
            <p>
              <span className="font-medium">Why it fits · </span>
              {f.why_fit}
            </p>
          )}
          {f.gaps && (
            <p>
              <span className="font-medium">Gaps · </span>
              {f.gaps}
            </p>
          )}
        </div>
      )}
      {showRun && f.run_name && (
        <p className="text-xs text-muted-foreground">Found by {f.run_name}</p>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-1">
        {f.status === "new" && f.can_save && (
          <Button
            size="sm"
            className={cn("gap-1.5", big)}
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
            variant="outline"
            className={cn("gap-1.5", big)}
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
          <a
            href={f.url}
            target="_blank"
            rel="noopener noreferrer"
            className={linkClass}
          >
            {f.status === "new" && !f.can_save ? "Open and press Save" : "Open"}
            <ExternalLink className="h-3.5 w-3.5" aria-hidden />
          </a>
        )}
        {f.status === "new" && (
          <Button
            size="sm"
            variant="outline"
            className={big}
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
