/**
 * Find (spec 082 C): three tabs, no tabs inside tabs, each at its own
 * address so links and the back button work:
 *   For you  /find (and /find/results with its filters)  everything found,
 *            best first
 *   Search   /find/boards   search now; "Keep finding these" makes it a bot
 *   Bots     /find/bots     the bots, Claude searching for you, saved
 *            searches and the optional "Job boards in your browser";
 *            Past runs (/find/history) and Claude's page (/find/claude)
 *            open from here, with a way back
 * Old addresses (/search, /bots, /matches) redirect here (lib/find).
 */
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { InfoBubble } from "@/components/common/InfoBubble";
import { FindBots } from "@/components/find/FindBots";
import { Page } from "@/components/kit";
import { SearchBar } from "@/components/jobs/SearchBar";
import { SearchFilters } from "@/components/jobs/SearchFilters";
import { SearchResults } from "@/components/jobs/SearchResults";
import { CountBadge } from "@/components/layout/PhoneNav";
import { ScoutHistory } from "@/components/scout/ScoutHistory";
import { ScoutInstructions } from "@/components/scout/ScoutInstructions";
import { ScoutResults } from "@/components/scout/ScoutResults";
import { ScoutStart } from "@/components/scout/ScoutStart";
import { useAttention } from "@/hooks/useAttention";
import { FIND, RESUMES_PATH, type FindView } from "@/lib/find";
import { cn } from "@/lib/utils";

type Tab = "for_you" | "search" | "bots";

/** Which tab a view sits under. */
const TAB_OF: Record<FindView, Tab> = {
  home: "for_you",
  results: "for_you",
  boards: "search",
  bots: "bots",
  history: "bots",
  claude: "bots",
};

const segment =
  "inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-4 text-sm font-medium transition-colors md:min-h-9 md:flex-none";

function Tabs({ view }: { view: FindView }) {
  const { data: attention } = useAttention();
  // The one "new" count (spec 082: Best + Possible, never long shots); the
  // same number as the Find badge in the nav.
  const waiting = attention?.scout_review ?? 0;
  const tabs: { tab: Tab; to: string; label: string; badge?: number }[] = [
    { tab: "for_you", to: FIND.home, label: "For you", badge: waiting },
    { tab: "search", to: FIND.boards, label: "Search" },
    { tab: "bots", to: FIND.bots, label: "Bots" },
  ];
  return (
    <nav
      aria-label="Find views"
      className="flex w-full gap-1 rounded-full bg-secondary p-1 md:w-fit"
    >
      {tabs.map((t) => {
        const current = TAB_OF[view] === t.tab;
        return (
          <Link
            key={t.tab}
            to={t.to}
            aria-current={current ? "page" : undefined}
            className={cn(
              segment,
              current
                ? "bg-card text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
            {!!t.badge && <CountBadge count={t.badge} />}
          </Link>
        );
      })}
    </nav>
  );
}

export function FindPage({ view }: { view: FindView }) {
  return (
    <Page barTitle title="Find" className="gap-5 md:gap-7">
      <Tabs view={view} />
      {(view === "home" || view === "results") && <ScoutResults />}
      {view === "boards" && <BoardSearch />}
      {view === "bots" && <FindBots />}
      {view === "history" && <PastRuns />}
      {view === "claude" && <ClaudeSearches />}
    </Page>
  );
}

/** A way back to Bots from a page that opens from it. */
function BackToBots({ label = "Bots" }: { label?: string }) {
  return (
    <Link
      to={FIND.bots}
      className="inline-flex min-h-11 w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="h-4 w-4" aria-hidden /> {label}
    </Link>
  );
}

/** Past runs: every run, opened from Bots. */
function PastRuns() {
  return (
    <section aria-label="Past runs" className="space-y-3">
      <BackToBots />
      <h2 className="text-xl font-semibold">Past runs</h2>
      <ScoutHistory />
    </section>
  );
}

/** Search: one big bar, then the filters; "Keep finding these" sits with
 * the results. */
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
    country: searchParams.get("country") ?? undefined,
  };

  return (
    <div className="flex flex-col gap-4">
      <SearchBar
        key={`${params.q ?? ""}|${params.location ?? ""}`}
        defaultQuery={params.q ?? ""}
        defaultLocation={params.location ?? ""}
      />
      {params.q ? (
        <SearchFilters />
      ) : (
        <p className="text-sm text-muted-foreground">
          Searches the jobs already in the app, without repeats. Like what you
          find? Keep finding these turns it into a bot that looks every morning.
        </p>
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
      <BackToBots label="All bots" />
      <div className="space-y-1">
        <h2 className="flex items-center gap-1 text-xl font-semibold">
          Claude searches for me <InfoBubble topic="scout" />
        </h2>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Claude in Chrome searches the job boards for you and brings back what
          fits. What it finds lands in For you; nothing comes back twice.
        </p>
      </div>
      <div
        role="group"
        aria-label="Claude's pages"
        className="flex gap-1 rounded-full bg-muted p-1 sm:w-fit"
      >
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
                  ? "bg-card text-foreground"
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
            navigate(
              `${FIND.results}?run=${encodeURIComponent(runId ?? "all")}&status=new`,
            )
          }
        />
      )}
    </section>
  );
}
