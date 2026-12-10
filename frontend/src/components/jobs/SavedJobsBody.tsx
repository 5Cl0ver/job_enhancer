import { useMemo, useRef, useState, type ReactNode } from "react";
import { BookmarkX, Check, X } from "lucide-react";
import { EmailViewer } from "@/components/email/EmailViewer";
import { CollectionSidebar } from "@/components/jobs/CollectionSidebar";
import { MoveToDialog, SelectBar } from "@/components/jobs/Folders";
import { useSelection } from "@/hooks/useFolders";
import { JobCard } from "@/components/jobs/JobCard";
import { JobDetailDialog } from "@/components/tracker/JobDetailDialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useJobEmailLatest } from "@/hooks/useEmailAccount";
import { useMoveJob } from "@/hooks/useMoveJob";
import { ANY_ORIGIN, useAppliedLink, useJobsParams } from "@/hooks/useJobsParams";
import { savedJobPath, useCollections, useSavedJobs, useUnsaveJob } from "@/hooks/useSavedJobs";
import { useShowMore } from "@/hooks/useShowMore";
import { useUndoRemove } from "@/hooks/useUndoRemove";
import {
  NO_FILTERS,
  PAY_OPTIONS,
  filterJobs,
  filtersSet,
  jobTypesIn,
  type AppliedFilter,
  type JobFilters,
} from "@/lib/jobFilters";
import { ORIGIN_LABEL, originChoices } from "@/lib/origin";
import { CARD_CONTROLS, cardClickOpens } from "@/lib/cardClick";
import { cn } from "@/lib/utils";
import type { SavedJob } from "@/types/api";

/** A press on these starts their own action, never a drag of the card (the
 *  title opens the job on a click but may start a drag: data-drag-ok). */
const NO_DRAG = CARD_CONTROLS;
/** The drag carries the job's id under its own type, and no text, so a drop on
 *  a text box or the address bar doesn't paste anything. */
const JOB_DRAG_TYPE = "application/x-job-id";

const inputCls =
  "h-9 rounded-md border bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring";

/** A filter with its name above it, so "Any" is never a guess (spec 044). */
function Labeled({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className={cn("flex flex-col gap-1", className)}>
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

/** The saved-jobs list on a computer (folders + filters + card grid): the
 *  "List" view of My Jobs. A phone gets PhoneJobList instead. */
export function SavedJobsBody() {
  // The collection and "where from" live in the address, so other pages can
  // link here ("In IT Admin", "2 saved to My Jobs › IT Admin").
  const { folder, origin, setFolder, setOrigin } = useJobsParams();
  const { data: collections } = useCollections();
  // A link to a collection that's gone shows everything, not an empty page.
  const selectedCollection =
    folder && (!collections || collections.some((c) => c.id === folder)) ? folder : null;
  const { data: allSaved, isLoading, isError } = useSavedJobs({
    collectionId: selectedCollection ?? undefined,
  });
  const unsaveJob = useUnsaveJob();
  // Remove waits for the Undo toast to go (spec 050), so a mis-tap loses nothing.
  const undo = useUndoRemove({
    scope: "saved-jobs",
    path: savedJobPath,
    remove: (id) => unsaveJob.mutateAsync(id),
    failText: "Couldn't remove the job",
  });
  const savedJobs = useMemo(
    () => (allSaved ?? []).filter((sj) => !undo.hidden.has(sj.id)),
    [allSaved, undo.hidden],
  );
  // Clicking a job opens the same pop-up the board does; its emails open from
  // the card. Ids, so both follow the list as it refreshes.
  const { data: emails } = useJobEmailLatest();
  const [openId, setOpenId] = useState<string | null>(null);
  const [emailFor, setEmailFor] = useState<string | null>(null);
  const openJob = savedJobs.find((sj) => sj.id === openId);
  // Drag a card onto a collection to move it there (spec 043).
  const moveJob = useMoveJob();
  const [dragging, setDragging] = useState<SavedJob | null>(null);
  const pressedOnControl = useRef(false);
  const openEmail = emailFor ? emails?.get(emailFor) : undefined;
  // Picking jobs to move into a folder in one go (spec 049 F).
  const { selecting, setSelecting, picked, toggle, pickAll } = useSelection();
  const [moveOpen, setMoveOpen] = useState(false);
  // One job's own "Move to folder" (spec 051 US4).
  const [moveOne, setMoveOne] = useState<SavedJob | null>(null);

  const [typed, setTyped] = useState<JobFilters>(NO_FILTERS);
  const filters = useMemo(() => ({ ...typed, origin }), [typed, origin]);
  const set = (patch: Partial<JobFilters>) => setTyped((f) => ({ ...f, ...patch }));
  useAppliedLink(() => set({ applied: "applied" }));
  const { q, loc, minPay, jobType, applied, remoteOnly } = filters;
  const origins = useMemo(() => originChoices(savedJobs, origin), [savedJobs, origin]);

  // Job-type choices come from what's actually in the list.
  const jobTypes = useMemo(() => jobTypesIn(savedJobs), [savedJobs]);
  const filtered = useMemo(() => filterJobs(savedJobs, filters), [savedJobs, filters]);
  // Cards are drawn a page at a time; hundreds at once made the page crawl.
  const { limit, showMore, moreRef } = useShowMore(
    `${selectedCollection}|${JSON.stringify(filters)}`,
  );

  const activeFilters = !!q || filtersSet(filters) > 0;
  const clearFilters = () => {
    setTyped(NO_FILTERS);
    setOrigin(ANY_ORIGIN);
  };

  return (
    <div className="flex flex-col gap-4 md:flex-row md:gap-6">
      <CollectionSidebar
        selectedId={selectedCollection}
        onSelect={setFolder}
        dragging={dragging}
        onDropJob={(col) => {
          if (dragging) moveJob(dragging, col);
          setDragging(null);
        }}
      />

      <main className="min-w-0 flex-1">
        {/* Filter bar: every filter says what it is, and Clear keeps its
            place (hidden, not removed) so nothing shifts under the cursor. */}
        <div className="mb-4 flex flex-wrap items-end gap-2">
          <Labeled label="Search" className="w-full min-w-[160px] sm:w-auto sm:flex-1">
            <input
              className={`${inputCls} w-full`}
              placeholder="Title, company or words"
              value={q}
              onChange={(e) => set({ q: e.target.value })}
            />
          </Labeled>
          <Labeled label="Place">
            <input
              className={`${inputCls} w-32`}
              placeholder="City or state"
              value={loc}
              onChange={(e) => set({ loc: e.target.value })}
            />
          </Labeled>
          <Labeled label="Pay">
            <select className={inputCls} value={minPay} onChange={(e) => set({ minPay: Number(e.target.value) })}>
              {PAY_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </Labeled>
          {jobTypes.length > 0 && (
            <Labeled label="Type">
              <select className={inputCls} value={jobType} onChange={(e) => set({ jobType: e.target.value })}>
                <option value="all">Any type</option>
                {jobTypes.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </Labeled>
          )}
          <Labeled label="Applied">
            <select
              className={inputCls}
              value={applied}
              onChange={(e) => set({ applied: e.target.value as AppliedFilter })}
            >
              <option value="all">Any</option>
              <option value="not">Not yet</option>
              <option value="applied">Applied</option>
            </select>
          </Labeled>
          {origins.length > 0 && (
            <Labeled label="Where from">
              <select className={inputCls} value={origin} onChange={(e) => setOrigin(e.target.value)}>
                <option value={ANY_ORIGIN}>Anywhere</option>
                {origins.map((o) => (
                  <option key={o} value={o}>
                    {ORIGIN_LABEL[o]}
                  </option>
                ))}
              </select>
            </Labeled>
          )}
          <button
            type="button"
            aria-pressed={remoteOnly}
            onClick={() => set({ remoteOnly: !remoteOnly })}
            className={`h-9 rounded-md border px-3 text-sm font-medium ${
              remoteOnly
                ? "bg-primary text-primary-foreground"
                : "bg-background text-muted-foreground hover:bg-accent"
            }`}
          >
            Remote only
          </button>
          <button
            type="button"
            onClick={clearFilters}
            aria-hidden={!activeFilters}
            tabIndex={activeFilters ? undefined : -1}
            className={cn(
              "flex h-9 items-center gap-1 rounded-md px-2 text-sm text-muted-foreground hover:text-foreground",
              !activeFilters && "invisible",
            )}
          >
            <X className="h-3.5 w-3.5" /> Clear
          </button>
        </div>

        {isLoading ? (
          <div className="grid gap-4 sm:grid-cols-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-52 rounded-lg" />
            ))}
          </div>
        ) : isError ? (
          <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-6 text-center text-sm text-destructive">
            Failed to load saved jobs.
          </div>
        ) : savedJobs.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
            <BookmarkX className="h-12 w-12 text-muted-foreground/50" />
            <p className="text-lg font-medium">No saved jobs yet</p>
            <p className="text-sm text-muted-foreground">
              Search for jobs and save the ones you like.
            </p>
            <Button variant="outline" asChild>
              <a href="/find">Find jobs</a>
            </Button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
            <p className="text-sm text-muted-foreground">No jobs match these filters.</p>
            <Button variant="outline" onClick={clearFilters}>
              Clear filters
            </Button>
          </div>
        ) : (
          <>
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                Showing {filtered.length} of {savedJobs.length}
                {!selecting && collections && collections.length > 0 && (
                  <span className="hidden md:inline"> · Drag a job onto a folder, or pick many to move</span>
                )}
              </p>
              <Button
                variant={selecting ? "default" : "outline"}
                size="sm"
                aria-pressed={selecting}
                onClick={() => setSelecting(!selecting)}
              >
                {selecting ? "Done" : "Select"}
              </Button>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {filtered.slice(0, limit).map((sj) =>
                selecting ? (
                  // Picking jobs to move (spec 049 F): a click picks the card.
                  <div
                    key={sj.id}
                    role="checkbox"
                    tabIndex={0}
                    aria-checked={picked.has(sj.id)}
                    aria-label={`${sj.job_listing.title}, ${sj.job_listing.company}`}
                    onClick={() => toggle(sj.id)}
                    onKeyDown={(e) => {
                      if (e.key === " " || e.key === "Enter") {
                        e.preventDefault();
                        toggle(sj.id);
                      }
                    }}
                    className={cn(
                      "relative cursor-pointer rounded-xl text-left outline-offset-2",
                      picked.has(sj.id) && "outline outline-2 outline-primary",
                    )}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "absolute left-2 top-2 z-10 flex h-6 w-6 items-center justify-center rounded-md border-2 bg-background",
                        picked.has(sj.id) && "border-primary bg-primary text-primary-foreground",
                      )}
                    >
                      {picked.has(sj.id) && <Check className="h-4 w-4" />}
                    </span>
                    {/* The card's own buttons sleep while picking. */}
                    <div inert className="pointer-events-none">
                      <JobCard
                        job={sj.job_listing}
                        isSaved
                        applied={!!sj.applied_at}
                        savedJob={sj}
                        folders={selectedCollection ? undefined : collections}
                      />
                    </div>
                  </div>
                ) : (
                <div
                  key={sj.id}
                  draggable
                  aria-roledescription="draggable job"
                  title="Drag onto a folder to move it"
                  onPointerDown={(e) => {
                    const control = (e.target as Element).closest(NO_DRAG);
                    pressedOnControl.current = !!control && !control.hasAttribute("data-drag-ok");
                  }}
                  onDragStart={(e) => {
                    if (pressedOnControl.current) {
                      e.preventDefault();
                      return;
                    }
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData(JOB_DRAG_TYPE, sj.id);
                    e.dataTransfer.setData("text/plain", "");
                    setDragging(sj);
                  }}
                  onDragEnd={() => setDragging(null)}
                  // A click anywhere on the card opens it (spec 044), but on
                  // its own buttons and links, or while selecting text. A
                  // click in a dialog the card opened (a portal: it bubbles
                  // here through React, not the page) isn't on the card.
                  onClick={(e) => {
                    if (cardClickOpens(e.currentTarget, e.target, window.getSelection()?.toString()))
                      setOpenId(sj.id);
                  }}
                  className={cn(
                    "cursor-pointer active:cursor-grabbing",
                    dragging?.id === sj.id && "opacity-50",
                  )}
                  data-dragging={dragging?.id === sj.id ? "true" : undefined}
                >
                  <JobCard
                    job={sj.job_listing}
                    isSaved
                    applied={!!sj.applied_at}
                    savedJobId={sj.id}
                    savedJob={sj}
                    onOpen={() => setOpenId(sj.id)}
                    email={emails?.get(sj.id)}
                    onOpenEmail={() => setEmailFor(sj.id)}
                    onSave={() => undo.removeWithUndo(sj.id, "Job removed")}
                    folders={selectedCollection ? undefined : collections}
                    onMoveToFolder={() => setMoveOne(sj)}
                  />
                </div>
                ),
              )}
            </div>
            {filtered.length > limit && (
              <button
                key={limit}
                ref={moreRef}
                type="button"
                onClick={showMore}
                className="mt-4 h-10 w-full rounded-md border border-dashed text-sm font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                Show more ({filtered.length - limit} left)
              </button>
            )}
            {selecting && (
              <SelectBar
                count={picked.size}
                total={filtered.length}
                onPickAll={() => pickAll(filtered.map((sj) => sj.id))}
                onMove={() => setMoveOpen(true)}
                onDone={() => setSelecting(false)}
              />
            )}
          </>
        )}
      </main>
      <MoveToDialog
        open={moveOpen}
        onOpenChange={setMoveOpen}
        jobs={savedJobs.filter((sj) => picked.has(sj.id))}
        onMoved={() => setSelecting(false)}
      />
      <MoveToDialog open={!!moveOne} onOpenChange={(o) => !o && setMoveOne(null)} jobs={moveOne ? [moveOne] : []} />

      {openJob && (
        <JobDetailDialog
          savedJob={openJob}
          open
          onOpenChange={(open) => !open && setOpenId(null)}
        />
      )}
      <EmailViewer
        eventId={openEmail?.event_id ?? null}
        mailLink={openEmail?.mail_link}
        searchLink={openEmail?.mail_search_link}
        onClose={() => setEmailFor(null)}
      />
    </div>
  );
}
