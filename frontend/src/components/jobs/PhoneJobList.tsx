/**
 * My Jobs on a phone: short rows you can scan with a thumb (about ten to a
 * screen), stage chips with counts in place of the board's columns, one search
 * box, and the filters in a sheet behind one button. Rows are drawn a page at
 * a time. The desktop's card list is SavedJobsBody.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { BookmarkX, Check, Mail, Search, SlidersHorizontal, X } from "lucide-react";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { FolderChip, FolderTag, MoveToDialog, SelectBar } from "@/components/jobs/Folders";
import { useSelection } from "@/hooks/useFolders";
import { OriginLabel } from "@/components/jobs/OriginLabel";
import { NameCheckLine } from "@/components/jobs/RenameJob";
import { CountBadge } from "@/components/layout/PhoneNav";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useJobEmailLatest } from "@/hooks/useEmailAccount";
import { ANY_ORIGIN, useAppliedLink, useJobsParams } from "@/hooks/useJobsParams";
import { useCollections, useSavedJobs } from "@/hooks/useSavedJobs";
import { useShowMore } from "@/hooks/useShowMore";
import { usePipelineStages } from "@/hooks/useTracker";
import {
  NO_FILTERS,
  PAY_OPTIONS,
  filterJobs,
  filtersSet,
  jobTypesIn,
  stageCounts,
  type AppliedFilter,
  type JobFilters,
} from "@/lib/jobFilters";
import { shownStage, stageFor } from "@/lib/boardFilter";
import { ORIGIN_LABEL, originChoices } from "@/lib/origin";
import { readPref, writePref } from "@/lib/prefs";
import { stageTone } from "@/lib/stageStyle";
import { cn, savedWhen } from "@/lib/utils";
import { whereParts } from "@/lib/workplace";
import type { Collection, SavedJob } from "@/types/api";

const ALL = "all";

// Native pickers: the phone's own wheel is easier than a custom menu.
const FIELD =
  "h-11 w-full rounded-md border bg-background px-3 text-base text-foreground focus:outline-none focus:ring-1 focus:ring-ring";

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition-colors",
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "bg-background text-muted-foreground active:bg-accent",
      )}
    >
      {children}
    </button>
  );
}

/**
 * Back from a job (spec 044): the search, filters and scroll as you left
 * them. Kept in this list's own history entry when a row is opened, so only
 * Back brings them again; coming here any other way (a tab, a link, another
 * account after a sign-out) is a fresh entry and starts clean.
 */
type Kept = { typed: JobFilters; scrollY: number };
const keptIn = (state: unknown): Kept | null =>
  (state as { jobsBack?: Kept } | null)?.jobsBack ?? null;

/** How long a press on a row starts picking (spec 051 US4). */
const LONG_PRESS_MS = 500;

/**
 * Press and hold a row to start picking jobs. A finger that moves (a scroll)
 * cancels it; once it fires, the tap that ends the press doesn't open the job.
 */
function useLongPress(onLong: () => void) {
  const timer = useRef<number | null>(null);
  const fired = useRef(false);
  const at = useRef({ x: 0, y: 0 });
  const stop = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => stop, []);
  return {
    onPointerDown: (e: React.PointerEvent) => {
      fired.current = false;
      at.current = { x: e.clientX, y: e.clientY };
      stop();
      timer.current = window.setTimeout(() => {
        timer.current = null;
        fired.current = true;
        navigator.vibrate?.(10);
        onLong();
      }, LONG_PRESS_MS);
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (Math.hypot(e.clientX - at.current.x, e.clientY - at.current.y) > 10) stop();
    },
    onPointerUp: stop,
    onPointerCancel: stop,
    onPointerLeave: stop,
    onContextMenu: (e: React.MouseEvent) => {
      // The phone's own long-press menu (copy link…) would cover the pick.
      if (fired.current || timer.current !== null) e.preventDefault();
    },
    onClick: (e: React.MouseEvent) => {
      if (fired.current) {
        e.preventDefault();
        fired.current = false;
      }
    },
  };
}

function JobRow({
  savedJob,
  stageName,
  hasEmail,
  onOpen,
  folders,
  picking,
  onLongPress,
}: {
  savedJob: SavedJob;
  stageName: string | null;
  /** An email is behind this job's stage; its page shows it first. */
  hasEmail: boolean;
  onOpen: () => void;
  /** The folders, to name this job's on its row (none while one is chosen). */
  folders?: Collection[];
  /** Picking jobs to move (spec 049 F): a tap picks the row instead. */
  picking?: { picked: boolean; onToggle: () => void };
  /** Press and hold: start picking with this job (spec 051 US4). */
  onLongPress: () => void;
}) {
  const press = useLongPress(onLongPress);
  const j = savedJob.job_listing;
  const where = [j.company, ...whereParts(j)].filter(Boolean).join(" · ");
  const when = savedWhen(savedJob);
  const body = (
    <>
      {picking && (
        <span
          aria-hidden
          className={cn(
            "flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2",
            picking.picked ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/40",
          )}
        >
          {picking.picked && <Check className="h-4 w-4" />}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium leading-snug">{j.title}</p>
        <p className="truncate text-sm text-muted-foreground">{where}</p>
        <span className="flex min-w-0 max-w-full gap-2">
          <OriginLabel savedJob={savedJob} className="flex min-w-0" />
          <FolderTag collectionId={savedJob.collection_id} folders={folders} className="flex shrink-0" />
        </span>
        <NameCheckLine savedJob={savedJob} />
      </div>
    </>
  );
  const rowClass =
    "-mx-4 flex min-h-16 select-none items-center gap-3 px-4 py-2.5 [-webkit-touch-callout:none] active:bg-accent";
  return (
    <li>
      {picking ? (
        <button
          type="button"
          role="checkbox"
          aria-checked={picking.picked}
          aria-label={`${j.title}, ${j.company}`}
          onClick={picking.onToggle}
          className={cn(rowClass, "w-[calc(100%+2rem)] text-left")}
        >
          {body}
          <RowEnd savedJob={savedJob} stageName={stageName} hasEmail={hasEmail} when={when} />
        </button>
      ) : (
        <Link
          to={`/jobs/${j.id}`}
          {...press}
          onClick={(e) => {
            press.onClick(e);
            if (!e.defaultPrevented) onOpen();
          }}
          className={rowClass}
        >
          {body}
          <RowEnd savedJob={savedJob} stageName={stageName} hasEmail={hasEmail} when={when} />
        </Link>
      )}
    </li>
  );
}

function RowEnd({
  savedJob,
  stageName,
  hasEmail,
  when,
}: {
  savedJob: SavedJob;
  stageName: string | null;
  hasEmail: boolean;
  when: string | null;
}) {
  const j = savedJob.job_listing;
  return (
    <>
        {hasEmail && (
          <Mail className="h-4 w-4 shrink-0 text-primary" aria-label="Has an email" />
        )}
        <div className="flex max-w-[40%] shrink-0 flex-col items-end gap-1">
          {j.is_expired ? (
            <span className="rounded-full bg-destructive/15 px-2 py-0.5 text-xs font-medium text-destructive">
              Expired
            </span>
          ) : (
            stageName && (
              <span
                className={cn(
                  "max-w-full truncate rounded-full px-2 py-0.5 text-xs font-medium",
                  stageTone(stageName).chip,
                )}
              >
                {stageName}
              </span>
            )
          )}
          {when && <span className="whitespace-nowrap text-[11px] text-muted-foreground">{when}</span>}
        </div>
    </>
  );
}

export function PhoneJobList() {
  // The collection and "where from" live in the address, so other pages can
  // link here.
  const { folder: asked, origin, setFolder, setOrigin, clear } = useJobsParams();
  const collectionsQuery = useCollections();
  const collections = collectionsQuery.data ?? [];
  // A link to a collection that's gone shows everything, not an empty page.
  const folder =
    asked && (!collectionsQuery.data || collections.some((c) => c.id === asked)) ? asked : null;
  const inFolder = folder ? collections.find((c) => c.id === folder) : undefined;
  const jobsQuery = useSavedJobs({ collectionId: folder ?? undefined });
  const { data: stages = [] } = usePipelineStages();
  const { data: emails } = useJobEmailLatest();
  const location = useLocation();
  const navigate = useNavigate();
  const [back] = useState(() => keptIn(location.state));
  const [typed, setTyped] = useState<JobFilters>(back?.typed ?? NO_FILTERS);
  const filters = useMemo(() => ({ ...typed, origin }), [typed, origin]);
  const [stage, setStage] = useState(() => readPref("jobsStage") ?? ALL);
  const [sheetOpen, setSheetOpen] = useState(false);

  const jobs = useMemo(() => jobsQuery.data ?? [], [jobsQuery.data]);
  const filtered = useMemo(() => filterJobs(jobs, filters), [jobs, filters]);
  // A job with no stage yet counts (and shows) in the first stage, as on the
  // board: the stage it's shown in everywhere (shownStage).
  const stageIds = useMemo(() => {
    const first = shownStage(stages, null)?.id;
    return first ? [first, ...stages.map((s) => s.id).filter((id) => id !== first)] : [];
  }, [stages]);
  const counts = useMemo(() => stageCounts(filtered, stageIds), [filtered, stageIds]);
  // Which stage chips show follows every job, not the search, so chips never
  // come and go (and move) while you type (spec 044).
  const allCounts = useMemo(() => stageCounts(jobs, stageIds), [jobs, stageIds]);
  const restored = useRef(false);
  const loaded = !jobsQuery.isLoading;
  useEffect(() => {
    if (restored.current || !loaded || !back?.scrollY) return;
    restored.current = true;
    window.scrollTo(0, back.scrollY);
  }, [loaded, back]);
  const keepPlace = () => {
    // Into this entry, just before the row's link pushes the job's page.
    const jobsBack: Kept = { typed, scrollY: window.scrollY };
    navigate(
      { pathname: location.pathname, search: location.search },
      { replace: true, state: { ...((location.state as object | null) ?? {}), jobsBack } },
    );
  };
  // A remembered stage that has since been deleted falls back to All.
  const active = stages.some((s) => s.id === stage) ? stage : ALL;
  const shown = active === ALL ? filtered : filtered.filter((sj) => stageFor(sj, stageIds) === active);
  const { limit, showMore, moreRef } = useShowMore(
    `${active}|${folder}|${JSON.stringify(filters)}`,
  );
  const stageNames = useMemo(() => new Map(stages.map((s) => [s.id, s.name])), [stages]);
  const jobTypes = useMemo(() => jobTypesIn(jobs), [jobs]);
  const origins = useMemo(() => originChoices(jobs, origin), [jobs, origin]);

  // Picking jobs to move into a folder (spec 049 F).
  const { selecting, setSelecting, picked, toggle, pickAll } = useSelection();
  const [moveOpen, setMoveOpen] = useState(false);
  const pickedJobs = useMemo(() => jobs.filter((sj) => picked.has(sj.id)), [jobs, picked]);

  const set = (patch: Partial<JobFilters>) => setTyped((f) => ({ ...f, ...patch }));
  useAppliedLink(() => set({ applied: "applied" }));
  const chooseStage = (id: string) => {
    setStage(id);
    writePref("jobsStage", id === ALL ? null : id);
  };
  const setCount = filtersSet(filters) + Number(folder !== null);
  const clearAll = () => {
    setTyped(NO_FILTERS);
    clear();
  };

  if (jobsQuery.isError && jobsQuery.data === undefined) {
    return (
      <ErrorState title="Couldn't load your jobs" onRetry={() => jobsQuery.refetch()}>
        The server didn&apos;t answer. Your jobs are safe.
      </ErrorState>
    );
  }

  return (
    <div className={cn(selecting && "pb-16")}>
      {/* The folder you're in (spec 051 US4), pick jobs to move, and the
          folders. */}
      <div className="mb-1 flex min-w-0 items-center gap-1">
        {inFolder ? (
          <div className="min-w-0 flex-1">
            <h2 className="sr-only">My Jobs in {inFolder.name}</h2>
            <FolderChip name={inFolder.name} onClear={() => setFolder(null)} />
          </div>
        ) : (
          <h2 className="flex-1 text-base font-semibold">All jobs</h2>
        )}
        <Button
          variant="ghost"
          className="h-11 px-3 font-semibold text-primary"
          aria-pressed={selecting}
          onClick={() => setSelecting(!selecting)}
        >
          {selecting ? "Done" : "Select"}
        </Button>
        <Button asChild variant="ghost" className="-mr-3 h-11 px-3 font-semibold text-primary">
          <Link to="/jobs/folders">Folders ›</Link>
        </Button>
      </div>
      {/* Stays under the top bar while the rows scroll. */}
      <div className="sticky top-[calc(3rem+env(safe-area-inset-top))] z-20 -mx-4 space-y-2 bg-background px-4 pb-2">
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            {/* A plain text box: a search box adds the phone's own clear (x)
                beside ours (spec 044). */}
            <Input
              type="text"
              inputMode="search"
              enterKeyHint="search"
              value={filters.q}
              onChange={(e) => set({ q: e.target.value })}
              placeholder="Find a job"
              aria-label="Search your jobs"
              className="h-11 pl-9 pr-10"
            />
            {filters.q && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => set({ q: "" })}
                className="absolute right-0 top-0 flex h-11 w-11 items-center justify-center text-muted-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          <Button
            variant="outline"
            className="relative h-11 shrink-0 gap-1.5 px-3"
            onClick={() => setSheetOpen(true)}
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden />
            Filters
            <CountBadge count={setCount} />
          </Button>
        </div>

        {/* The phone's board: one stage at a time, every stage's count in view. */}
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none]">
          <Chip active={active === ALL} onClick={() => chooseStage(ALL)}>
            All <span className="tabular-nums opacity-80">{filtered.length}</span>
          </Chip>
          {stages
            .filter((s) => (allCounts.get(s.id) ?? 0) > 0 || s.id === active)
            .map((s) => (
              <Chip key={s.id} active={active === s.id} onClick={() => chooseStage(s.id)}>
                <span className={cn("h-2 w-2 rounded-full", stageTone(s.name).dot)} aria-hidden />
                {s.name} <span className="tabular-nums opacity-80">{counts.get(s.id) ?? 0}</span>
              </Chip>
            ))}
        </div>
      </div>

      {jobsQuery.isLoading ? (
        <ul className="divide-y" aria-busy aria-label="Loading your jobs">
          {Array.from({ length: 8 }, (_, i) => (
            <li key={i} className="flex min-h-16 flex-col justify-center gap-2 py-2.5">
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-3 w-1/2" />
            </li>
          ))}
        </ul>
      ) : jobs.length === 0 && setCount === 0 && !filters.q ? (
        <EmptyState
          icon={BookmarkX}
          title="No saved jobs yet"
          action={
            <Button asChild>
              <Link to="/find">Find jobs</Link>
            </Button>
          }
        >
          Save a job and it shows up here.
        </EmptyState>
      ) : shown.length === 0 ? (
        <EmptyState
          icon={Search}
          title="No jobs match"
          action={
            <Button
              variant="outline"
              onClick={() => {
                clearAll();
                chooseStage(ALL);
              }}
            >
              Clear search and filters
            </Button>
          }
        />
      ) : (
        <>
          <ul className="divide-y">
            {shown.slice(0, limit).map((sj) => (
              <JobRow
                key={sj.id}
                savedJob={sj}
                hasEmail={emails?.has(sj.id) ?? false}
                onOpen={keepPlace}
                folders={folder ? undefined : collections}
                picking={selecting ? { picked: picked.has(sj.id), onToggle: () => toggle(sj.id) } : undefined}
                onLongPress={() => {
                  setSelecting(true);
                  toggle(sj.id);
                }}
                // The stage is in the chip above when one is chosen.
                stageName={
                  active === ALL ? (stageNames.get(sj.pipeline_stage_id ?? "") ?? null) : null
                }
              />
            ))}
          </ul>
          {shown.length > limit && (
            <button
              key={limit}
              ref={moreRef}
              type="button"
              onClick={showMore}
              className="mt-2 h-11 w-full rounded-md border border-dashed text-sm font-medium text-muted-foreground active:bg-accent"
            >
              Show more ({shown.length - limit} left)
            </button>
          )}
        </>
      )}

      {selecting && (
        <SelectBar
          count={picked.size}
          total={shown.length}
          onPickAll={() => pickAll(shown.map((sj) => sj.id))}
          onMove={() => setMoveOpen(true)}
          onDone={() => setSelecting(false)}
        />
      )}
      <MoveToDialog
        open={moveOpen}
        onOpenChange={setMoveOpen}
        jobs={pickedJobs}
        onMoved={() => setSelecting(false)}
      />

      <Dialog open={sheetOpen} onOpenChange={setSheetOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Filters</DialogTitle>
            <DialogDescription className="sr-only">Narrow down your saved jobs</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <label className="block space-y-1 text-sm font-medium">
              Folder
              <select
                className={FIELD}
                value={folder ?? ""}
                onChange={(e) => setFolder(e.target.value || null)}
              >
                <option value="">All folders</option>
                {collections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            {origins.length > 0 && (
              <label className="block space-y-1 text-sm font-medium">
                Where from
                <select
                  className={FIELD}
                  value={origin}
                  onChange={(e) => setOrigin(e.target.value)}
                >
                  <option value={ANY_ORIGIN}>Anywhere</option>
                  {origins.map((o) => (
                    <option key={o} value={o}>
                      {ORIGIN_LABEL[o]}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="block space-y-1 text-sm font-medium">
              Place
              <input
                className={FIELD}
                placeholder="City or state"
                value={filters.loc}
                onChange={(e) => set({ loc: e.target.value })}
              />
            </label>
            <label className="block space-y-1 text-sm font-medium">
              Pay
              <select
                className={FIELD}
                value={filters.minPay}
                onChange={(e) => set({ minPay: Number(e.target.value) })}
              >
                {PAY_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            {jobTypes.length > 0 && (
              <label className="block space-y-1 text-sm font-medium">
                Type
                <select
                  className={FIELD}
                  value={filters.jobType}
                  onChange={(e) => set({ jobType: e.target.value })}
                >
                  <option value="all">Any type</option>
                  {jobTypes.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="block space-y-1 text-sm font-medium">
              Applied
              <select
                className={FIELD}
                value={filters.applied}
                onChange={(e) => set({ applied: e.target.value as AppliedFilter })}
              >
                <option value="all">Any</option>
                <option value="not">Not yet</option>
                <option value="applied">Applied</option>
              </select>
            </label>
            <button
              type="button"
              aria-pressed={filters.remoteOnly}
              onClick={() => set({ remoteOnly: !filters.remoteOnly })}
              className={cn(
                "h-11 w-full rounded-md border text-base font-medium",
                filters.remoteOnly
                  ? "border-primary bg-primary text-primary-foreground"
                  : "bg-background text-muted-foreground",
              )}
            >
              Remote only
            </button>
          </div>
          <DialogFooter className="flex-row">
            <Button variant="outline" onClick={clearAll} disabled={setCount === 0}>
              Clear
            </Button>
            <Button className="flex-1" onClick={() => setSheetOpen(false)}>
              Show {shown.length} {shown.length === 1 ? "job" : "jobs"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
