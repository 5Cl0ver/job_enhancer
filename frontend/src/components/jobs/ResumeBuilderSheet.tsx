import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Check, Loader2, Plus, RotateCcw, Sparkles } from "lucide-react";
import { PdfViewer } from "@/components/common/PdfViewer";
import { AnsweredSkills, NoSkillsLine } from "@/components/jobs/AnsweredSkills";
import { SkillCards } from "@/components/jobs/SkillCards";
import { plainText } from "@/components/settings/ResumePiecesCard";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import {
  type BuildChoices,
  type BuildPick,
  type BuildSkill,
  type BuildPreview,
  moved,
  pdfBlob,
  useApproveBuild,
  useBuildPreview,
} from "@/hooks/useResumeBuilder";
import { useBoostOn, useBoostReword } from "@/hooks/useBoost";
import { cn } from "@/lib/utils";

/** Rewording a bullet for this résumé only (Smart boost, 049 J). */
interface Reword {
  savedJobId: string;
  accept: (hash: string, text: string) => void;
  undo: (hash: string) => void;
}

/**
 * "Reword" under a bullet (Smart boost, 049 J): the AI offers a rewording
 * toward this job with no new facts; Use it sets that bullet's words for this
 * résumé only (your résumé pieces never change). Undo goes back.
 */
export function RewordLine({ pick, reword, busy }: { pick: BuildPick; reword: Reword; busy: boolean }) {
  const ask = useBoostReword();
  const [hidden, setHidden] = useState(false);
  if (pick.reworded) {
    return (
      <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        <span className="flex items-center gap-1">
          <Sparkles className="h-3.5 w-3.5" aria-hidden /> Reworded for this job
        </span>
        <button
          type="button"
          className="font-medium text-primary underline-offset-2 hover:underline pointer-coarse:min-h-11"
          disabled={busy}
          onClick={() => reword.undo(pick.hash)}
        >
          Undo
        </button>
      </p>
    );
  }
  const offer = ask.data?.available && !hidden ? ask.data.text : null;
  if (offer) {
    return (
      <div className="mt-1.5 space-y-1.5 rounded-md border border-dashed bg-muted/40 p-2" aria-label="Suggested rewording">
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          <Sparkles className="h-3.5 w-3.5" aria-hidden /> Suggested by AI
        </p>
        <p className="break-words text-sm">{offer}</p>
        <div className="flex gap-2">
          <Button
            size="sm"
            className="pointer-coarse:min-h-11"
            disabled={busy}
            onClick={() => {
              reword.accept(pick.hash, offer);
              setHidden(true);
            }}
          >
            Use it
          </Button>
          <Button size="sm" variant="ghost" className="pointer-coarse:min-h-11" onClick={() => setHidden(true)}>
            No
          </Button>
        </div>
      </div>
    );
  }
  return (
    <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
      <button
        type="button"
        className="flex items-center gap-1 font-medium text-primary underline-offset-2 hover:underline disabled:opacity-60 pointer-coarse:min-h-11"
        disabled={busy || ask.isPending}
        onClick={() => {
          setHidden(false);
          ask.mutate({ savedJobId: reword.savedJobId, pieceId: pick.hash });
        }}
      >
        {ask.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Sparkles className="h-3.5 w-3.5" aria-hidden />}
        Reword
      </button>
      {(ask.isError || (ask.data && !ask.data.available)) && !ask.isPending && <span>Not available right now.</span>}
    </p>
  );
}

const EMPTY: BuildChoices = { on: {}, order: [] };
/** Wait this long after a tap before building again (taps in a row = one build). */
const SETTLE_MS = 350;

/** The match before and after, as two bars and a number. */
export function MatchMeter({ before, after }: { before: number; after: number }) {
  const up = after - before;
  return (
    <div className="space-y-1.5" aria-label={`Match ${before}% before, ${after}% now`}>
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-medium">Match with this job</span>
        <span className="tabular-nums">
          <span className="text-muted-foreground">{before}% → </span>
          <span className="font-semibold">{after}%</span>
          {up > 0 && <span className="ml-1 text-xs text-green-600 dark:text-green-400">+{up}</span>}
        </span>
      </div>
      <div className="relative h-2 overflow-hidden rounded-full bg-muted">
        <div className="absolute inset-y-0 left-0 rounded-full bg-primary/30" style={{ width: `${before}%` }} />
        <div
          className="absolute inset-y-0 left-0 rounded-full bg-primary transition-[width] duration-300"
          style={{ width: `${after}%` }}
        />
      </div>
    </div>
  );
}

/**
 * Skills you said you have that this job asks for (spec 047 C): added to one
 * of your skills rows. Tap one to leave it out of this résumé, or back in.
 */
function HaveSkills({
  added,
  leftOut,
  busy,
  onChange,
}: {
  added: BuildSkill[];
  leftOut: BuildSkill[];
  busy: boolean;
  onChange: (skill: string, off: boolean) => void;
}) {
  if (!added.length && !leftOut.length) return null;
  const chip = (s: BuildSkill, on: boolean) => (
    <li key={s.skill}>
      <button
        type="button"
        disabled={busy}
        aria-pressed={on}
        aria-label={on ? `Leave out ${s.label}` : `Add ${s.label}`}
        className={cn(
          "inline-flex h-8 items-center gap-1 rounded-full border px-3 text-xs pointer-coarse:h-10",
          on ? "border-primary/40 bg-primary/10" : "text-muted-foreground line-through",
        )}
        onClick={() => onChange(s.skill, on)}
      >
        {on ? <Check className="h-3 w-3" aria-hidden /> : <Plus className="h-3 w-3" aria-hidden />}
        {s.label}
      </button>
    </li>
  );
  return (
    <section className="mb-4 space-y-1.5">
      <h3 className="text-sm font-semibold">Skills you have</h3>
      <p className="text-xs text-muted-foreground">
        Added to your skills list because you said you have them. Tap one to leave it out of this résumé.
      </p>
      <ul className="flex flex-wrap gap-1.5">
        {added.map((s) => chip(s, true))}
        {leftOut.map((s) => chip(s, false))}
      </ul>
    </section>
  );
}

function PieceRow({
  pick,
  first,
  last,
  busy,
  onToggle,
  onMove,
  reword,
}: {
  pick: BuildPick;
  first: boolean;
  last: boolean;
  busy: boolean;
  onToggle: () => void;
  onMove: (dir: "up" | "down") => void;
  reword?: Reword;
}) {
  const text = plainText(pick.text);
  return (
    <li className={cn("flex items-start gap-3 rounded-md border bg-card p-2.5", !pick.on && "bg-muted/40")}>
      <Switch
        className="mt-0.5"
        checked={pick.on}
        disabled={busy}
        onCheckedChange={onToggle}
        aria-label={`${pick.on ? "Leave out" : "Use"}: ${text}`}
      />
      <div className="min-w-0 flex-1">
        <p className={cn("break-words text-sm", !pick.on && "text-muted-foreground line-through decoration-muted-foreground/40")}>
          {text}
        </p>
        {pick.reason && <p className="mt-0.5 text-xs text-muted-foreground">{pick.reason}</p>}
        {reword && pick.kind === "bullet" && pick.on && <RewordLine pick={pick} reword={reword} busy={busy} />}
      </div>
      <div className="flex shrink-0 flex-col">
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 pointer-coarse:h-9 pointer-coarse:w-9"
          disabled={busy || first}
          aria-label={`Move up: ${text}`}
          onClick={() => onMove("up")}
        >
          <ArrowUp className="h-3.5 w-3.5" aria-hidden />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 pointer-coarse:h-9 pointer-coarse:w-9"
          disabled={busy || last}
          aria-label={`Move down: ${text}`}
          onClick={() => onMove("down")}
        >
          <ArrowDown className="h-3.5 w-3.5" aria-hidden />
        </Button>
      </div>
    </li>
  );
}

function Pieces({
  data,
  busy,
  onToggle,
  onMove,
  reword,
}: {
  data: BuildPreview;
  busy: boolean;
  onToggle: (p: BuildPick) => void;
  onMove: (p: BuildPick, dir: "up" | "down") => void;
  reword?: Reword;
}) {
  return (
    <div className="space-y-4">
      {data.groups.map((g) => {
        const picks = data.picks.filter((p) => p.group === g.key && p.choosable);
        if (!picks.length) return null;
        const on = picks.filter((p) => p.on).length;
        return (
          <section key={g.key} className="space-y-1.5">
            <h3 className="flex items-baseline justify-between gap-2 text-sm font-semibold">
              <span className="min-w-0 break-words">{g.title}</span>
              <span className="shrink-0 text-xs font-normal text-muted-foreground">
                {on} of {picks.length}
              </span>
            </h3>
            <ul className="space-y-1.5">
              {picks.map((p, i) => (
                <PieceRow
                  key={p.hash}
                  pick={p}
                  first={i === 0}
                  last={i === picks.length - 1}
                  busy={busy}
                  onToggle={() => onToggle(p)}
                  onMove={(dir) => onMove(p, dir)}
                  reword={reword}
                />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/**
 * "Build my résumé" (spec 047 B): a résumé for this job from your own résumé
 * pieces, no AI. Every bullet, opener and certification is a switch, grouped
 * by job, with why it's in or out; move them up or down. The preview is the
 * PDF as it will be saved. Approve makes it this job's résumé (Job Catcher
 * uploads it on this job's application). A box on a computer, a tall sheet on
 * a phone with Pieces / Preview tabs.
 */
export function ResumeBuilderSheet({
  savedJobId,
  jobTitle,
  open,
  onClose,
}: {
  savedJobId: string;
  jobTitle: string;
  open: boolean;
  onClose: () => void;
}) {
  const [choices, setChoices] = useState<BuildChoices>(EMPTY);
  const [settled, setSettled] = useState<BuildChoices>(EMPTY);
  const [tab, setTab] = useState<"pieces" | "preview">("pieces");
  const [done, setDone] = useState<string | null>(null);
  const preview = useBuildPreview(open ? savedJobId : null, settled);
  const approve = useApproveBuild();
  const data = preview.data;

  useEffect(() => {
    const t = window.setTimeout(() => setSettled(choices), SETTLE_MS);
    return () => window.clearTimeout(t);
  }, [choices]);

  // A fresh start each time it opens.
  useEffect(() => {
    if (!open) return;
    setChoices(EMPTY);
    setSettled(EMPTY);
    setTab("pieces");
    setDone(null);
    approve.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // The switches show the latest taps at once, before the new preview arrives.
  const shown = useMemo(
    () =>
      data && {
        ...data,
        picks: data.picks.map((p) => (p.hash in choices.on ? { ...p, on: choices.on[p.hash] } : p)),
      },
    [data, choices.on],
  );
  const blob = useMemo(() => (data ? pdfBlob(data.pdf_base64) : null), [data]);
  const waiting = choices !== settled || preview.isFetching;
  const changed =
    Object.keys(choices.on).length > 0 ||
    choices.order.length > 0 ||
    (choices.skills_off?.length ?? 0) > 0 ||
    (choices.skills_on?.length ?? 0) > 0 ||
    Object.keys(choices.reworded ?? {}).length > 0;
  const boostOn = useBoostOn();
  const reword: Reword | undefined = boostOn
    ? {
        savedJobId,
        accept: (hash, text) => setChoices((c) => ({ ...c, reworded: { ...c.reworded, [hash]: text } })),
        undo: (hash) =>
          setChoices((c) => {
            const rest = { ...c.reworded };
            delete rest[hash];
            return { ...c, reworded: rest };
          }),
      }
    : undefined;
  const skillOff = (skill: string, off: boolean) =>
    setChoices((c) => {
      const rest = (c.skills_off ?? []).filter((s) => s !== skill);
      return { ...c, skills_off: off ? [...rest, skill] : rest };
    });
  // An "A little" skill added to this résumé anyway, or taken out (050 C).
  const skillOn = (skill: string, add: boolean) =>
    setChoices((c) => {
      const rest = (c.skills_on ?? []).filter((s) => s !== skill);
      return { ...c, skills_on: add ? [...rest, skill] : rest };
    });

  const toggle = (p: BuildPick) =>
    // From the latest choice, not the preview's: a second tap before the new
    // preview arrives flips it back.
    setChoices((c) => ({ ...c, on: { ...c.on, [p.hash]: !(c.on[p.hash] ?? p.on) } }));
  const move = (p: BuildPick, dir: "up" | "down") => {
    if (!data) return;
    const order = moved(data.picks, p.hash, dir);
    if (order) setChoices((c) => ({ ...c, order }));
  };
  const doApprove = () =>
    approve.mutate(
      { savedJobId, choices: settled },
      { onSuccess: (r) => setDone(r.filename) },
    );

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[95dvh] max-w-6xl flex-col gap-3 p-3 sm:p-5 md:h-[92vh]">
        <div className="pr-8">
          <DialogTitle className="text-base">Build my résumé</DialogTitle>
          <DialogDescription className="truncate text-xs">
            For {jobTitle || "this job"}, from your own résumé pieces. Nothing new is written.
          </DialogDescription>
        </div>

        {preview.isError && !data ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 py-10 text-center">
            <p className="text-sm text-destructive">
              {(preview.error as Error)?.message || "Couldn't build it. Try again."}
            </p>
            <Button size="sm" variant="outline" onClick={() => preview.refetch()}>
              Try again
            </Button>
          </div>
        ) : !data ? (
          <p className="flex flex-1 items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Picking your best lines for this job…
          </p>
        ) : done ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 py-10 text-center">
            <Check className="h-8 w-8 text-green-600" aria-hidden />
            <p className="text-sm font-medium">It's this job's résumé now.</p>
            <p className="text-xs text-muted-foreground">
              {done} · Job Catcher uploads it on this job's application, and only there.
            </p>
            <Button size="sm" onClick={onClose}>
              Done
            </Button>
          </div>
        ) : (
          <>
            <MatchMeter before={data.before.score} after={data.after.score} />
            {data.notes.map((n) => (
              <p key={n} className="text-xs text-muted-foreground">
                {n}
              </p>
            ))}

            {/* A phone shows one at a time; a computer shows both. */}
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1 md:hidden" role="tablist">
              {(["pieces", "preview"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={tab === t}
                  className={cn(
                    "h-9 rounded-md text-sm font-medium capitalize",
                    tab === t ? "bg-background shadow-sm" : "text-muted-foreground",
                  )}
                  onClick={() => setTab(t)}
                >
                  {t}
                </button>
              ))}
            </div>

            <div className="grid min-h-0 flex-1 gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
              <div
                className={cn("min-h-0 overflow-y-auto overscroll-contain md:pr-1", tab !== "pieces" && "max-md:hidden")}
              >
                {data.no_skills_row && <NoSkillsLine />}
                <SkillCards skills={data.ask ?? []} className="mb-4" />
                <HaveSkills
                  added={data.added ?? []}
                  leftOut={data.left_out ?? []}
                  busy={approve.isPending}
                  onChange={skillOff}
                />
                <AnsweredSkills skills={data.answered ?? []} busy={approve.isPending} onAdd={skillOn} />
                <Pieces
                  data={shown ?? data}
                  busy={approve.isPending}
                  onToggle={toggle}
                  onMove={move}
                  reword={reword}
                />
              </div>
              <div className={cn("relative flex min-h-0 flex-col", tab !== "preview" && "max-md:hidden")}>
                {blob && (
                  <PdfViewer
                    blob={blob}
                    filename={data.file_name}
                    className="min-h-0 flex-1 max-md:h-[calc(92dvh-16rem)]"
                  />
                )}
                {waiting && (
                  <span className="absolute right-2 top-1 flex items-center gap-1 text-xs text-muted-foreground" aria-live="polite">
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> Updating…
                  </span>
                )}
                <p className="mt-1 text-xs text-muted-foreground">
                  {data.pages === 1 ? "1 page" : `${data.pages} pages`} · {data.file_name}
                </p>
              </div>
            </div>

            {data.layout_problem && <p className="text-sm text-destructive">{data.layout_problem}</p>}
            {approve.isError && (
              <p className="text-sm text-destructive">
                {(approve.error as Error)?.message || "Couldn't save it. Try again."}
              </p>
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              {changed && (
                <Button variant="ghost" className="gap-1.5" disabled={approve.isPending} onClick={() => setChoices(EMPTY)}>
                  <RotateCcw className="h-4 w-4" aria-hidden /> Start over
                </Button>
              )}
              <Button
                className="gap-1.5"
                disabled={waiting || approve.isPending || !!data.layout_problem}
                onClick={doApprove}
              >
                {approve.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Check className="h-4 w-4" aria-hidden />}
                Approve: use it for this job
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
