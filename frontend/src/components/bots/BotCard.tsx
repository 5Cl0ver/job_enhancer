/**
 * Mission control (spec 046 E, FR-025): one card per bot — its name, what it
 * hunts in plain words, a status pill, the last run, the next run, and a
 * health dot per source. Run now / Pause / Edit are one tap.
 */
import { Link, useNavigate } from "react-router-dom";
import { Pause, Pencil, Play, RotateCw } from "lucide-react";
import { toast } from "sonner";
import { HealthDots, StatusPill } from "@/components/bots/BotBits";
import { OfferBanner } from "@/components/bots/OfferBanner";
import { errorText } from "@/components/scout/errorText";
import { Button } from "@/components/ui/button";
import { useStartBot, useUpdateBot } from "@/hooks/useBots";
import {
  type Bot,
  botCardSummary,
  healthDots,
  lastRunLine,
  type SiteHealth,
  statusPill,
  whenWords,
} from "@/lib/bots";

/** A finger-sized button on a phone (44px). */
const big = "pointer-coarse:min-h-11 max-md:h-11";

export function BotCard({
  bot,
  health,
  trackName,
}: {
  bot: Bot;
  health: SiteHealth[];
  trackName?: string;
}) {
  const navigate = useNavigate();
  const start = useStartBot();
  const update = useUpdateBot();
  const pill = statusPill(bot);
  const last = lastRunLine(bot.last_run);
  const running = bot.last_run?.status === "running";

  const runNow = () =>
    start.mutate(bot.id, {
      onSuccess: (run) => navigate(`/bots/runs/${run.id}`),
      onError: (e) => toast.error(errorText(e, "Couldn't start the bot")),
    });
  const togglePause = () =>
    update.mutate(
      { id: bot.id, paused: !bot.paused },
      {
        onSuccess: () => toast.success(bot.paused ? "Bot back on" : "Bot paused"),
        onError: (e) => toast.error(errorText(e, "Couldn't change that")),
      },
    );

  return (
    <article
      className="space-y-3 rounded-xl border bg-card p-4 shadow-sm"
      aria-label={bot.name}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate font-semibold">{bot.name}</h2>
          <p className="text-sm text-muted-foreground">{botCardSummary(bot, trackName)}</p>
        </div>
        <StatusPill {...pill} />
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        {bot.last_run ? (
          <Link
            to={`/bots/runs/${bot.last_run.id}${running ? "" : "?tab=results"}`}
            className="font-medium text-primary hover:underline"
          >
            {running ? "Watch it work" : `Last run: ${last}`}
          </Link>
        ) : (
          <span className="text-muted-foreground">No runs yet</span>
        )}
        {bot.next_run_at && !bot.paused && (
          <span className="text-muted-foreground">Next: {whenWords(bot.next_run_at)}</span>
        )}
      </div>

      <HealthDots dots={healthDots(bot.sources, health)} />
      <OfferBanner botId={bot.id} />

      <div className="flex flex-wrap gap-2">
        <Button size="sm" className={big} onClick={runNow} disabled={start.isPending || running || bot.paused}>
          {running ? (
            <RotateCw className="animate-spin" aria-hidden />
          ) : (
            <Play aria-hidden />
          )}
          {running ? "Running" : "Run now"}
        </Button>
        <Button size="sm" variant="outline" className={big} onClick={togglePause} disabled={update.isPending}>
          {bot.paused ? <Play aria-hidden /> : <Pause aria-hidden />}
          {bot.paused ? "Resume" : "Pause"}
        </Button>
        <Button size="sm" variant="ghost" className={big} asChild>
          <Link to={`/bots/${bot.id}/edit`}>
            <Pencil aria-hidden /> Edit
          </Link>
        </Button>
      </div>
    </article>
  );
}
