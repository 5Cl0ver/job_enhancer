/**
 * Today (spec 046 E, FR-030): the morning summary inside the app — the top 3
 * new jobs with their reasons, the counts, anything that needs the user, and
 * Keep in one tap. The same words go out by push and email.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, Check, Sun } from "lucide-react";
import { toast } from "sonner";
import { ScoreRing } from "@/components/bots/BotBits";
import { errorText } from "@/components/scout/errorText";
import { Button } from "@/components/ui/button";
import { useToday } from "@/hooks/useBots";
import { useSaveFinding } from "@/hooks/useScout";

export function TodayCard({
  hideWhenQuiet = false,
  enabled = true,
}: {
  /** On other pages (My Jobs): show only when there's news. */
  hideWhenQuiet?: boolean;
  enabled?: boolean;
}) {
  const { data, isError } = useToday(enabled);
  const save = useSaveFinding();
  const [kept, setKept] = useState<Set<string>>(new Set());
  if (!data || isError) return null;
  const quiet = data.counts.new === 0 && data.needs_you.length === 0;
  if (quiet && hideWhenQuiet) return null;

  const keep = (id: string) =>
    save.mutate(
      { findingId: id },
      {
        onSuccess: () => {
          setKept((s) => new Set(s).add(id));
          toast.success("Kept — it's in My Jobs");
        },
        onError: (e) => toast.error(errorText(e, "Couldn't keep it")),
      },
    );

  return (
    <section
      aria-label="Today"
      className="space-y-3 rounded-xl border bg-gradient-to-br from-amber-50 to-background p-4 dark:from-amber-950/30"
    >
      <div className="flex items-center gap-2">
        <Sun className="h-4 w-4 text-amber-500" aria-hidden />
        <h2 className="font-semibold">Today</h2>
        <span className="text-sm text-muted-foreground">· {data.headline}</span>
      </div>
      {quiet ? (
        <p className="text-sm text-muted-foreground">
          Nothing new in the last day. Your bots keep looking.
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">
          {data.counts.new} new, {data.counts.great} great
          {data.counts.filtered ? `, ${data.counts.filtered} filtered out` : ""}.
        </p>
      )}
      {data.needs_you.map((n) => (
        <p key={n} className="flex items-start gap-2 text-sm text-amber-900 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {n}
        </p>
      ))}
      {data.top.length > 0 && (
        <ul className="space-y-2">
          {data.top.map((j) => (
            <li key={j.id} className="flex items-center gap-3 rounded-lg border bg-card p-3">
              <ScoreRing score={j.fit} size={38} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{j.title}</p>
                <p className="truncate text-sm text-muted-foreground">{j.company}</p>
                {j.why.length > 0 && (
                  <p className="truncate text-xs text-emerald-700 dark:text-emerald-400">
                    + {j.why.join(" · ")}
                  </p>
                )}
              </div>
              {kept.has(j.id) ? (
                <span className="inline-flex items-center gap-1 text-sm text-emerald-700">
                  <Check className="h-4 w-4" aria-hidden /> Kept
                </span>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => keep(j.id)}
                  disabled={save.isPending}
                  aria-label={`Keep ${j.title}`}
                >
                  Keep
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {hideWhenQuiet && (
        <Link to="/bots" className="text-sm font-medium text-primary hover:underline">
          Open Bots
        </Link>
      )}
    </section>
  );
}
