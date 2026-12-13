/**
 * Find → Bots (spec 049 US5; spec 082 C): every hunter in one list. Your bots
 * first (each with its sources and where they work), "+ New bot", then
 * "Claude searches for me" and your saved searches, each one tap from
 * becoming a real bot. Then the optional "Job boards in your browser" and,
 * lower down, Past runs, the morning summary and "Titles you'd be good at".
 * With no bots yet, one clear way in: "Make your first bot".
 */
import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  ChevronDown,
  ChevronRight,
  History,
  Plus,
  Radar,
  Sparkles,
  Sun,
  Trash2,
} from "lucide-react";
import { BotCard, WhereTag } from "@/components/bots/BotCard";
import { StatusPill } from "@/components/bots/BotBits";
import { SummarySettings } from "@/components/bots/SummarySettings";
import { TitlesCard } from "@/components/bots/TitlesCard";
import {
  BOARDS_ID,
  BoardsNote,
  BrowserBoards,
  showBoards,
} from "@/components/find/BrowserBoards";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useBotHealth, useBots } from "@/hooks/useBots";
import { useDeleteSavedSearch, useNewMatches } from "@/hooks/useSavedSearches";
import { useSmartBoost } from "@/hooks/useSmartBoost";
import { useUndoRemove } from "@/hooks/useUndoRemove";
import { useLastRun, useRuns, useTracks } from "@/hooks/useScout";
import { PROMISE } from "@/lib/bots";
import { FIND, botFromSearchLink, searchSentence } from "@/lib/find";
import { isOpen, runSummary } from "@/lib/scout";
import { cn } from "@/lib/utils";
import type { SearchMatches } from "@/types/api";

/** A finger-sized button on a phone (44px). */
const big = "pointer-coarse:min-h-11 max-md:h-11";
const card = "space-y-4 rounded-card border bg-card p-4 md:p-5";
const rows = "grid grid-cols-[5.5rem_1fr] gap-x-3 gap-y-1.5 text-sm";

export function FindBots() {
  const { data: bots, isLoading, isError, refetch } = useBots();
  const { data: health = [] } = useBotHealth();
  const { data: tracks = [] } = useTracks();
  const { data: matches } = useNewMatches();
  const { data: boost } = useSmartBoost();
  const { hash } = useLocation();
  const boards = !!boost?.browser_boards;
  const name = (id: string) => tracks.find((t) => t.id === id)?.name;

  // "/find/bots#browser-boards" (from a bot's Edit): straight to the extra.
  const loaded = !!boost;
  useEffect(() => {
    if (hash === `#${BOARDS_ID}` && loaded) showBoards();
  }, [hash, loaded]);

  return (
    <div className="max-w-3xl space-y-4">
      <BoardsNote />

      {isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-44 w-full rounded-card" />
          <Skeleton className="h-44 w-full rounded-card" />
        </div>
      ) : isError ? (
        <div className="rounded-card border p-6 text-center text-sm">
          <p>Couldn't load your bots. The server may be waking up.</p>
          <Button
            className={`mt-3 ${big}`}
            size="sm"
            variant="outline"
            onClick={() => void refetch()}
          >
            Try again
          </Button>
        </div>
      ) : !bots || bots.length === 0 ? (
        <div className="space-y-3 rounded-card border border-dashed p-8 text-center">
          <Radar className="mx-auto h-10 w-10 text-primary" aria-hidden />
          <h2 className="text-lg font-semibold">Make your first bot</h2>
          <p className="mx-auto max-w-sm text-sm text-muted-foreground">
            Tell it what you're after once. It looks every morning — company job
            lists first — and shows you why each job fits. No AI needed.
          </p>
          <Button asChild size="lg" className="min-h-12">
            <Link to="/bots/new">
              <Plus aria-hidden /> Make your first bot
            </Link>
          </Button>
          <p className="text-xs text-muted-foreground">{PROMISE}</p>
        </div>
      ) : (
        <>
          {bots.map((b) => (
            <BotCard
              key={b.id}
              bot={b}
              health={health}
              trackName={name(b.resume_track_id)}
              boards={boards}
            />
          ))}
          <Link
            to="/bots/new"
            className="flex min-h-12 items-center justify-center gap-1.5 rounded-card border border-dashed text-[15px] font-medium text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground"
          >
            <Plus className="h-4 w-4" aria-hidden /> New bot
          </Link>
        </>
      )}

      <ClaudeBotCard />

      {matches?.matches?.map((m) => (
        <SavedSearchBot key={m.search.id} match={m} />
      ))}

      <BrowserBoards />

      <MoreAboutBots showSummary={!!bots && bots.length > 0} />
    </div>
  );
}

/** Lower down: Past runs, the morning summary and title ideas, each one
 * tap away instead of filling the page. */
function MoreAboutBots({ showSummary }: { showSummary: boolean }) {
  const [open, setOpen] = useState<"summary" | "titles" | null>(null);
  const toggle = (p: "summary" | "titles") => setOpen(open === p ? null : p);
  const row =
    "flex min-h-13 w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-medium transition-colors hover:bg-accent/60 md:px-5";
  return (
    <div className="space-y-3">
      <ul className="overflow-hidden rounded-card border bg-card [&>li+li]:border-t [&>li+li]:border-divider">
        <li>
          <Link to={FIND.history} className={row}>
            <History className="h-4 w-4 text-quiet" aria-hidden />
            Past runs
            <ChevronRight className="ml-auto h-4 w-4 text-quiet" aria-hidden />
          </Link>
        </li>
        {showSummary && (
          <li>
            <button
              type="button"
              className={row}
              aria-expanded={open === "summary"}
              onClick={() => toggle("summary")}
            >
              <Sun className="h-4 w-4 text-quiet" aria-hidden />
              Morning summary
              <ChevronDown
                className={cn(
                  "ml-auto h-4 w-4 text-quiet transition-transform",
                  open !== "summary" && "-rotate-90",
                )}
                aria-hidden
              />
            </button>
          </li>
        )}
        <li>
          <button
            type="button"
            className={row}
            aria-expanded={open === "titles"}
            onClick={() => toggle("titles")}
          >
            <Sparkles className="h-4 w-4 text-quiet" aria-hidden />
            Titles you&rsquo;d be good at
            <ChevronDown
              className={cn(
                "ml-auto h-4 w-4 text-quiet transition-transform",
                open !== "titles" && "-rotate-90",
              )}
              aria-hidden
            />
          </button>
        </li>
      </ul>
      {open === "summary" && <SummarySettings />}
      {open === "titles" && <TitlesCard />}
    </div>
  );
}

/** "Claude searches for me": Claude Scout, shown as one more bot. Its last
 * run is asked for on its own (spec 082 R2), so "No runs yet" never shows
 * next to one; an older server falls back on the recent runs. */
function ClaudeBotCard() {
  const { data: own } = useLastRun("claude");
  const { data: runs } = useRuns();
  const last = own?.known
    ? own.run
    : runs?.find((r) => (r.driver ?? "claude") === "claude");
  const working = !!last && isOpen(last);

  return (
    <article aria-label="Claude searches for me" className={card}>
      <div className="flex items-start justify-between gap-3">
        <h2 className="flex min-w-0 items-center gap-1.5 truncate text-[17px] font-semibold">
          <Sparkles className="h-4 w-4 shrink-0 text-boost" aria-hidden />
          Claude searches for me
        </h2>
        <StatusPill
          label={working ? "Working" : "Ready"}
          tone={working ? "blue" : "grey"}
        />
      </div>
      <dl className={rows}>
        <dt className="text-quiet">How</dt>
        <dd className="min-w-0">
          Your connected Claude looks wider on the job boards. You start it from
          Claude.
        </dd>
        <dt className="text-quiet">Last run</dt>
        <dd className="min-w-0">
          {last ? (
            runSummary(last)
          ) : (
            <span className="text-muted-foreground">No runs yet</span>
          )}
        </dd>
      </dl>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button asChild size="sm" variant="outline" className={big}>
          <Link to={FIND.claude}>
            Open <ChevronRight aria-hidden />
          </Link>
        </Button>
        <WhereTag where="computer" />
      </div>
    </article>
  );
}

/** A saved search, shown as a bot (it checks the job boards once a day). */
function SavedSearchBot({ match }: { match: SearchMatches }) {
  const remove = useDeleteSavedSearch();
  // Delete waits for the Undo toast to go (spec 050).
  const undo = useUndoRemove({
    scope: "saved-searches",
    path: (id) => `/v1/saved-searches/${id}`,
    remove: (id) => remove.mutateAsync(id),
    failText: "Couldn't delete it",
  });
  const { search, new_count } = match;
  if (undo.hidden.has(search.id)) return null;

  return (
    <article aria-label={search.name} className={card}>
      <div className="flex items-start justify-between gap-3">
        <h2
          className="min-w-0 truncate text-[17px] font-semibold"
          title={search.name}
        >
          {search.name}
        </h2>
        <StatusPill label="Saved search" tone="grey" />
      </div>
      <dl className={rows}>
        <dt className="text-quiet">Looks for</dt>
        <dd className="min-w-0 break-words">
          {searchSentence(search)} · checked daily
        </dd>
        <dt className="text-quiet">New</dt>
        <dd className="min-w-0">
          {new_count > 0 ? (
            <Link
              to={`${FIND.results}?from=saved`}
              className="font-medium text-primary hover:underline"
            >
              {new_count} new since you last looked
            </Link>
          ) : (
            <span className="text-muted-foreground">
              Nothing new since you last looked
            </span>
          )}
        </dd>
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button asChild size="sm" className={big}>
          <Link to={botFromSearchLink(search)}>
            <Radar aria-hidden /> Make it a bot
          </Link>
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className={`text-muted-foreground ${big}`}
          aria-label={`Delete saved search ${search.name}`}
          onClick={() => undo.removeWithUndo(search.id, "Saved search deleted")}
        >
          <Trash2 aria-hidden /> Delete
        </Button>
      </div>
    </article>
  );
}
