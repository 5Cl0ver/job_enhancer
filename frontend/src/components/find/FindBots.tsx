/**
 * Find → Bots (spec 049, US5): every hunter in one list. Your bots first, then
 * "Claude searches for me" (Claude Scout, as a kind of bot), then your saved
 * searches shown as bots, each one tap from becoming a real bot. With no bots
 * yet, one clear way in: "Make your first bot".
 */
import { Link } from "react-router-dom";
import { ChevronRight, Plus, Radar, Sparkles, Trash2 } from "lucide-react";
import { BotCard } from "@/components/bots/BotCard";
import { StatusPill } from "@/components/bots/BotBits";
import { SummarySettings } from "@/components/bots/SummarySettings";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useBotHealth, useBots } from "@/hooks/useBots";
import { useDeleteSavedSearch, useNewMatches } from "@/hooks/useSavedSearches";
import { useUndoRemove } from "@/hooks/useUndoRemove";
import { useRuns, useTracks } from "@/hooks/useScout";
import { PROMISE } from "@/lib/bots";
import { FIND, botFromSearchLink, searchSentence } from "@/lib/find";
import { isOpen, runSummary } from "@/lib/scout";
import type { SearchMatches } from "@/types/api";

/** A finger-sized button on a phone (44px). */
const big = "pointer-coarse:min-h-11 max-md:h-11";

export function FindBots() {
  const { data: bots, isLoading, isError, refetch } = useBots();
  const { data: health = [] } = useBotHealth();
  const { data: tracks = [] } = useTracks();
  const { data: matches } = useNewMatches();
  const name = (id: string) => tracks.find((t) => t.id === id)?.name;

  return (
    <div className="space-y-3">
      {isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-36 w-full" />
          <Skeleton className="h-36 w-full" />
        </div>
      ) : isError ? (
        <div className="rounded-xl border p-6 text-center text-sm">
          <p>Couldn't load your bots. The server may be waking up.</p>
          <Button className={`mt-3 ${big}`} size="sm" variant="outline" onClick={() => void refetch()}>
            Try again
          </Button>
        </div>
      ) : !bots || bots.length === 0 ? (
        <div className="space-y-3 rounded-xl border border-dashed p-8 text-center">
          <Radar className="mx-auto h-10 w-10 text-primary" aria-hidden />
          <h2 className="text-lg font-semibold">Make your first bot</h2>
          <p className="mx-auto max-w-sm text-sm text-muted-foreground">
            Tell it what you're after once. It looks every morning — company job lists first —
            and shows you why each job fits. No AI needed.
          </p>
          <Button asChild size="lg" className="min-h-12">
            <Link to="/bots/new">
              <Plus aria-hidden /> Make your first bot
            </Link>
          </Button>
          <p className="text-xs text-muted-foreground">{PROMISE}</p>
        </div>
      ) : (
        bots.map((b) => (
          <BotCard key={b.id} bot={b} health={health} trackName={name(b.resume_track_id)} />
        ))
      )}

      <ClaudeBotCard />

      {matches?.matches?.map((m) => <SavedSearchBot key={m.search.id} match={m} />)}

      {bots && bots.length > 0 && <SummarySettings />}
    </div>
  );
}

/** "Claude searches for me": Claude Scout, shown as one more bot. */
function ClaudeBotCard() {
  const { data: runs } = useRuns();
  const last = runs?.find((r) => (r.driver ?? "claude") === "claude");
  const working = !!last && isOpen(last);

  return (
    <article
      aria-label="Claude searches for me"
      className="space-y-3 rounded-xl border bg-card p-4 shadow-sm"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-1.5 truncate font-semibold">
            <Sparkles className="h-4 w-4 shrink-0 text-violet-600" aria-hidden />
            Claude searches for me
          </h2>
          <p className="text-sm text-muted-foreground">
            Your connected Claude looks wider on the job boards. You start it from Claude.
          </p>
        </div>
        <StatusPill label={working ? "Working" : "Ready"} tone={working ? "blue" : "grey"} />
      </div>
      <p className="text-sm text-muted-foreground">
        {last ? `Last run: ${runSummary(last)}` : "No runs yet"}
      </p>
      <Button asChild size="sm" variant="outline" className={big}>
        <Link to={FIND.claude}>
          Open <ChevronRight aria-hidden />
        </Link>
      </Button>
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
    <article aria-label={search.name} className="space-y-3 rounded-xl border bg-card p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate font-semibold" title={search.name}>
            {search.name}
          </h2>
          <p className="text-sm text-muted-foreground">
            Saved search on the job boards: {searchSentence(search)} · checked daily
          </p>
        </div>
        <StatusPill label="Saved search" tone="grey" />
      </div>
      <p className="text-sm">
        {new_count > 0 ? (
          <Link
            to={`${FIND.results}?from=saved`}
            className="font-medium text-primary hover:underline"
          >
            {new_count} new since you last looked
          </Link>
        ) : (
          <span className="text-muted-foreground">Nothing new since you last looked</span>
        )}
      </p>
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
