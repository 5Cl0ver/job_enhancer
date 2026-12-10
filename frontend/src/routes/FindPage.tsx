/**
 * Find (spec 061, US4): search now, or let a bot look every morning. Three
 * tabs, each at its own address so links and the back button work:
 *   Search   /find/boards   one big search bar, filter chips, Save on every row
 *   My bots  /find          your bots and saved searches; their Results list
 *            /find/results  sits beside them (Bots · Results)
 *   History  /find/history  every run
 * "Claude searches for me" opens its own start page and rules (/find/claude).
 * Old addresses (/search, /bots, /matches) redirect here (lib/find).
 */
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, Plus } from "lucide-react";
import { InfoBubble } from "@/components/common/InfoBubble";
import { FindBots } from "@/components/find/FindBots";
import { TitlesCard } from "@/components/bots/TitlesCard";
import { Page } from "@/components/kit";
import { SaveSearchButton } from "@/components/jobs/SaveSearchButton";
import { SearchBar } from "@/components/jobs/SearchBar";
import { SearchFilters } from "@/components/jobs/SearchFilters";
import { SearchResults } from "@/components/jobs/SearchResults";
import { CountBadge } from "@/components/layout/PhoneNav";
import { ScoutHistory } from "@/components/scout/ScoutHistory";
import { ScoutInstructions } from "@/components/scout/ScoutInstructions";
import { ScoutResults } from "@/components/scout/ScoutResults";
import { ScoutStart } from "@/components/scout/ScoutStart";
import { Button } from "@/components/ui/button";
import { useAttention } from "@/hooks/useAttention";
import { useBots } from "@/hooks/useBots";
import { FIND, RESUMES_PATH, type FindView } from "@/lib/find";
import { cn } from "@/lib/utils";

type Tab = "search" | "bots" | "history";

/** Which tab a view sits under. */
const TAB_OF: Record<FindView, Tab> = {
  boards: "search",
  bots: "bots",
  results: "bots",
  claude: "bots",
  history: "history",
};

const segment =
  "inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-sm font-medium transition-colors sm:flex-none md:min-h-9";

function Tabs({ view }: { view: FindView }) {
  const { data: bots } = useBots();
  const { data: attention } = useAttention();
  // Good fits from Claude waiting to be kept (the same count as the nav).
  const waiting = attention?.scout_review ?? 0;
  const tabs: { tab: Tab; to: string; label: string; badge?: number }[] = [
    { tab: "search", to: FIND.boards, label: "Search" },
    {
      tab: "bots",
      to: FIND.bots,
      label: bots?.length ? `My bots · ${bots.length}` : "My bots",
      badge: waiting,
    },
    { tab: "history", to: FIND.history, label: "History" },
  ];
  return (
    <nav aria-label="Find views" className="flex w-full gap-1 rounded-full bg-secondary p-1 sm:w-fit">
      {tabs.map((t) => {
        const current = TAB_OF[view] === t.tab;
        return (
          <Link
            key={t.tab}
            to={t.to}
            aria-current={current ? "page" : undefined}
            className={cn(
              segment,
              current ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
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
    <Page barTitle title="Find" subtitle="Search now, or let a bot look every morning." action={<Tabs view={view} />}>
      {view === "boards" && <BoardSearch />}
      {(view === "bots" || view === "results") && <MyBots view={view} />}
      {view === "history" && <ScoutHistory />}
      {view === "claude" && <ClaudeSearches />}
    </Page>
  );
}

/** My bots: the bots and saved searches, and one list of what they found. */
function MyBots({ view }: { view: "bots" | "results" }) {
  const { data: attention } = useAttention();
  const waiting = attention?.scout_review ?? 0;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="My bots" className="flex gap-1 rounded-full bg-secondary p-1">
          {(
            [
              ["bots", FIND.bots, "Bots"],
              ["results", FIND.results, "Results"],
            ] as const
          ).map(([v, to, label]) => (
            <Link
              key={v}
              to={to}
              aria-current={view === v ? "page" : undefined}
              className={cn(
                segment,
                view === v ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
              {v === "results" && <CountBadge count={waiting} />}
            </Link>
          ))}
        </div>
        <Button asChild className="min-h-11 max-md:w-full max-md:text-base md:min-h-10">
          <Link to="/bots/new">
            <Plus aria-hidden /> New bot
          </Link>
        </Button>
      </div>
      {view === "bots" ? (
        <>
          <FindBots />
          {/* Titles from your résumé, one tap from a bot (050 F). */}
          <TitlesCard />
        </>
      ) : (
        <ScoutResults />
      )}
    </div>
  );
}

/** Search: one big bar, filter chips, and Save on every result. */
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
    <div className="flex flex-col gap-5">
      <SearchBar
        key={`${params.q ?? ""}|${params.location ?? ""}`}
        defaultQuery={params.q ?? ""}
        defaultLocation={params.location ?? ""}
      />
      {params.q ? (
        <div className="flex min-w-0 flex-col items-start gap-2 md:flex-row md:items-center md:justify-between">
          <SearchFilters />
          <SaveSearchButton />
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          Search several job boards at once, without repeats. Make a search a bot and it looks every
          morning.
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
      <div role="group" aria-label="Claude's pages" className="flex gap-1 rounded-full bg-muted p-1 sm:w-fit">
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
            navigate(`${FIND.results}?run=${encodeURIComponent(runId ?? "all")}&status=new`)
          }
        />
      )}
    </section>
  );
}
