/**
 * The daily check-in (spec 048 B), on top of My Jobs: your bots' new finds
 * (the top 3, Keep in one tap; the same Today data as Bots, spec 046 E), what
 * needs you (requests waiting for your OK, an open Apply for me, site checks,
 * jobs and emails to look at), and follow-ups due. Hidden when all is quiet.
 */
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Check, ChevronRight, Sun } from "lucide-react";
import { toast } from "sonner";
import { ScoreRing } from "@/components/bots/BotBits";
import { ConfirmTray, usePendingCount } from "@/components/ask/ConfirmTray";
import { NeedsList } from "@/components/ask/NeedsList";
import { errorText } from "@/components/scout/errorText";
import { Button } from "@/components/ui/button";
import { useNeedsYou } from "@/hooks/useAssistant";
import { useToday } from "@/hooks/useBots";
import { useProfile } from "@/hooks/useProfile";
import { useSavedJobs } from "@/hooks/useSavedJobs";
import { useSaveFinding } from "@/hooks/useScout";
import { usePipelineStages } from "@/hooks/useTracker";
import { DEFAULT_FOLLOW_UP_DAYS, followUpsDue } from "@/lib/checkIn";

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
      {children}
    </div>
  );
}

export function CheckInCard() {
  const { data: today } = useToday();
  const { data: needs } = useNeedsYou();
  const pending = usePendingCount();
  const { data: saved = [] } = useSavedJobs();
  const { data: stages = [] } = usePipelineStages();
  const { data: profile } = useProfile();
  const save = useSaveFinding();
  const [kept, setKept] = useState<Set<string>>(new Set());

  const followUps = useMemo(
    () =>
      followUpsDue(
        saved,
        new Map(stages.map((s) => [s.id, s.name])),
        profile?.follow_up_days ?? DEFAULT_FOLLOW_UP_DAYS,
      ),
    [saved, stages, profile?.follow_up_days],
  );
  const finds = today?.top.slice(0, 3) ?? [];
  const needsCount = (needs?.items ?? []).filter((i) => i.kind !== "confirm").length;
  if (finds.length === 0 && needsCount === 0 && pending === 0 && followUps.length === 0) return null;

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
      aria-label="Your check-in"
      className="space-y-4 rounded-xl border bg-gradient-to-br from-amber-50 to-background p-4 dark:from-amber-950/30"
    >
      <div className="flex items-center gap-2">
        <Sun className="h-4 w-4 text-amber-500" aria-hidden />
        <h2 className="font-semibold">Your check-in</h2>
        {today?.headline && <span className="truncate text-sm text-muted-foreground">· {today.headline}</span>}
      </div>

      {pending > 0 && <ConfirmTray quiet />}

      {needsCount > 0 && (
        <Part title="Needs you">
          <NeedsList quiet />
        </Part>
      )}

      {finds.length > 0 && (
        <Part title="New from your bots">
          <ul className="space-y-2">
            {finds.map((j) => (
              <li key={j.id} className="flex items-center gap-3 rounded-lg border bg-card p-3">
                <ScoreRing score={j.fit} size={34} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{j.title}</p>
                  <p className="truncate text-xs text-muted-foreground">{j.company}</p>
                </div>
                {kept.has(j.id) ? (
                  <span className="inline-flex items-center gap-1 text-sm text-emerald-700">
                    <Check className="h-4 w-4" aria-hidden /> Kept
                  </span>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    className="pointer-coarse:h-11"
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
        </Part>
      )}

      {followUps.length > 0 && (
        <Part title="Follow-ups due">
          <ul className="space-y-2">
            {followUps.map(({ job, label }) => (
              <li key={job.id} className="flex items-center gap-3 rounded-lg border bg-card p-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{job.job_listing?.title}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {job.job_listing?.company} · {label}
                  </p>
                </div>
                <Button asChild size="sm" variant="outline" className="shrink-0 gap-1 pointer-coarse:h-11">
                  <Link to={`/jobs/${job.job_listing_id}`}>
                    Open <ChevronRight className="h-3.5 w-3.5" aria-hidden />
                  </Link>
                </Button>
              </li>
            ))}
          </ul>
        </Part>
      )}
    </section>
  );
}
