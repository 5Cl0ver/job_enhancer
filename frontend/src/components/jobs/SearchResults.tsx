/**
 * Find › Search results (spec 061, US4): one row per job, with Details and a
 * Save on every row, so jobs are saved without opening any of them. Save
 * turns into "Saved ✓" and a toast offers Undo. One plain line above the rows
 * says how many jobs are already in the app and offers to ask the job sites
 * live: free, a few a day, and given back when they find nothing.
 */
import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { formatDistanceToNow } from "date-fns";
import { Bookmark, Check, Loader2, SearchX } from "lucide-react";
import { toast } from "sonner";
import { errorText } from "@/components/scout/errorText";
import { Button } from "@/components/ui/button";
import { useJobSearch, useRefreshSearch } from "@/hooks/useJobs";
import { useSaveJob, useSavedJobs, useUnsaveJob } from "@/hooks/useSavedJobs";
import { useUsage } from "@/hooks/useUsage";
import { FIND } from "@/lib/find";
import { formatSalary } from "@/lib/utils";
import { WORKPLACE_LABEL, workplaceOf } from "@/lib/workplace";
import type { JobListing } from "@/types/api";

interface SearchResultsProps {
  searchParams: {
    q?: string;
    location?: string;
    remote_only?: string;
    salary_min?: string;
    salary_max?: string;
    experience?: string;
    job_type?: string;
    page?: string;
  };
}

/** "Harbor Credit Union · Portland, OR · Hybrid · $28–32/hr · 2 days ago" */
export function resultLine(job: JobListing): string {
  const place = workplaceOf(job);
  const pay = formatSalary(job.salary_min, job.salary_max, job.currency, job.salary_period);
  const age = job.posted_at ? formatDistanceToNow(new Date(job.posted_at), { addSuffix: true }) : null;
  return [job.company, job.location, place && WORKPLACE_LABEL[place], pay ?? "Pay not listed", age]
    .filter(Boolean)
    .join(" · ");
}

/**
 * The live-search line: "12 jobs already in the app. Want more? Ask the job
 * sites directly. Free, 4 of 5 left today, and given back if they find
 * nothing." The owner (never limited) isn't told a count.
 */
function LiveLine({ total, busy, onAsk }: { total: number; busy: boolean; onAsk: () => void }) {
  const { data: usage } = useUsage();
  const k = usage?.kinds?.live_search;
  const counted = !!usage && !usage.exempt && !!k?.on;
  const none = counted && k.left === 0;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] bg-secondary px-4 py-3.5 md:px-5">
      <p className="min-w-0 flex-1 basis-72 text-[15px] text-secondary-foreground" data-testid="live-line">
        <strong className="font-semibold">
          {total === 1 ? "1 job" : `${total} jobs`} already in the app.
        </strong>{" "}
        {none ? (
          <>You&rsquo;ve used today&rsquo;s live searches; more tomorrow.</>
        ) : (
          <>
            Want more? Ask the job sites directly. Free,{" "}
            {counted && (
              <span data-testid="allowance-live_search">
                {k.left} of {k.limit} left today,{" "}
              </span>
            )}
            and given back if they find nothing.
          </>
        )}
      </p>
      <Button variant="outline" className="h-11 gap-1.5 bg-card md:h-9" onClick={onAsk} disabled={busy || none}>
        {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
        {busy ? "Asking…" : "Ask the job sites"}
      </Button>
    </div>
  );
}

/** Save → "Saved ✓", with Undo in the toast (spec 061, FR-103). */
function useSaveWithUndo() {
  const { data: savedJobs } = useSavedJobs();
  const save = useSaveJob();
  const unsave = useUnsaveJob();
  // Saved here, before the list comes back: listing id → saved job id.
  const [mine, setMine] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());

  const savedId = (listingId: string) =>
    mine[listingId] ??
    (Array.isArray(savedJobs) ? savedJobs.find((s) => s.job_listing_id === listingId)?.id : null) ??
    null;

  const mark = (id: string, on: boolean) =>
    setBusy((b) => {
      const next = new Set(b);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const forget = (listingId: string) =>
    setMine((m) => Object.fromEntries(Object.entries(m).filter(([k]) => k !== listingId)));

  const undo = (listingId: string, id: string) => {
    forget(listingId);
    unsave.mutate(id, {
      onError: (e) => {
        setMine((m) => ({ ...m, [listingId]: id }));
        toast.error(errorText(e, "Couldn't undo. Try again."));
      },
    });
  };

  const saveOne = (job: JobListing) => {
    if (busy.has(job.id) || savedId(job.id)) return;
    mark(job.id, true);
    save.mutate(
      { job_listing_id: job.id },
      {
        onSuccess: (sj) => {
          setMine((m) => ({ ...m, [job.id]: sj.id }));
          toast("Saved to My Jobs", {
            description: job.title,
            action: { label: "Undo", onClick: () => undo(job.id, sj.id) },
          });
        },
        onError: (e) => {
          // Already in My Jobs (archived, or the list hadn't loaded yet): it's
          // saved, so say so; nothing to undo.
          if ((e as { status?: number } | null)?.status === 409) {
            setMine((m) => ({ ...m, [job.id]: "existing" }));
            toast("Already in My Jobs", { description: job.title });
            return;
          }
          toast.error(errorText(e, "Couldn't save the job. Try again."));
        },
        onSettled: () => mark(job.id, false),
      },
    );
  };

  return { savedId, saveOne, busy };
}

function ResultRow({
  job,
  saved,
  busy,
  onSave,
}: {
  job: JobListing;
  saved: boolean;
  busy: boolean;
  onSave: () => void;
}) {
  return (
    <li
      aria-label={job.title}
      className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-card border bg-card px-4 py-4 md:px-6 md:py-5"
    >
      <div className="flex min-w-0 flex-1 basis-80 flex-col gap-1.5">
        <Link
          to={`/jobs/${job.id}`}
          className="line-clamp-2 break-words text-[17px] font-semibold hover:underline md:text-lg"
        >
          {job.title}
        </Link>
        <p className="text-[15px] text-muted-foreground">{resultLine(job)}</p>
        {job.is_expired && <p className="text-sm font-medium text-needs">This listing has expired.</p>}
      </div>
      <div className="flex shrink-0 gap-2 max-md:w-full">
        <Button asChild variant="ghost" className="h-11 text-muted-foreground max-md:flex-1 md:h-10">
          <Link to={`/jobs/${job.id}`} aria-label={`Details: ${job.title}`}>
            Details
          </Link>
        </Button>
        {saved ? (
          <span
            data-testid="saved-mark"
            className="inline-flex h-11 min-w-24 items-center justify-center gap-2 rounded-lg bg-done-soft px-4 text-sm font-semibold text-done max-md:flex-1 md:h-10"
          >
            <Check className="h-4 w-4" aria-hidden /> Saved
          </span>
        ) : (
          <Button
            className="h-11 min-w-24 gap-2 max-md:flex-1 md:h-10"
            onClick={onSave}
            disabled={busy}
            aria-label={`Save ${job.title}`}
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Bookmark className="h-4 w-4" aria-hidden />
            )}
            Save
          </Button>
        )}
      </div>
    </li>
  );
}

export function SearchResults({ searchParams }: SearchResultsProps) {
  const navigate = useNavigate();
  const [urlParams] = useSearchParams();
  const query = searchParams.q ?? "";
  const page = Number(searchParams.page ?? 1);

  const params = {
    q: query,
    location: searchParams.location,
    remote_only: searchParams.remote_only === "true",
    salary_min: searchParams.salary_min ? Number(searchParams.salary_min) : undefined,
    salary_max: searchParams.salary_max ? Number(searchParams.salary_max) : undefined,
    experience: searchParams.experience,
    job_type: searchParams.job_type,
    page,
    page_size: 20,
  };
  const { data, isLoading, isError, isFetching } = useJobSearch(params, !!query);
  const refresh = useRefreshSearch();
  const saving = useSaveWithUndo();
  // A "used up" note belongs to the search it came from, not the next one.
  const searchKey = JSON.stringify(params);
  const { reset } = refresh;
  useEffect(() => reset(), [searchKey, reset]);

  if (!query) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
        <SearchX className="h-12 w-12 text-quiet" aria-hidden />
        <p className="text-lg font-medium">Search for your next job</p>
        <p className="text-sm text-muted-foreground">Type a job title, a skill or a company above.</p>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" aria-label="Loading" />
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="rounded-card border border-problem/40 bg-problem-soft p-6 text-center text-sm text-problem">
        Couldn&rsquo;t load results. Try again.
      </div>
    );
  }

  // Today's live searches are used up (these are jobs already in the app), or
  // a live search found nothing and was given back: the server says which.
  const note = refresh.data?.note ?? (data.live === false ? data.note : null);
  const noteBox = note && (
    <p role="status" className="rounded-card border border-needs/30 bg-needs-soft p-3 text-sm text-foreground">
      {note}
    </p>
  );
  const live = <LiveLine total={data.meta.total} busy={refresh.isPending} onAsk={() => refresh.mutate(params)} />;

  if (data.results.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        {live}
        {noteBox}
        <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
          <SearchX className="h-12 w-12 text-quiet" aria-hidden />
          <p className="text-lg font-medium">No jobs found</p>
          <p className="text-sm text-muted-foreground">Try other words or fewer filters, or ask the job sites.</p>
        </div>
      </div>
    );
  }

  const goToPage = (newPage: number) => {
    const next = new URLSearchParams(urlParams.toString());
    next.set("page", String(newPage));
    navigate(`${FIND.boards}?${next.toString()}`);
  };

  return (
    <div className="flex flex-col gap-4">
      {live}
      {noteBox}
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-quiet">
        <span>
          {data.meta.total} result{data.meta.total !== 1 ? "s" : ""} for &ldquo;{query}&rdquo;
          {isFetching && <Loader2 className="ml-2 inline h-3.5 w-3.5 animate-spin" aria-hidden />}
        </span>
        {data.meta.total_pages > 1 && (
          <span>
            Page {data.meta.page} of {data.meta.total_pages}
          </span>
        )}
      </div>

      <ul className="flex flex-col gap-2.5" aria-label="Results">
        {data.results.map((job) => (
          <ResultRow
            key={job.id}
            job={job}
            saved={!!saving.savedId(job.id)}
            busy={saving.busy.has(job.id)}
            onSave={() => saving.saveOne(job)}
          />
        ))}
      </ul>

      {data.meta.total_pages > 1 && (
        <div className="flex justify-center gap-2 pt-2">
          <Button variant="outline" disabled={page <= 1} onClick={() => goToPage(page - 1)}>
            Previous
          </Button>
          <Button variant="outline" disabled={page >= data.meta.total_pages} onClick={() => goToPage(page + 1)}>
            Next
          </Button>
        </div>
      )}
    </div>
  );
}
