import { useState } from "react";
import { Check, Loader2, Pencil, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Photo } from "@/components/apply/Pages";
import { useStepFixes, useStepOk } from "@/hooks/useApply";
import { type ApplyRun, type SheetRow, type SheetStep, nthOf } from "@/lib/apply";
import { CHIP_LABEL, type ChipKind, chipOf, stepOf, stepPhotos } from "@/lib/applyForMe";
import { cn } from "@/lib/utils";

const CHIP_TONE: Record<ChipKind, string> = {
  profile: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
  saved: "bg-violet-500/10 text-violet-700 dark:text-violet-300",
  taught: "bg-violet-500/10 text-violet-700 dark:text-violet-300",
  you: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  resume: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
  page: "bg-muted text-muted-foreground",
  empty: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
};

/** Where a box's value came from: Profile, Saved, Taught, You, Résumé. */
export function SourceChip({ row }: { row: Pick<SheetRow, "a" | "from"> }) {
  const kind = chipOf(row);
  return (
    <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium", CHIP_TONE[kind])}>
      {CHIP_LABEL[kind]}
    </span>
  );
}

/** The site's choices as one-tap buttons, plus typed words when it takes them. */
export function ChoiceInput({
  label,
  options,
  free,
  value,
  onChange,
}: {
  label: string;
  options?: string[];
  free?: boolean;
  value: string;
  onChange: (v: string) => void;
}) {
  const typed = !options?.length || free;
  return (
    <div className="space-y-2">
      {!!options?.length && (
        <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
          {options.map((o) => (
            <button
              key={o}
              type="button"
              role="radio"
              aria-checked={value === o}
              onClick={() => onChange(o)}
              className={cn(
                "min-h-11 rounded-full border px-3 text-left text-sm transition-colors",
                value === o ? "border-primary bg-primary/10 font-medium" : "hover:bg-muted",
              )}
            >
              {o}
            </button>
          ))}
        </div>
      )}
      {typed && (
        <Input
          aria-label={label}
          placeholder={options?.length ? "Or type it" : "Type it"}
          className="pointer-coarse:h-11 pointer-coarse:text-base"
          value={options?.includes(value) ? "" : value}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  );
}

/** One box: the question, its value and where it came from, with Fix this. */
export function BoxRow({
  row,
  draft,
  onDraft,
  chip = true,
}: {
  row: SheetRow;
  /** The source chip: off for Claude's runs (they don't say where). */
  chip?: boolean;
  /** The fix being typed (undefined: not fixing). */
  draft?: string;
  onDraft?: (v: string | undefined) => void;
}) {
  const fixing = draft !== undefined;
  return (
    <li className="space-y-2 py-2.5">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-xs text-muted-foreground">{row.q}</p>
          <p className={cn("break-words text-sm", !row.a.trim() && "italic text-muted-foreground")}>
            {row.a.trim() || "Empty"}
          </p>
        </div>
        {chip && <SourceChip row={row} />}
        {onDraft && (
          <Button
            variant="ghost"
            size="sm"
            className="h-8 shrink-0 gap-1 px-2 text-xs pointer-coarse:h-11"
            aria-label={fixing ? `Cancel fix for ${row.q}` : `Fix ${row.q}`}
            onClick={() => onDraft(fixing ? undefined : "")}
          >
            {fixing ? <X className="h-3.5 w-3.5" aria-hidden /> : <Pencil className="h-3.5 w-3.5" aria-hidden />}
            {fixing ? "Cancel" : "Fix this"}
          </Button>
        )}
      </div>
      {fixing && onDraft && (
        <ChoiceInput label={`New answer for ${row.q}`} options={row.options} free={row.free} value={draft} onChange={onDraft} />
      )}
    </li>
  );
}

/** A step's photos, small; tap one to see it full size in a new view. */
export function StepPhotos({ ids, title }: { ids: string[]; title: string }) {
  const [big, setBig] = useState<string | null>(null);
  if (!ids.length) return <p className="text-xs text-muted-foreground">The photo of this step is on its way…</p>;
  return (
    <div className="space-y-2">
      <div className="flex gap-2 overflow-x-auto">
        {ids.map((id, i) => (
          <button
            key={id}
            type="button"
            onClick={() => setBig(big === id ? null : id)}
            aria-label={`Photo ${i + 1} of ${title}`}
            className="shrink-0 overflow-hidden rounded border"
          >
            <Photo id={id} alt={`${title}, photo ${i + 1}`} className="h-28 w-24" />
          </button>
        ))}
      </div>
      {big && <Photo id={big} alt={`${title}, full size`} className="w-full rounded border" />}
    </div>
  );
}

/**
 * Page by page (spec 045): the step Job Catcher just filled, every box with
 * its value and where it came from, the step's photo, and Looks good / Fix
 * this. Fixes go back to Job Catcher; the user's own edits on the page are
 * never written over.
 */
export function AppStepReview({ run }: { run: ApplyRun }) {
  const step = stepOf(run, run.paused_step);
  if (run.status !== "review" || !step) return null;
  // Another step to look over starts clean: a fix typed for one step's box
  // never goes to the same row of the next.
  return <StepReviewBody key={step.key} run={run} step={step} />;
}

function StepReviewBody({ run, step }: { run: ApplyRun; step: SheetStep }) {
  const ok = useStepOk();
  const fix = useStepFixes();
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const title = run.paused_title || step.title || "This step";
  const fixes = Object.entries(drafts)
    .filter(([i, to]) => to.trim() && step.rows[+i])
    .map(([i]) => ({ step: step.key, q: step.rows[+i].q, k: nthOf(step, +i), to: drafts[+i].trim() }));
  const busy = ok.isPending || fix.isPending;
  return (
    <div className="space-y-3">
      <StepPhotos ids={stepPhotos(run, step.key)} title={title} />
      {step.rows.length ? (
        <ul className="divide-y">
          {step.rows.map((row, i) => (
            <BoxRow
              key={i}
              row={row}
              draft={drafts[i]}
              onDraft={(v) =>
                setDrafts((d) => {
                  const next = { ...d };
                  if (v === undefined) delete next[i];
                  else next[i] = v;
                  return next;
                })
              }
            />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Job Catcher found no boxes on this step.</p>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        {fixes.length > 0 ? (
          <Button
            className="flex-1 gap-1.5"
            disabled={busy}
            onClick={() => fix.mutate({ runId: run.id, fixes }, { onSuccess: () => setDrafts({}) })}
          >
            {fix.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            Send {fixes.length} fix{fixes.length === 1 ? "" : "es"}
          </Button>
        ) : (
          <Button className="flex-1 gap-1.5" disabled={busy} onClick={() => ok.mutate(run.id)}>
            {ok.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Check className="h-4 w-4" aria-hidden />}
            Looks good
          </Button>
        )}
      </div>
      {(ok.isError || fix.isError) && (
        <p className="text-sm text-destructive">{((ok.error || fix.error) as Error).message || "Couldn't send. Try again."}</p>
      )}
    </div>
  );
}
