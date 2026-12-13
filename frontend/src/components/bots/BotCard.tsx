/**
 * A bot's card (spec 046 E; spec 082 C): its name and a status pill ("Next:
 * Mon 8:00"), labeled rows (Looks for · Where · Last run), one row per
 * source with its health dot and where it works ("Works anywhere" / "Needs
 * your computer"), then Run now, Edit and Pause.
 *
 * With "Job boards in your browser" on, the boards sit in a box of their
 * own. A board waiting for its "confirm it's you" check says so there: on
 * the computer with "1 · Open Indeed" and "2 · Continue", on a phone in words
 * (the check is done on the computer). The other sources keep running, so
 * nothing on the card goes red because of a board.
 */
import { Link, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  ExternalLink,
  Loader2,
  Pause,
  Pencil,
  Play,
  RotateCw,
} from "lucide-react";
import { toast } from "sonner";
import { StatusPill } from "@/components/bots/BotBits";
import { OfferBanner } from "@/components/bots/OfferBanner";
import { errorText } from "@/components/scout/errorText";
import { Button } from "@/components/ui/button";
import { useContinueSite, useStartBot, useUpdateBot } from "@/hooks/useBots";
import { useJobCatcherHere } from "@/hooks/useJobCatcher";
import { api } from "@/lib/api";
import {
  BOARD_HOME,
  type Bot,
  type BotRun,
  inUse,
  lastRunLine,
  placeWords,
  type SiteHealth,
  sourceRows,
  type SourceRow,
  statusPill,
  type Tone,
} from "@/lib/bots";
import { cn } from "@/lib/utils";

const firstUpper = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** A finger-sized button on a phone (44px). */
const big = "pointer-coarse:min-h-11 max-md:h-11";

const DOT: Record<Tone, string> = {
  green: "bg-done",
  yellow: "bg-needs",
  red: "bg-problem",
  grey: "bg-muted-foreground/40",
  blue: "bg-info",
};

/** "Works anywhere" / "Needs your computer". */
export function WhereTag({ where }: { where: "anywhere" | "computer" }) {
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center whitespace-nowrap rounded-full px-2 text-xs font-medium",
        where === "computer"
          ? "bg-needs-soft text-needs"
          : "bg-secondary text-muted-foreground",
      )}
    >
      {where === "computer" ? "Needs your computer" : "Works anywhere"}
    </span>
  );
}

function SourceLine({ row }: { row: SourceRow }) {
  return (
    <li
      data-testid={`source-${row.key}`}
      className="flex min-h-7 items-center justify-between gap-3 text-sm"
    >
      <span className="flex min-w-0 items-center gap-2" title={row.reason}>
        <span
          className={cn("h-2 w-2 shrink-0 rounded-full", DOT[row.tone])}
          aria-hidden
        />
        <span className="min-w-0">
          {row.label}
          <span className="sr-only">: {row.reason}</span>
          {row.tone === "red" && (
            <span className="text-muted-foreground"> · {row.reason}</span>
          )}
        </span>
      </span>
      <WhereTag where={row.where} />
    </li>
  );
}

/** A board waiting for its check: what to do, where it can be done. The
 * buttons show only in a browser with Job Catcher (it opens the board as
 * you); anywhere else, a phone, a tablet or another computer, the words say
 * where to do it. */
function BoardCheck({ row }: { row: SourceRow }) {
  const { data: here } = useJobCatcherHere();
  const go = useContinueSite();
  const name = row.label;
  if (!here)
    return (
      <p className="text-sm">
        {`${name} wants you to confirm it's you. Open Job Enhancer on the computer that has Job Catcher: Open and Continue show there.`}
      </p>
    );
  return (
    <div className="space-y-2">
      <p className="text-sm">{`${name} wants you to confirm it's you.`}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          asChild
          size="sm"
          variant="outline"
          className={cn("gap-1.5 bg-card", big)}
        >
          <a
            href={BOARD_HOME[row.key] ?? "#"}
            target="_blank"
            rel="noopener noreferrer"
          >
            {`1 · Open ${name}`}
            <ExternalLink className="h-3.5 w-3.5" aria-hidden />
          </a>
        </Button>
        <Button
          size="sm"
          className={big}
          disabled={go.isPending}
          onClick={() =>
            go.mutate(row.key, {
              onSuccess: () => toast.success(`Reading ${name} again`),
              onError: (e) =>
                toast.error(errorText(e, "Couldn't continue. Try again.")),
            })
          }
        >
          {go.isPending && <Loader2 className="animate-spin" aria-hidden />}
          {"2 · Continue"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        The other sources keep going without it.
      </p>
    </div>
  );
}

export function BotCard({
  bot,
  health,
  trackName,
  boards = false,
}: {
  bot: Bot;
  health: SiteHealth[];
  trackName?: string;
  /** "Job boards in your browser" is on (spec 082). */
  boards?: boolean;
}) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const start = useStartBot();
  const update = useUpdateBot();
  const pill = statusPill(bot, new Date(), boards);
  const last = lastRunLine(bot.last_run);
  const running = bot.last_run?.status === "running";
  const rows = sourceRows(bot, health, boards);
  const anywhere = rows.filter((r) => r.where === "anywhere");
  const browser = boards ? rows.filter((r) => r.where === "computer") : [];
  const titles = bot.titles.length
    ? bot.titles.join(", ")
    : (trackName ?? "Your résumé type's titles");
  const runLink = bot.last_run
    ? `/bots/runs/${bot.last_run.id}${running ? "" : "?tab=results"}`
    : null;
  // The run page opens with what's known at once (spec 082 plan: no long
  // skeleton): fetched while the finger is on its way.
  const warm = () => {
    if (!bot.last_run) return;
    void qc.prefetchQuery({
      queryKey: ["bot-run", bot.last_run.id],
      queryFn: () => api.get<BotRun>(`/v1/bots/runs/${bot.last_run!.id}`),
      staleTime: 30_000,
    });
  };

  const runNow = () =>
    start.mutate(bot.id, {
      onSuccess: (run) => {
        qc.setQueryData(["bot-run", run.id], run);
        navigate(`/bots/runs/${run.id}`);
      },
      onError: (e) => toast.error(errorText(e, "Couldn't start the bot")),
    });
  const togglePause = () =>
    update.mutate(
      { id: bot.id, paused: !bot.paused },
      {
        onSuccess: () =>
          toast.success(bot.paused ? "Bot back on" : "Bot paused"),
        onError: (e) => toast.error(errorText(e, "Couldn't change that")),
      },
    );

  return (
    <article
      className="space-y-4 rounded-card border bg-card p-4 md:p-5"
      aria-label={bot.name}
    >
      <div className="flex items-start justify-between gap-3">
        <h2 className="min-w-0 truncate text-[17px] font-semibold">
          {bot.name}
        </h2>
        <StatusPill {...pill} />
      </div>

      <dl className="grid grid-cols-[5.5rem_1fr] gap-x-3 gap-y-1.5 text-sm">
        <dt className="text-quiet">Looks for</dt>
        <dd className="min-w-0 break-words">{titles}</dd>
        <dt className="text-quiet">Where</dt>
        <dd className="min-w-0 break-words">{firstUpper(placeWords(inUse(bot)))}</dd>
        <dt className="text-quiet">Last run</dt>
        <dd className="min-w-0">
          {runLink ? (
            <Link
              to={runLink}
              onPointerEnter={warm}
              onFocus={warm}
              className="font-medium text-primary underline underline-offset-2"
            >
              {running ? "Watch it work" : last}
            </Link>
          ) : (
            <span className="text-muted-foreground">No runs yet</span>
          )}
        </dd>
      </dl>

      {anywhere.length > 0 && (
        <ul
          aria-label="Sources"
          className="space-y-1 border-t border-divider pt-3"
        >
          {anywhere.map((r) => (
            <SourceLine key={r.key} row={r} />
          ))}
        </ul>
      )}

      {browser.length > 0 && (
        <div
          aria-label="Job boards in your browser"
          role="group"
          className="space-y-2 rounded-xl bg-secondary/70 p-3"
        >
          <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-quiet">
            Job boards in your browser
          </p>
          <ul className="space-y-1">
            {browser.map((r) => (
              <SourceLine key={r.key} row={r} />
            ))}
          </ul>
          {browser
            .filter((r) => r.needsYou)
            .map((r) => (
              <BoardCheck key={r.key} row={r} />
            ))}
        </div>
      )}

      <OfferBanner botId={bot.id} />

      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          className={cn("max-md:flex-1", big)}
          onClick={runNow}
          disabled={start.isPending || running || bot.paused}
        >
          {running ? (
            <RotateCw className="animate-spin" aria-hidden />
          ) : (
            <Play aria-hidden />
          )}
          {running ? "Running" : "Run now"}
        </Button>
        <Button
          size="sm"
          variant="outline"
          className={cn("max-md:flex-1", big)}
          asChild
        >
          <Link to={`/bots/${bot.id}/edit`}>
            <Pencil aria-hidden /> Edit
          </Link>
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className={cn("text-muted-foreground max-md:flex-1", big)}
          onClick={togglePause}
          disabled={update.isPending}
        >
          {bot.paused ? <Play aria-hidden /> : <Pause aria-hidden />}
          {bot.paused ? "Resume" : "Pause"}
        </Button>
      </div>
    </article>
  );
}
