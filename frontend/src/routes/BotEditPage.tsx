/**
 * New bot (/bots/new) and edit bot (/bots/:botId/edit), spec 046 E. A new bot
 * made from a saved search (`?search=<id>`, Find's "Make it a bot", spec 049)
 * starts with that search's title and place; one made from "Titles you'd be
 * good at" (`?titles=a|b`, spec 050 F) starts with those titles.
 */
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { BotEditor } from "@/components/bots/BotEditor";
import { errorText } from "@/components/scout/errorText";
import { Button } from "@/components/ui/button";
import { Page } from "@/components/kit";
import { Skeleton } from "@/components/ui/skeleton";
import { useBots, useDeleteBot } from "@/hooks/useBots";
import { useSavedSearches } from "@/hooks/useSavedSearches";
import { titlesFromLink } from "@/lib/boostWords";
import { FIND, draftFromSearch } from "@/lib/find";

export default function BotEditPage() {
  const { botId } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { data: bots, isLoading } = useBots();
  const fromSearch = !botId ? params.get("search") : null;
  const { data: searches, isLoading: searchesLoading } = useSavedSearches();
  const search = fromSearch ? searches?.find((s) => s.id === fromSearch) : undefined;
  const remove = useDeleteBot();
  const bot = botId ? bots?.find((b) => b.id === botId) : undefined;
  const titles = !botId ? titlesFromLink(params.get("titles")) : [];
  // "Keep finding these" from Search (spec 082 C) also brings its place.
  const place = params.get("place")?.trim();
  const remote = params.get("remote") === "only" ? ("only" as const) : null;
  const prefill = search
    ? draftFromSearch(search)
    : titles.length
      ? {
          titles,
          newTrackName: titles[0],
          ...(place ? { place: { text: place } } : {}),
          ...(remote ? { remote } : place ? { remote: "any" as const } : {}),
        }
      : undefined;

  return (
    <Page
      width="read"
      className="gap-5 md:gap-6"
      barTitle
      // On a phone the top bar has the way back and the name.
      eyebrow={
        <Link to={FIND.bots} className="inline-flex min-h-11 items-center gap-1 hover:text-foreground max-md:hidden">
          <ArrowLeft className="h-4 w-4" aria-hidden /> Find
        </Link>
      }
      title={botId ? "Edit bot" : "New bot"}
      subtitle={search ? `From your saved search “${search.name}”.` : undefined}
    >
      {(botId && isLoading) || (fromSearch && searchesLoading) ? (
        <Skeleton className="h-64 w-full" />
      ) : botId && !bot ? (
        <p className="text-sm text-muted-foreground">That bot is gone.</p>
      ) : (
        <BotEditor
          key={bot?.id ?? search?.id ?? "new"}
          bot={bot}
          prefill={prefill}
        />
      )}
      {bot && (
        <Button
          variant="ghost"
          className="text-destructive"
          disabled={remove.isPending}
          onClick={() => {
            if (!window.confirm(`Delete ${bot.name}? Its past runs stay in history.`)) return;
            remove.mutate(bot.id, {
              onSuccess: () => navigate(FIND.bots),
              onError: (e) => toast.error(errorText(e, "Couldn't delete it")),
            });
          }}
        >
          <Trash2 aria-hidden /> Delete bot
        </Button>
      )}
    </Page>
  );
}
