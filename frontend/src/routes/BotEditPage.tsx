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
  const prefill = search
    ? draftFromSearch(search)
    : titles.length
      ? { titles, newTrackName: titles[0] }
      : undefined;

  return (
    <div className="container mx-auto max-w-2xl space-y-4 md:px-4 md:py-6">
      <Link
        to={FIND.bots}
        className="inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden /> Find
      </Link>
      <h1 className="text-2xl font-bold tracking-tight">{botId ? "Edit bot" : "New bot"}</h1>
      {search && (
        <p className="text-sm text-muted-foreground">From your saved search “{search.name}”.</p>
      )}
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
    </div>
  );
}
