/**
 * Today (spec 049, US5): the one card on top of My Jobs and Find. It merges
 * what used to be three — the bots' Today (046 E), the daily check-in (048 B)
 * and Getting started (019):
 *   • Getting started, until it's done (it includes "Make your first bot")
 *   • Waiting for your OK (requests from your AI)
 *   • New finds: the bots' top 3 — tap one to see it all, then Save or Skip
 *   • Needs you: an open Apply for me, a site check, emails to look at
 *   • Follow-ups due
 * Nothing at all when all is quiet.
 *
 * Spec 050: look before you act (every find opens in place), one count of
 * found jobs (the same number and words as Needs you and the Results list it
 * opens), and no link to the list you're already on.
 */
import { useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Check, ChevronDown, ChevronRight, ExternalLink, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { AiNote } from "@/components/bots/AiNote";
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
import { savedToast } from "@/hooks/useSaveWithUndo";
import { usePassFinding, useSaveFinding, useUnsaveFinding } from "@/hooks/useScout";
import { usePipelineStages } from "@/hooks/useTracker";
import type { TodayJob } from "@/lib/bots";
import { DEFAULT_FOLLOW_UP_DAYS, findsLine, followUpsDue } from "@/lib/checkIn";
import { FIND } from "@/lib/find";
import { cn } from "@/lib/utils";

/** New finds already list the found jobs: Needs you doesn't repeat them. */
const SHOWN_AS_FINDS = ["results"] as const;
/** Where "See all" goes: Results' New, nothing narrowed (the count's list). */
const RESULTS_NEW = `${FIND.results}?status=new`;

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </div>
  );
}

function add(s: Set<string>, id: string) {
  return new Set(s).add(id);
}
function drop(s: Set<string>, id: string) {
  const n = new Set(s);
  n.delete(id);
  return n;
}

/** One find: tap it to read it all in place, then Save or Skip. Saved
 * links to the job (spec 066). */
function FindRow({
  job,
  kept,
  busy,
  onKeep,
  onSkip,
}: {
  job: TodayJob;
  /** Saved: the job's page, or "" while it isn't known. */
  kept: string | null;
  busy: boolean;
  onKeep: () => void;
  onSkip: () => void;
}) {
  const [open, setOpen] = useState(false);
  const detailId = `today-find-${job.id}`;
  const reasons = job.reasons?.length ? job.reasons : job.why.map((text) => ({ text, plus: true }));
  return (
    <li className="rounded-xl bg-muted/50">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 p-2.5">
        <ScoreRing score={job.fit} size={40} />
        <button
          type="button"
          aria-expanded={open}
          aria-controls={detailId}
          onClick={() => setOpen((o) => !o)}
          className="flex min-h-11 min-w-0 flex-1 basis-40 items-center gap-2 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="min-w-0 flex-1">
            <span className={cn("block text-sm font-medium", !open && "truncate")}>{job.title}</span>
            <span className={cn("block text-xs text-muted-foreground", !open && "truncate")}>
              {job.company}
            </span>
            {!open && job.why.length > 0 && (
              <span className="line-clamp-2 text-xs text-done">
                + {job.why.join(" · ")}
              </span>
            )}
          </span>
          <ChevronDown
            className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")}
            aria-hidden
          />
          <span className="sr-only">{open ? "Hide details" : "Show details"}</span>
        </button>
        {kept !== null ? (
          kept ? (
            <Link
              to={`/jobs/${kept}`}
              className="ml-auto inline-flex min-h-11 items-center gap-1 text-sm text-done hover:underline"
            >
              <Check className="h-4 w-4" aria-hidden /> Saved
            </Link>
          ) : (
            <span className="ml-auto inline-flex min-h-11 items-center gap-1 text-sm text-done">
              <Check className="h-4 w-4" aria-hidden /> Saved
            </span>
          )
        ) : (
          <div className="ml-auto flex shrink-0 gap-2">
            <Button
              size="sm"
              variant="ghost"
              className="min-h-11"
              onClick={onSkip}
              disabled={busy}
              aria-label={`Skip ${job.title}`}
            >
              Skip
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="min-h-11"
              onClick={onKeep}
              disabled={busy}
              aria-label={`Save ${job.title}`}
            >
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
              Save
            </Button>
          </div>
        )}
      </div>
      {open && (
        <div id={detailId} data-testid="find-detail" className="space-y-2 border-t px-3 pb-3 pt-2">
          {job.location && <p className="text-xs text-muted-foreground">{job.location}</p>}
          {reasons.length > 0 && (
            <ul className="space-y-1 text-xs" aria-label="Why">
              {reasons.map((r, i) => (
                <li
                  key={`${i}-${r.text}`}
                  className={r.plus ? "text-done" : "text-needs"}
                >
                  {r.plus ? "+" : "−"} {r.text}
                </li>
              ))}
            </ul>
          )}
          <AiNote note={job.ai_note} />
          {job.url && (
            <a
              href={job.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-11 items-center gap-1 text-sm text-primary hover:underline"
            >
              Open posting <ExternalLink className="h-3.5 w-3.5" aria-hidden />
            </a>
          )}
        </div>
      )}
    </li>
  );
}

/** `whenEmpty` shows in its place when there's nothing for today (the Today
 * page); without it, nothing shows. */
export function TodayCard({ whenEmpty = null }: { whenEmpty?: React.ReactNode } = {}) {
  const { data: today } = useToday();
  const { data: needs } = useNeedsYou();
  const { data: onboarding } = useOnboarding();
  const pending = usePendingCount();
  const { data: saved = [] } = useSavedJobs();
  const { data: stages = [] } = usePipelineStages();
  const { data: profile } = useProfile();
  const save = useSaveFinding();
  const unsave = useUnsaveFinding();
  const pass = usePassFinding();
  const location = useLocation();
  const navigate = useNavigate();
  // Saved here: find id → the job's page ("" while it isn't known).
  const [kept, setKept] = useState<ReadonlyMap<string, string>>(new Map());
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  // Once you save one, the rows stay put (a saved one says Saved in its place)
  // until you leave: the next find never slides under your finger.
  const [held, setHeld] = useState<TodayJob[] | null>(null);

  const followUps = useMemo(
    () =>
      followUpsDue(
        saved,
        new Map(stages.map((s) => [s.id, s.name])),
        profile?.follow_up_days ?? DEFAULT_FOLLOW_UP_DAYS,
      ),
    [saved, stages, profile?.follow_up_days],
  );
  const finds = (held ?? today?.top ?? []).filter((j) => !skipped.has(j.id)).slice(0, 3);
  const hasFinds = finds.length > 0;
  const hide = hasFinds ? SHOWN_AS_FINDS : [];
  const needsCount = (needs?.items ?? []).filter(
    (i) => i.kind !== "confirm" && !(hide as readonly string[]).includes(i.kind),
  ).length;
  const starting = gettingStartedOpen(onboarding);
  if (!starting && !hasFinds && needsCount === 0 && pending === 0 && followUps.length === 0)
    return <>{whenEmpty}</>;

  const keep = (id: string) => {
    setHeld((h) => h ?? today?.top ?? []);
    setBusy((s) => add(s, id));
    save.mutate(
      { findingId: id },
      {
        onSuccess: (r) => {
          setKept((m) => new Map(m).set(id, r?.job_listing_id ?? ""));
          if (r?.already) {
            toast("Already in My Jobs");
            return;
          }
          savedToast({
            folder: r?.folder?.name,
            listingId: r?.job_listing_id,
            title: finds.find((j) => j.id === id)?.title,
            open: navigate,
            onUndo: () =>
              unsave.mutate(id, {
                onSuccess: () =>
                  setKept((m) => {
                    const next = new Map(m);
                    next.delete(id);
                    return next;
                  }),
                onError: (e) => toast.error(errorText(e, "Couldn't undo")),
              }),
          });
        },
        onError: (e) => toast.error(errorText(e, "Couldn't save it")),
        onSettled: () => setBusy((s) => drop(s, id)),
      },
    );
  };
  const skip = (id: string) => {
    setBusy((s) => add(s, id));
    pass.mutate(
      { id },
      {
        onSuccess: () => {
          setSkipped((s) => add(s, id));
          toast("Skipped", {
            action: {
              label: "Undo",
              onClick: () =>
                pass.mutate(
                  { id, undo: true },
                  {
                    onSuccess: () => setSkipped((s) => drop(s, id)),
                    onError: (e) => toast.error(errorText(e, "Couldn't undo")),
                  },
                ),
            },
          });
        },
        onError: (e) => toast.error(errorText(e, "Couldn't skip it")),
        onSettled: () => setBusy((s) => drop(s, id)),
      },
    );
  };

  const line = findsLine(today?.counts);
  const toReview = today?.counts.to_review ?? 0;
  // No link to the list you're already looking at.
  const onResultsNew =
    location.pathname === FIND.results &&
    (new URLSearchParams(location.search).get("status") ?? "new") === "new";

  return (
    <section aria-label="Today" className="space-y-4 rounded-card border bg-card p-5 md:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-base font-semibold">Today</h2>
        {line && <span className="text-sm text-muted-foreground">{line}</span>}
      </div>

      {starting && <GettingStarted />}

      {pending > 0 && <ConfirmTray quiet />}

      <div className="grid gap-4 md:grid-cols-[repeat(auto-fit,minmax(16rem,1fr))]">
        {hasFinds && (
          <Part title="New finds">
            <ul className="space-y-2">
              {finds.map((j) => (
                <FindRow
                  key={j.id}
                  job={j}
                  kept={kept.has(j.id) ? (kept.get(j.id) ?? "") : null}
                  busy={busy.has(j.id)}
                  onKeep={() => keep(j.id)}
                  onSkip={() => skip(j.id)}
                />
              ))}
            </ul>
            {!onResultsNew && (
              <Link
                to={RESULTS_NEW}
                className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary hover:underline"
              >
                {toReview > finds.length ? `See all ${toReview} in Find` : "See them in Find"}
                <ChevronRight className="h-4 w-4" aria-hidden />
              </Link>
            )}
          </Part>
        )}

        {needsCount > 0 && (
          <Part title="Needs you">
            <NeedsList quiet hide={hide} />
          </Part>
        )}

        {followUps.length > 0 && (
          <Part title="Follow-ups">
            <ul className="space-y-2">
              {followUps.map(({ job, label }) => (
                <li key={job.id} className="flex items-center gap-3 rounded-xl bg-muted/50 p-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium" title={job.job_listing?.title}>
                      {job.job_listing?.title}
                    </p>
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
