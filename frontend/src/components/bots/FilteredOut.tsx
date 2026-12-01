/**
 * The Filtered-out bin (spec 046 E, FR-028): every job a run left out,
 * grouped by reason, each with its own why — and one tap to change the rule
 * that dropped it ("Allow “Lead” titles for IT Support", "Lower minimum pay
 * to $40,000 a year"). Nothing changes until the user taps.
 *
 * Counts agree (050 C): each group's number is the run's own count, its jobs
 * load a page at a time ("Show more"), and when fewer are kept to look at
 * than were counted the group says so.
 */
import { useState } from "react";
import { ExternalLink, Loader2, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { LevelWords } from "@/components/bots/LevelWords";
import { errorText } from "@/components/scout/errorText";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useBotDrops, useRuleChange, useUpdateBot } from "@/hooks/useBots";
import { useUpdateTrack } from "@/hooks/useScout";
import {
  type Bot,
  type BotRun,
  dropFix,
  dropGroups,
  type DropReason,
  dropsKeptLine,
  inUse,
  type RuleInput,
  type Undo,
  undoOf,
} from "@/lib/bots";
import type { Track } from "@/lib/scout";

const SHOWN = 3;

export function FilteredOut({
  run,
  bot,
  track,
}: {
  run: Pick<BotRun, "id" | "dropped">;
  bot?: Bot | null;
  track?: Track | null;
}) {
  const change = useRuleChange();
  const updateBot = useUpdateBot();
  const updateTrack = useUpdateTrack();
  const [done, setDone] = useState<Set<string>>(new Set());
  const groups = dropGroups(run.dropped);

  const putBack = async (label: string, undo: Undo) => {
    if (!bot) return;
    try {
      if (undo.rule) await change.mutateAsync({ botId: bot.id, ...undo.rule });
      if (undo.bot) await updateBot.mutateAsync({ id: bot.id, ...undo.bot });
      if (undo.track && track) await updateTrack.mutateAsync({ id: track.id, ...undo.track });
      setDone((s) => {
        const n = new Set(s);
        n.delete(label);
        return n;
      });
      toast.success("Put back as it was");
    } catch (e) {
      toast.error(errorText(e, "Couldn't undo"));
    }
  };

  const apply = (label: string, rule: RuleInput) => {
    if (!bot) return;
    // The previous values, taken before the change.
    const undo = undoOf(rule, { ...bot, ...inUse(bot) }, track);
    change.mutate(
      { botId: bot.id, ...rule },
      {
        onSuccess: () => {
          setDone((s) => new Set(s).add(label));
          toast.success("Changed — the next run uses it", {
            action: undo ? { label: "Undo", onClick: () => void putBack(label, undo) } : undefined,
          });
        },
        onError: (e) => toast.error(errorText(e, "Couldn't change the rule")),
      },
    );
  };

  return (
    <div className="space-y-4">
      {groups.length === 0 ? (
        <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
          Nothing filtered out in this run.
        </p>
      ) : (
        groups.map((g) => (
          <ReasonGroup
            key={g.reason}
            runId={run.id}
            group={g}
            bot={bot}
            trackName={track?.name}
            done={done}
            busy={change.isPending}
            onApply={apply}
          />
        ))
      )}
      {track && <LevelWords track={track} />}
    </div>
  );
}

function ReasonGroup({
  runId,
  group,
  bot,
  trackName,
  done,
  busy,
  onApply,
}: {
  runId: string;
  group: DropReason;
  bot?: Bot | null;
  trackName?: string;
  done: Set<string>;
  busy: boolean;
  onApply: (label: string, rule: RuleInput) => void;
}) {
  const { data, isLoading, isError, refetch, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useBotDrops(runId, group.reason);
  const [all, setAll] = useState(false);
  const items = data?.pages.flatMap((p) => p.items) ?? [];
  const fixes = new Map<string, RuleInput>();
  if (bot) {
    for (const d of items) {
      const fix = dropFix(d, inUse(bot), trackName);
      if (fix && fixes.size < 3) fixes.set(fix.label, fix.rule);
    }
  }
  const shown = all ? items : items.slice(0, SHOWN);
  const kept = dropsKeptLine(group);
  const more = !all ? items.length > SHOWN || hasNextPage : hasNextPage;

  return (
    <section aria-label={group.label} className="space-y-2 rounded-xl border p-3">
      <h2 className="flex items-baseline justify-between gap-2">
        <span className="font-semibold">{group.label}</span>
        <span className="text-sm text-muted-foreground">{group.count}</span>
      </h2>
      {fixes.size > 0 && (
        <div className="flex flex-wrap gap-2">
          {[...fixes].map(([label, rule]) =>
            done.has(label) ? (
              <span key={label} className="text-sm text-emerald-700">
                ✓ {label}
              </span>
            ) : (
              <Button key={label} size="sm" variant="outline" onClick={() => onApply(label, rule)} disabled={busy}>
                <Wand2 aria-hidden /> {label}
              </Button>
            ),
          )}
        </div>
      )}
      {isLoading ? (
        <Skeleton className="h-16 w-full" />
      ) : isError ? (
        <p className="text-sm text-destructive">
          Couldn't load these.{" "}
          <button type="button" className="min-h-11 underline" onClick={() => void refetch()}>
            Try again
          </button>
        </p>
      ) : (
        <ul className="divide-y">
          {shown.map((d) => (
            <li key={d.id} className="py-2 text-sm">
              <p className="font-medium break-words">
                {d.title}
                <span className="font-normal text-muted-foreground"> · {d.company}</span>
              </p>
              <p className="text-muted-foreground">{d.why}</p>
              {d.url && (
                <a
                  href={d.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-11 items-center gap-1 text-xs text-primary hover:underline sm:min-h-0"
                >
                  Open <ExternalLink className="h-3 w-3" aria-hidden />
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
      {kept && <p className="text-xs text-muted-foreground">{kept}</p>}
      <div className="flex flex-wrap gap-2">
        {more && (
          <Button
            size="sm"
            variant="ghost"
            disabled={isFetchingNextPage}
            onClick={() => {
              if (all && hasNextPage) void fetchNextPage();
              else {
                setAll(true);
                if (items.length <= SHOWN && hasNextPage) void fetchNextPage();
              }
            }}
          >
            {isFetchingNextPage && <Loader2 className="animate-spin" aria-hidden />}
            Show more
          </Button>
        )}
        {all && items.length > SHOWN && (
          <Button size="sm" variant="ghost" onClick={() => setAll(false)}>
            Show fewer
          </Button>
        )}
      </div>
    </section>
  );
}
