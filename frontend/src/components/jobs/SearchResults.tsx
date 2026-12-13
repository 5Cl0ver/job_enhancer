/**
 * Find › Search results (spec 061, US4; spec 082 C): one row per job, with
 * Details and a Save on every row, so jobs are saved without opening any of
 * them. Save turns into "Saved ✓", a link to the job, and the toast says
 * where it went, with Open and Undo (spec 066). Above the rows: the country
 * the search keeps to (editable, spec 082 R3), "Keep finding these" (the
 * search as a new bot), and one plain line about the live search: what it
 * does, that it's free, how many are left today, given back when it finds
 * nothing. A job whose place couldn't be read says "Place unclear", quietly.
 */
import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { formatDistanceToNow } from "date-fns";
import { Bookmark, Check, Loader2, Radar, SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useJobSearch, useRefreshSearch } from "@/hooks/useJobs";
import { useSaveWithUndo } from "@/hooks/useSaveWithUndo";
import { useSavedJobs } from "@/hooks/useSavedJobs";
import { useUsage } from "@/hooks/useUsage";
import { FIND, keepFindingLink } from "@/lib/find";
import { postingClosed } from "@/lib/postingCheck";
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
    /** "US", "any", or unset (the profile's country when no place is typed). */
    country?: string;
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
 * The live-search line (spec 082 R6): "12 jobs already in the app. A live
 * search asks the job sites for new ones right now, and is given back if it
 * finds nothing." The button names the cost: "Search the job sites live
 * (free, 4 left today)". The owner (never limited) isn't told a count.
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
          <>A live search asks the job sites for new ones right now, and is given back if it finds nothing.</>
        )}
      </p>
      <Button
        variant="outline"
        className="h-auto min-h-11 gap-1.5 whitespace-normal bg-card max-md:w-full md:min-h-9"
        onClick={onAsk}
        disabled={busy || none}
      >
        {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
        {busy ? (
          "Searching the job sites…"
        ) : (
          <span>
            Search the job sites live{" "}
            <span
              className="font-normal text-muted-foreground"
              data-testid={counted ? "allowance-live_search" : undefined}
            >
              ({counted ? `free, ${k.left} left today` : "free"})
            </span>
          </span>
        )}
      </Button>
    </div>
  );
}

/** The country a search keeps to (spec 082 R3), shown and editable: the
 * one asked for, else the profile's when no place is typed; "any" for
 * anywhere. Sets `country` in the address. */
function CountryLine({ country }: { country: string | null | undefined }) {
  const [params, setParams] = useSearchParams();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const asked = params.get("country");
  const set = (value: string | null) => {
    setParams(
      (p) => {
        if (value) p.set("country", value);
        else p.delete("country");
        p.set("page", "1");
        return p;
      },
      { replace: true },
    );
    setEditing(false);
  };
  if (!editing)
    return (
      <span className="inline-flex flex-wrap items-center gap-x-1.5">
        <span data-testid="search-country">{country ? `Jobs in ${country}` : "Jobs anywhere"}</span>
        <button
          type="button"
          className="font-medium text-foreground underline underline-offset-2 pointer-coarse:min-h-11"
          onClick={() => {
            setText(country ?? "");
            setEditing(true);
          }}
        >
          Change
        </button>
      </span>
    );
  return (
    <form
      className="flex w-full flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        set(text.trim() || null);
      }}
    >
      <Input
        aria-label="Country"
        autoFocus
        className="h-11 w-40 md:h-9"
        placeholder="US, Canada…"
        value={text}
        maxLength={60}
        onChange={(e) => setText(e.target.value)}
      />
      <Button type="submit" size="sm" className="h-11 md:h-9">
        Keep to it
      </Button>
      <Button type="button" size="sm" variant="outline" className="h-11 md:h-9" onClick={() => set("any")}>
        Anywhere
      </Button>
      {asked && (
        <Button type="button" size="sm" variant="ghost" className="h-11 md:h-9" onClick={() => set(null)}>
          My country
        </Button>
      )}
    </form>
  );
}

function ResultRow({
  job,
  saved,
  closed = false,
  busy,
  onSave,
}: {
  job: JobListing;
  saved: boolean;
  /** You saved it and its posting looks closed (spec 070 B). */
  closed?: boolean;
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
        <p className="text-[15px] text-muted-foreground">
          {resultLine(job)}
          {job.place_unclear && (
            <>
              {" · "}
              <span className="text-sm text-quiet">Place unclear</span>
            </>
          )}
        </p>
        {job.is_expired && <p className="text-sm font-medium text-needs">This listing has expired.</p>}
        {closed && !job.is_expired && (
          <p data-testid="result-closed" className="text-sm font-medium text-needs">
            Closed: this posting looks closed.
          </p>
        )}
      </div>
      <div className="flex shrink-0 gap-2 max-md:w-full">
        <Button asChild variant="ghost" className="h-11 text-muted-foreground max-md:flex-1 md:h-10">
          <Link to={`/jobs/${job.id}`} aria-label={`Details: ${job.title}`}>
            Details
          </Link>
        </Button>
        {saved ? (
          <Link
            to={`/jobs/${job.id}`}
            data-testid="saved-mark"
            aria-label={`Saved: open ${job.title}`}
            className="inline-flex h-11 min-w-24 items-center justify-center gap-2 rounded-lg bg-done-soft px-4 text-sm font-semibold text-done hover:underline max-md:flex-1 md:h-10"
          >
            <Check className="h-4 w-4" aria-hidden /> Saved
          </Link>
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
    country: searchParams.country,
  };
  const { data, isLoading, isError, isFetching } = useJobSearch(params, !!query);
  const refresh = useRefreshSearch();
  const saving = useSaveWithUndo({ fromFind: true });
  // Your saved jobs whose posting looks closed (spec 070 B): marked here too.
  const { data: savedJobs } = useSavedJobs();
  const closedListings = new Set(
    (Array.isArray(savedJobs) ? savedJobs : []).filter(postingClosed).map((s) => s.job_listing_id),
  );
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
  // "Keep finding these" (spec 082 C): this search as a new bot, filled in.
  const keep = (
    <Button asChild variant="outline" className="h-11 gap-1.5 rounded-full bg-card max-md:w-full md:h-9">
      <Link to={keepFindingLink(query, searchParams.location, searchParams.remote_only === "true")}>
        <Radar className="h-4 w-4" aria-hidden /> Keep finding these
      </Link>
    </Button>
  );
  const head = (count: React.ReactNode) => (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-sm text-quiet">
      <span className="inline-flex min-w-0 flex-wrap items-center gap-x-1.5">
        {count}
        <CountryLine country={data.country} />
      </span>
      {keep}
    </div>
  );

  if (data.results.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        {head(null)}
        {live}
        {noteBox}
        <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
          <SearchX className="h-12 w-12 text-quiet" aria-hidden />
          <p className="text-lg font-medium">No jobs found</p>
          <p className="text-sm text-muted-foreground">
            Try other words or fewer filters, or search the job sites live.
          </p>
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
      {head(
        <span>
          {data.meta.total} result{data.meta.total !== 1 ? "s" : ""} for &ldquo;{query}&rdquo;
          {data.meta.total_pages > 1 && ` · page ${data.meta.page} of ${data.meta.total_pages}`}
          {isFetching && <Loader2 className="ml-2 inline h-3.5 w-3.5 animate-spin" aria-hidden />}
          {" ·"}
        </span>,
      )}
      {live}
      {noteBox}

      <ul className="flex flex-col gap-2.5" aria-label="Results">
        {data.results.map((job) => (
          <ResultRow
            key={job.id}
            job={job}
            saved={!!saving.savedId(job.id)}
            closed={closedListings.has(job.id)}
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
