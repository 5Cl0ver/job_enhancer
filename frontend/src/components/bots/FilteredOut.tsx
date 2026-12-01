/**
 * The Filtered-out bin (spec 046 E, FR-028): every job a run left out,
 * grouped by reason, each with its own why — and one tap to change the rule
 * that dropped it ("Allow “Lead” titles for IT Support", "Lower minimum pay
 * to $40,000 a year"). Nothing changes until the user taps.
 */
import { useState } from "react";
import { ExternalLink, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { LevelWords } from "@/components/bots/LevelWords";
import { errorText } from "@/components/scout/errorText";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useBotDrops, useRuleChange, useUpdateBot } from "@/hooks/useBots";
import { useUpdateTrack } from "@/hooks/useScout";
import {
  type Bot,
  dropFix,
  groupDrops,
  inUse,
  type RuleInput,
  type Undo,
  undoOf,
} from "@/lib/bots";
import type { Track } from "@/lib/scout";

const SHOWN = 3;

export function FilteredOut({
  runId,
  bot,
  track,
}: {
  runId: string;
  bot?: Bot | null;
  track?: Track | null;
}) {
  const { data, isLoading, isError } = useBotDrops(runId);
  const change = useRuleChange();
  const updateBot = useUpdateBot();
  const updateTrack = useUpdateTrack();
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [done, setDone] = useState<Set<string>>(new Set());

  if (isLoading) return <Skeleton className="h-40 w-full" />;
  if (isError) return <p className="text-sm text-destructive">Couldn't load what was left out.</p>;
  const groups = groupDrops(data?.items ?? []);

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
        groups.map((g) => {
          const fixes = new Map<string, RuleInput>();
          if (bot) {
            for (const d of g.items) {
              const fix = dropFix(d, inUse(bot), track?.name);
              if (fix && fixes.size < 3) fixes.set(fix.label, fix.rule);
            }
          }
          const all = open.has(g.reason);
          const shown = all ? g.items : g.items.slice(0, SHOWN);
          return (
            <section key={g.reason} aria-label={g.label} className="space-y-2 rounded-xl border p-3">
              <h2 className="flex items-baseline justify-between gap-2">
                <span className="font-semibold">{g.label}</span>
                <span className="text-sm text-muted-foreground">{g.items.length}</span>
              </h2>
              {fixes.size > 0 && (
                <div className="flex flex-wrap gap-2">
                  {[...fixes].map(([label, rule]) =>
                    done.has(label) ? (
                      <span key={label} className="text-sm text-emerald-700">
                        ✓ {label}
                      </span>
                    ) : (
                      <Button
                        key={label}
                        size="sm"
                        variant="outline"
                        onClick={() => apply(label, rule)}
                        disabled={change.isPending}
                      >
                        <Wand2 aria-hidden /> {label}
                      </Button>
                    ),
                  )}
                </div>
              )}
              <ul className="divide-y">
                {shown.map((d) => (
                  <li key={d.id} className="py-2 text-sm">
                    <p className="font-medium">
                      {d.title}
                      <span className="font-normal text-muted-foreground"> · {d.company}</span>
                    </p>
                    <p className="text-muted-foreground">{d.why}</p>
                    {d.url && (
                      <a
                        href={d.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                      >
                        Open <ExternalLink className="h-3 w-3" aria-hidden />
                      </a>
                    )}
                  </li>
                ))}
              </ul>
              {g.items.length > SHOWN && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setOpen((s) => {
                      const n = new Set(s);
                      if (all) n.delete(g.reason);
                      else n.add(g.reason);
                      return n;
                    })
                  }
                >
                  {all ? "Show fewer" : `Show all ${g.items.length}`}
                </Button>
              )}
            </section>
          );
        })
      )}
      {track && <LevelWords track={track} />}
    </div>
  );
}
