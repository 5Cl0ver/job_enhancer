/**
 * Bots (spec 046 E): mission control. Today's summary on top, then one card
 * per bot, then the morning summary settings. With no bots yet, one clear
 * way in: "Make your first bot".
 */
import { Link } from "react-router-dom";
import { Plus, Radar } from "lucide-react";
import { BotCard } from "@/components/bots/BotCard";
import { SummarySettings } from "@/components/bots/SummarySettings";
import { TodayCard } from "@/components/bots/TodayCard";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useBotHealth, useBots } from "@/hooks/useBots";
import { useTracks } from "@/hooks/useScout";
import { PROMISE } from "@/lib/bots";

export default function BotsPage() {
  const { data: bots, isLoading, isError, refetch } = useBots();
  const { data: health = [] } = useBotHealth();
  const { data: tracks = [] } = useTracks();
  const name = (id: string) => tracks.find((t) => t.id === id)?.name;

  return (
    <div className="container mx-auto max-w-3xl space-y-5 md:px-4 md:py-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight max-md:hidden">Bots</h1>
          <p className="text-sm text-muted-foreground">
            Your bots hunt for jobs on their own and bring back the good ones.
          </p>
        </div>
        {bots && bots.length > 0 && (
          <Button asChild size="sm">
            <Link to="/bots/new">
              <Plus aria-hidden /> New bot
            </Link>
          </Button>
        )}
      </div>

      {isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-36 w-full" />
          <Skeleton className="h-36 w-full" />
        </div>
      ) : isError ? (
        <div className="rounded-xl border p-6 text-center text-sm">
          <p>Couldn't load your bots. The server may be waking up.</p>
          <Button className="mt-3" size="sm" variant="outline" onClick={() => void refetch()}>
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
          <Button asChild size="lg">
            <Link to="/bots/new">
              <Plus aria-hidden /> Make your first bot
            </Link>
          </Button>
          <p className="text-xs text-muted-foreground">{PROMISE}</p>
        </div>
      ) : (
        <>
          <TodayCard />
          <div className="space-y-3">
            {bots.map((b) => (
              <BotCard key={b.id} bot={b} health={health} trackName={name(b.resume_track_id)} />
            ))}
          </div>
          <SummarySettings />
        </>
      )}
    </div>
  );
}
