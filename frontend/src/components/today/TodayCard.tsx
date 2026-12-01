/**
 * Today (spec 049, US5): the one card on top of My Jobs and Find. It merges
 * what used to be three — the bots' Today (046 E), the daily check-in (048 B)
 * and Getting started (019):
 *   • Getting started, until it's done (it includes "Make your first bot")
 *   • Waiting for your OK (requests from your AI)
 *   • New finds: the bots' top 3 with why they fit, Keep in one tap
 *   • Needs you: an open Apply for me, a site check, emails to look at
 *   • Follow-ups due
 * Nothing at all when all is quiet.
 */
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Check, ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { ScoreRing } from "@/components/bots/BotBits";
import { ConfirmTray, usePendingCount } from "@/components/ask/ConfirmTray";
import { NeedsList } from "@/components/ask/NeedsList";
import { GettingStarted, gettingStartedOpen } from "@/components/onboarding/GettingStarted";
import { errorText } from "@/components/scout/errorText";
import { Button } from "@/components/ui/button";
import { useNeedsYou } from "@/hooks/useAssistant";
import { useToday } from "@/hooks/useBots";
import { useOnboarding } from "@/hooks/useOnboarding";
import { useProfile } from "@/hooks/useProfile";
import { useSavedJobs } from "@/hooks/useSavedJobs";
import { useSaveFinding } from "@/hooks/useScout";
import { usePipelineStages } from "@/hooks/useTracker";
import { DEFAULT_FOLLOW_UP_DAYS, findsLine, followUpsDue } from "@/lib/checkIn";
import { FIND } from "@/lib/find";

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </div>
  );
}

export function TodayCard() {
  const { data: today } = useToday();
  const { data: needs } = useNeedsYou();
  const { data: onboarding } = useOnboarding();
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
  const starting = gettingStartedOpen(onboarding);
  if (!starting && finds.length === 0 && needsCount === 0 && pending === 0 && followUps.length === 0)
    return null;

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
  const line = findsLine(today?.counts);

  return (
    <section aria-label="Today" className="space-y-4 rounded-2xl border bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-base font-semibold">Today</h2>
        {line && <span className="text-sm text-muted-foreground">{line}</span>}
      </div>

      {starting && <GettingStarted />}

      {pending > 0 && <ConfirmTray quiet />}

      <div className="grid gap-4 md:grid-cols-[repeat(auto-fit,minmax(16rem,1fr))]">
        {finds.length > 0 && (
          <Part title="New finds">
            <ul className="space-y-2">
              {finds.map((j) => (
                <li key={j.id} className="flex items-center gap-3 rounded-xl bg-muted/50 p-2.5">
                  <ScoreRing score={j.fit} size={40} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{j.title}</p>
                    <p className="truncate text-xs text-muted-foreground">{j.company}</p>
                    {j.why.length > 0 && (
                      <p className="truncate text-xs text-emerald-700 dark:text-emerald-400">
                        + {j.why.join(" · ")}
                      </p>
                    )}
                  </div>
                  {kept.has(j.id) ? (
                    <span className="inline-flex min-h-11 items-center gap-1 text-sm text-emerald-700">
                      <Check className="h-4 w-4" aria-hidden /> Kept
                    </span>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      className="min-h-11"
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
            <Link
              to={`${FIND.results}?status=new`}
              className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary hover:underline"
            >
              {today && today.counts.new > finds.length
                ? `See all ${today.counts.new} in Find`
                : "See them in Find"}
              <ChevronRight className="h-4 w-4" aria-hidden />
            </Link>
          </Part>
        )}

        {needsCount > 0 && (
          <Part title="Needs you">
            <NeedsList quiet />
          </Part>
        )}

        {followUps.length > 0 && (
          <Part title="Follow-ups">
            <ul className="space-y-2">
              {followUps.map(({ job, label }) => (
                <li key={job.id} className="flex items-center gap-3 rounded-xl bg-muted/50 p-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{job.job_listing?.title}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {job.job_listing?.company} · {label}
                    </p>
                  </div>
                  <Button asChild size="sm" variant="outline" className="min-h-11 shrink-0 gap-1">
                    <Link to={`/jobs/${job.job_listing_id}`}>
                      Open <ChevronRight className="h-3.5 w-3.5" aria-hidden />
                    </Link>
                  </Button>
                </li>
              ))}
            </ul>
          </Part>
        )}
      </div>
    </section>
  );
}
