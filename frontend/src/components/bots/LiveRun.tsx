/**
 * The live run (spec 046 E, FR-026/031): a checklist per source (✓ read ·
 * new, ⟳ page 2 of 3, ⚠ needs you), a plain feed of what the bot is doing,
 * Pause and Stop always in reach, and at the end a receipt — what it read,
 * how fast, its limits — with the promise next to Stop.
 */
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  CircleDashed,
  CircleSlash,
  Loader2,
  Pause,
  Play,
  RotateCw,
  Square,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { StatusPill } from "@/components/bots/BotBits";
import { errorText } from "@/components/scout/errorText";
import { Button } from "@/components/ui/button";
import { LIVE_MS, useContinueSite, useStopBotRun, useUpdateBot } from "@/hooks/useBots";
import { api } from "@/lib/api";
import {
  type Bot,
  type BotRun,
  checklist,
  dropSummary,
  PROMISE,
  receipt,
  siteLabel,
  type StepState,
} from "@/lib/bots";
import type { RunEvent } from "@/lib/scout";

const ICON: Record<StepState, React.ReactNode> = {
  done: <Check className="h-4 w-4 text-emerald-600" aria-label="Done" />,
  working: <Loader2 className="h-4 w-4 animate-spin text-sky-600" aria-label="Working" />,
  waiting: <CircleDashed className="h-4 w-4 text-muted-foreground" aria-label="Waiting" />,
  needs_you: <AlertTriangle className="h-4 w-4 text-amber-600" aria-label="Needs you" />,
  skipped: <CircleSlash className="h-4 w-4 text-muted-foreground" aria-label="Skipped" />,
  error: <XCircle className="h-4 w-4 text-red-600" aria-label="Problem" />,
};

function useFeed(runId: string, live: boolean) {
  return useQuery({
    queryKey: ["scout-run-log", runId],
    queryFn: () => api.get<RunEvent[]>(`/v1/scout/runs/${runId}/log`),
    refetchInterval: live ? LIVE_MS : false,
  });
}

export function LiveRun({ run, bot }: { run: BotRun; bot?: Bot | null }) {
  const stop = useStopBotRun();
  // Stopped here: it shows as stopped at once, before the run reloads.
  const stopped = run.status === "stopped" || stop.isSuccess;
  const live = run.status === "running" && !stopped;
  const { data: events = [] } = useFeed(run.id, live);
  const pause = useUpdateBot();
  const cont = useContinueSite();
  const steps = checklist(run);

  const doStop = () =>
    stop.mutate(run.id, {
      onSuccess: () => toast.success("Stopped. What it found so far is kept."),
      onError: (e) => toast.error(errorText(e, "Couldn't stop it")),
    });
  // A board this run left out (a check, a page it couldn't read): read it now.
  const doRetry = (site: string) =>
    cont.mutate(site, {
      onSuccess: () =>
        toast.success(
          live
            ? `${siteLabel(site)} is back in this run.`
            : `${siteLabel(site)} will be read next run.`,
        ),
      onError: (e) => toast.error(errorText(e, "Couldn't try it again")),
    });
  const why = dropSummary(run);
  const doPause = () =>
    bot &&
    pause.mutate(
      { id: bot.id, paused: !bot.paused },
      {
        onSuccess: () =>
          toast.success(bot.paused ? "Bot back on" : "Bot paused — no more runs until you resume"),
        onError: (e) => toast.error(errorText(e, "Couldn't change that")),
      },
    );

  return (
    <div className="space-y-5">
      <div className="sticky top-0 z-10 -mx-4 flex flex-wrap items-center gap-2 border-b bg-background/95 px-4 py-2 backdrop-blur md:static md:mx-0 md:rounded-lg md:border">
        <StatusPill
          label={live ? "Working" : stopped ? "Stopped" : "Done"}
          tone={live ? "blue" : "grey"}
        />
        <span className="text-sm text-muted-foreground">
          {run.found} read · {run.kept} kept · {run.great} great
        </span>
        <div className="ml-auto flex gap-2">
          {/* Pause is about the bot's next runs: offered only while this one works. */}
          {bot && live && (
            <Button size="sm" variant="outline" onClick={doPause} disabled={pause.isPending}>
              {bot.paused ? <Play aria-hidden /> : <Pause aria-hidden />}
              {bot.paused ? "Resume bot" : "Pause bot"}
            </Button>
          )}
          {live && (
            <Button size="sm" variant="destructive" onClick={doStop} disabled={stop.isPending}>
              <Square aria-hidden /> Stop
            </Button>
          )}
        </div>
        {why && (
          <p data-testid="drop-summary" className="w-full text-sm">
            {why}
          </p>
        )}
        <p className="w-full text-xs text-muted-foreground">{PROMISE}</p>
      </div>

      {run.needs_you.length > 0 && (
        <section aria-label="Needs you" className="space-y-2">
          {run.needs_you.map((n) => (
            <div
              key={n.site}
              className="flex flex-col gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950/40 sm:flex-row sm:items-center"
            >
              <p className="flex-1">
                {siteLabel(n.site)} wants you to confirm it's you — open its tab, do it, then
                press Continue. Other sources keep going meanwhile.
              </p>
              <Button
                size="sm"
                onClick={() =>
                  cont.mutate(n.site, {
                    onError: (e) => toast.error(errorText(e, "Couldn't continue")),
                  })
                }
                disabled={cont.isPending}
              >
                Continue
              </Button>
            </div>
          ))}
        </section>
      )}

      <section aria-label="Sources" className="space-y-1">
        <h2 className="text-sm font-medium text-muted-foreground">Sources</h2>
        {steps.length === 0 ? (
          <p className="text-sm text-muted-foreground">Starting…</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {steps.map((s) => (
              <li key={s.key} className="flex items-start gap-3 px-3 py-2">
                <span className="mt-0.5">{ICON[s.state]}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium" title={s.label}>
                    {s.label}
                  </span>
                  <span className="block text-sm text-muted-foreground">{s.text}</span>
                </span>
                {s.retrySite && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="min-h-11 sm:min-h-8"
                    onClick={() => doRetry(s.retrySite as string)}
                    disabled={cont.isPending}
                  >
                    <RotateCw aria-hidden /> Try it again
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="What it's doing" className="space-y-1">
        <h2 className="text-sm font-medium text-muted-foreground">What it's doing</h2>
        {events.length === 0 ? (
          <p className="text-sm text-muted-foreground">{live ? "Getting started…" : "Nothing logged."}</p>
        ) : (
          <ol className="max-h-72 space-y-1 overflow-y-auto text-sm" aria-live="polite">
            {[...events].reverse().map((e) => (
              <li key={e.id} className={e.ok ? "" : "text-amber-800 dark:text-amber-300"}>
                <span className="mr-2 tabular-nums text-xs text-muted-foreground">
                  {new Date(e.created_at).toLocaleTimeString(undefined, {
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </span>
                {e.summary}
              </li>
            ))}
          </ol>
        )}
      </section>

      {!live && (
        <section aria-label="Run receipt" className="space-y-1 rounded-lg bg-muted/50 p-3 text-sm">
          <h2 className="font-medium">Receipt</h2>
          {receipt(run, bot).map((line) => (
            <p key={line}>{line}</p>
          ))}
          {run.note && <p className="text-muted-foreground">{run.note}</p>}
          <p className="text-muted-foreground">{PROMISE}</p>
        </section>
      )}
    </div>
  );
}
