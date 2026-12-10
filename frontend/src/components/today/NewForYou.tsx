/**
 * Today's "New for you" (spec 061, US2): the bots' best new finds as cards:
 * how well each fits, why, and Save or Skip. The same Save (the find goes
 * into My Jobs) and Skip-with-Undo the old Today card had (spec 050): a card
 * opens in place to read every reason before you choose, and a saved one
 * stays put, so the next find never slides under your finger.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { Check, ChevronDown, ExternalLink, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { AiNote } from "@/components/bots/AiNote";
import { Section, StatusChip } from "@/components/kit";
import { errorText } from "@/components/scout/errorText";
import { Button } from "@/components/ui/button";
import { useToday } from "@/hooks/useBots";
import { usePassFinding, useSaveFinding } from "@/hooks/useScout";
import type { TodayJob } from "@/lib/bots";
import { FIND } from "@/lib/find";
import { cn } from "@/lib/utils";

const RESULTS_NEW = `${FIND.results}?status=new`;

function add(s: Set<string>, id: string) {
  return new Set(s).add(id);
}
function drop(s: Set<string>, id: string) {
  const n = new Set(s);
  n.delete(id);
  return n;
}

/** A good fit reads green; anything less, amber. */
export function fitTone(fit: number): string {
  return fit >= 75 ? "text-done" : "text-needs";
}

function FindCard({
  job,
  saved,
  busy,
  onSave,
  onSkip,
}: {
  job: TodayJob;
  saved: boolean;
  busy: boolean;
  onSave: () => void;
  onSkip: () => void;
}) {
  const [open, setOpen] = useState(false);
  const detailId = `today-find-${job.id}`;
  const reasons = job.reasons?.length ? job.reasons : job.why.map((text) => ({ text, plus: true }));
  const why = job.why[0] ?? reasons[0]?.text;
  return (
    <li className="flex min-w-0 flex-col gap-3.5 rounded-card border bg-card p-5">
      <div className="flex items-center justify-between gap-2">
        <StatusChip tone="new">New today</StatusChip>
        <span className={cn("text-sm font-semibold", fitTone(job.fit))}>{job.fit}% fit</span>
      </div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={detailId}
        onClick={() => setOpen((o) => !o)}
        className="flex min-w-0 items-start gap-2 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-[17px] font-semibold leading-snug">{job.title}</span>
          <span className="text-[15px] text-muted-foreground">
            {[job.company, job.location].filter(Boolean).join(" · ")}
          </span>
        </span>
        <ChevronDown
          className={cn("mt-1 h-4 w-4 shrink-0 text-quiet transition-transform", open && "rotate-180")}
          aria-hidden
        />
        <span className="sr-only">{open ? "Hide details" : "Show details"}</span>
      </button>
      {!open && why && <p className="line-clamp-3 text-sm leading-relaxed text-muted-foreground">{why}</p>}
      {open && (
        <div id={detailId} data-testid="find-detail" className="flex flex-col gap-2">
          {reasons.length > 0 && (
            <ul className="flex flex-col gap-1 text-sm" aria-label="Why">
              {reasons.map((r, i) => (
                <li key={`${i}-${r.text}`} className={r.plus ? "text-done" : "text-needs"}>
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
              className="inline-flex min-h-11 items-center gap-1 text-sm font-medium underline-offset-4 hover:underline"
            >
              Open posting <ExternalLink className="h-3.5 w-3.5" aria-hidden />
            </a>
          )}
        </div>
      )}
      <div className="mt-auto flex gap-2">
        {saved ? (
          <span className="inline-flex min-h-10 items-center gap-1.5 text-sm font-medium text-done" role="status">
            <Check className="h-4 w-4" aria-hidden /> Saved to My Jobs
          </span>
        ) : (
          <>
            <Button className="flex-1" onClick={onSave} disabled={busy} aria-label={`Save ${job.title}`}>
              {busy && <Loader2 className="animate-spin" aria-hidden />}
              Save
            </Button>
            <Button variant="ghost" onClick={onSkip} disabled={busy} aria-label={`Skip ${job.title}`}>
              Skip
            </Button>
          </>
        )}
      </div>
    </li>
  );
}

export function NewForYou() {
  const { data: today } = useToday();
  const save = useSaveFinding();
  const pass = usePassFinding();
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  // Once you save one, the cards stay put until you leave.
  const [held, setHeld] = useState<TodayJob[] | null>(null);
  const finds = (held ?? today?.top ?? []).filter((j) => !skipped.has(j.id)).slice(0, 3);
  const toReview = today?.counts?.to_review ?? 0;

  const keep = (id: string) => {
    setHeld((h) => h ?? today?.top ?? []);
    setBusy((s) => add(s, id));
    save.mutate(
      { findingId: id },
      {
        onSuccess: (r) => {
          setSaved((s) => add(s, id));
          toast.success(r?.already ? "Already in My Jobs" : "Saved to My Jobs");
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

  return (
    <Section
      label="New for you"
      action={
        <Link to={RESULTS_NEW} className="underline-offset-4 hover:underline">
          {toReview > finds.length ? `See all ${toReview}` : "See them in Find"}
        </Link>
      }
    >
      {finds.length === 0 ? (
        <p className="text-base text-muted-foreground">
          No new jobs from your bots today.{" "}
          <Link to={FIND.bots} className="font-medium text-foreground underline-offset-4 hover:underline">
            Your bots
          </Link>
        </p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-[repeat(auto-fill,minmax(15rem,1fr))]" aria-label="New jobs">
          {finds.map((j) => (
            <FindCard
              key={j.id}
              job={j}
              saved={saved.has(j.id)}
              busy={busy.has(j.id)}
              onSave={() => keep(j.id)}
              onSkip={() => skip(j.id)}
            />
          ))}
        </ul>
      )}
    </Section>
  );
}
