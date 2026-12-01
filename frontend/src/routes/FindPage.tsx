/**
 * Find (spec 049, US5): the one place to hunt for jobs. Today on top, then
 * four views, each at its own address so links and the back button work:
 *   Bots      /find          your bots, "Claude searches for me", saved searches
 *   Results   /find/results  one list for all of them (Keep / Skip)
 *   History   /find/history  every run
 *   Job boards /find/boards  search the boards yourself
 * "Claude searches for me" opens its own start page and rules (/find/claude).
 * Old addresses (/search, /bots, /matches) redirect here (lib/find).
 */
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, Plus } from "lucide-react";
import { InfoBubble } from "@/components/common/InfoBubble";
import { FindBots } from "@/components/find/FindBots";
import { TitlesCard } from "@/components/bots/TitlesCard";
import { SaveSearchButton } from "@/components/jobs/SaveSearchButton";
import { SearchBar } from "@/components/jobs/SearchBar";
import { SearchFilters } from "@/components/jobs/SearchFilters";
import { SearchResults } from "@/components/jobs/SearchResults";
import { CountBadge } from "@/components/layout/PhoneNav";
import { ScoutHistory } from "@/components/scout/ScoutHistory";
import { ScoutInstructions } from "@/components/scout/ScoutInstructions";
import { ScoutResults } from "@/components/scout/ScoutResults";
import { ScoutStart } from "@/components/scout/ScoutStart";
import { TodayCard } from "@/components/today/TodayCard";
import { Button } from "@/components/ui/button";
import { useAttention } from "@/hooks/useAttention";
import { FIND, RESUMES_PATH, type FindView } from "@/lib/find";
import { cn } from "@/lib/utils";

const TABS: { view: Exclude<FindView, "claude">; label: string }[] = [
  { view: "bots", label: "Bots" },
  { view: "results", label: "Results" },
  { view: "history", label: "History" },
  { view: "boards", label: "Job boards" },
];

const segment =
  "inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-md px-3 text-sm font-medium transition-colors sm:flex-none";

export function FindPage({ view }: { view: FindView }) {
  const { data: attention } = useAttention();
  // Good fits from Claude waiting to be kept (the same count as the nav).
  const waiting = attention?.scout_review ?? 0;

  return (
    <div className="container mx-auto max-w-5xl space-y-5 md:px-4 md:py-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-md:hidden">
          <h1 className="text-2xl font-bold tracking-tight">Find</h1>
          <p className="text-sm text-muted-foreground">
            Your bots, your saved searches and one list of what they found.
          </p>
        </div>
        {/* The one main action: right on a computer, full width on a phone. */}
        <Button asChild className="min-h-11 max-md:w-full max-md:text-base">
          <Link to="/bots/new">
            <Plus aria-hidden /> New bot
          </Link>
        </Button>
      </div>

      <TodayCard />

      <nav aria-label="Find views" className="flex w-full gap-1 rounded-lg bg-muted p-1 sm:w-fit">
        {TABS.map((t) => {
          const current = view === t.view;
          return (
            <Link
              key={t.view}
              to={FIND[t.view]}
              aria-current={current ? "page" : undefined}
              className={cn(
                segment,
                current
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t.label}
              {t.view === "results" && <CountBadge count={waiting} />}
            </Link>
          );
        })}
      </nav>

      {view === "bots" && (
        <>
          <FindBots />
          {/* Titles from your résumé, one tap from a bot (050 F). */}
          <TitlesCard />
        </>
      )}
      {view === "results" && <ScoutResults />}
      {view === "history" && <ScoutHistory />}
      {view === "boards" && <BoardSearch />}
      {view === "claude" && <ClaudeSearches />}
    </div>
  );
}

/** Job boards: search across several boards yourself, deduplicated. */
function BoardSearch() {
  const [searchParams] = useSearchParams();
  const params = {
    q: searchParams.get("q") ?? undefined,
    location: searchParams.get("location") ?? undefined,
    remote_only: searchParams.get("remote_only") ?? undefined,
    salary_min: searchParams.get("salary_min") ?? undefined,
    salary_max: searchParams.get("salary_max") ?? undefined,
    experience: searchParams.get("experience") ?? undefined,
    job_type: searchParams.get("job_type") ?? undefined,
    page: searchParams.get("page") ?? undefined,
  };

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        Search several job boards at once, without repeats. Save a search and it checks every day.
      </p>
      <SearchBar defaultQuery={params.q ?? ""} defaultLocation={params.location ?? ""} />
      {params.q && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SearchFilters />
          <SaveSearchButton />
        </div>
      )}
      <SearchResults searchParams={params} />
    </div>
  );
}

/** "Claude searches for me": Claude Scout's start page and its rules. */
function ClaudeSearches() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const rules = params.get("view") === "rules";
  const show = (next: "start" | "rules") =>
    setParams(
      (p) => {
        if (next === "rules") p.set("view", "rules");
        else p.delete("view");
        return p;
      },
      { replace: true },
    );

  return (
    <section aria-label="Claude searches for me" className="space-y-4">
      <Link
        to={FIND.bots}
        className="inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden /> All bots
      </Link>
      <div className="space-y-1">
        <h2 className="flex items-center gap-1 text-xl font-semibold">
          Claude searches for me <InfoBubble topic="scout" />
        </h2>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Claude in Chrome searches the job boards for you and brings back what fits. What it
          finds lands in Results; nothing comes back twice.
        </p>
      </div>
      <div role="group" aria-label="Claude's pages" className="flex gap-1 rounded-lg bg-muted p-1 sm:w-fit">
        {(["start", "rules"] as const).map((v) => {
          const current = (v === "rules") === rules;
          return (
            <button
              key={v}
              type="button"
              aria-pressed={current}
              onClick={() => show(v)}
              className={cn(
                segment,
                current
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {v === "start" ? "Start" : "Rules"}
            </button>
          );
        })}
      </div>
      {rules ? (
        <ScoutInstructions />
      ) : (
        <ScoutStart
          onSetUpTypes={() => navigate(RESUMES_PATH)}
          onOpenResults={(runId) =>
            navigate(`${FIND.results}?run=${encodeURIComponent(runId ?? "all")}&status=new`)
          }
        />
      )}
    </section>
  );
}
