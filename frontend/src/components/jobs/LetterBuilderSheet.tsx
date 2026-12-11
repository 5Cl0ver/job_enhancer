import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, Check, Loader2 } from "lucide-react";
import { LetterAllowanceNote } from "@/components/common/LetterAllowanceNote";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  LEAVE_OUT,
  LETTER_KINDS,
  type LetterChoices,
  type LetterKind,
  type LetterPreview,
  pieceName,
  useApproveLetter,
  useLetterPreview,
} from "@/hooks/useLetterBuilder";
import { useLetterDrafts } from "@/hooks/useSmartBoost";
import { cn } from "@/lib/utils";

/** Wait this long after a change before building again. */
const SETTLE_MS = 350;
/** About what a cover letter should stay under. */
const WORD_GOAL = 250;

const PART: Record<LetterKind, string> = { hook: "Hook", story: "Story", close: "Close" };

function PartPicker({
  kind,
  data,
  value,
  busy,
  onChange,
}: {
  kind: LetterKind;
  data: LetterPreview;
  value: string | null | undefined;
  busy: boolean;
  onChange: (v: string) => void;
}) {
  const opts = data.options[kind];
  const current = value ?? data.parts[kind] ?? LEAVE_OUT;
  const shows = opts.find((o) => o.id === current)?.shows ?? [];
  return (
    <div className="space-y-1">
      <label className="flex flex-col gap-1 text-sm font-medium">
        {PART[kind]}
        <select
          className="h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 text-sm font-normal shadow-sm pointer-coarse:h-11 pointer-coarse:text-base"
          value={current}
          disabled={busy || !opts.length}
          onChange={(e) => onChange(e.target.value)}
        >
          {opts.map((o, i) => (
            <option key={o.id} value={o.id}>
              {pieceName(o)}
              {i === 0 && o.shows.length ? " (best fit)" : ""}
            </option>
          ))}
          <option value={LEAVE_OUT}>{opts.length ? "Leave out" : "None saved yet"}</option>
        </select>
      </label>
      {shows.length > 0 && <p className="text-xs text-muted-foreground">Shows {shows.join(", ")}.</p>}
    </div>
  );
}

/**
 * "Build my letter" (spec 047 C): a cover letter for this job from your own
 * hooks, stories and closes (Settings › Cover letters), no AI. A greeting
 * with the company (or the hiring manager's name you type), the hook and
 * story that fit the posting best, your close and your name. Swap any part;
 * the word count and the checks follow. Approve makes it this job's letter.
 */
export function LetterBuilderSheet({
  savedJobId,
  open,
  onClose,
  replaces = false,
}: {
  savedJobId: string;
  open: boolean;
  onClose: () => void;
  /** The job already has a letter (yours, uploaded or Claude's): say Approve replaces it. */
  replaces?: boolean;
}) {
  const [choices, setChoices] = useState<LetterChoices>({});
  const [settled, setSettled] = useState<LetterChoices>({});
  const [done, setDone] = useState(false);
  const preview = useLetterPreview(open ? savedJobId : null, settled);
  const approve = useApproveLetter();
  const data = preview.data;

  useEffect(() => {
    const t = window.setTimeout(() => setSettled(choices), SETTLE_MS);
    return () => window.clearTimeout(t);
  }, [choices]);

  // A fresh start each time it opens.
  useEffect(() => {
    if (!open) return;
    setChoices({});
    setSettled({});
    setDone(false);
    approve.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const waiting = choices !== settled || preview.isFetching;
  const nothing = data && !data.text;
  const drafts = useLetterDrafts();
  // No stories: the way on is "Write a draft", and what that gives depends
  // on Smart boost (spec 069 B): say which before it's pressed.
  const noStories = !!nothing && !data.options.hook.length && !data.options.story.length;
  const over = (data?.words ?? 0) > WORD_GOAL;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[95dvh] max-w-3xl flex-col gap-3 overflow-y-auto p-3 sm:p-5">
        <div className="pr-8">
          <DialogTitle className="text-base">Build my letter</DialogTitle>
          <DialogDescription className="text-xs">
            {noStories
              ? drafts.ai
                ? "No stories yet. Smart boost can write a new draft from this job and your Main résumé."
                : "No stories yet. Start from a letter to fill in, with this job already in it."
              : `${data?.company ? `For ${data.company}, from` : "From"} your own stories. Nothing new is written.`}
          </DialogDescription>
        </div>

        {preview.isError && !data ? (
          <div className="flex flex-col items-center gap-3 py-10 text-center">
            <p className="text-sm text-destructive">
              {(preview.error as Error)?.message || "Couldn't build it. Try again."}
            </p>
            <Button size="sm" variant="outline" onClick={() => preview.refetch()}>
              Try again
            </Button>
          </div>
        ) : !data ? (
          <p className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Picking your best story for this job…
          </p>
        ) : done ? (
          <div className="flex flex-col items-center gap-3 py-10 text-center">
            <Check className="h-8 w-8 text-done" aria-hidden />
            <p className="text-sm font-medium">It's this job's cover letter now.</p>
            <p className="text-xs text-muted-foreground">Job Catcher attaches it, or pastes it into a cover-letter box.</p>
            <Button size="sm" onClick={onClose}>
              Done
            </Button>
          </div>
        ) : noStories ? (
          <div className="space-y-3 py-6 text-center">
            <p className="text-sm">
              {drafts.ai
                ? "Smart boost writes a draft from this job and your Main résumé: new words, so read it over. Add a story later: it makes a letter stand out."
                : "Write a draft: a letter to fill in, with this job's company and title already in. Add a story later: it makes a letter stand out."}
            </p>
            <LetterAllowanceNote />
            <div className="flex flex-wrap justify-center gap-2">
              <Button asChild size="sm">
                <Link to={`/me/letters?draft=${encodeURIComponent(savedJobId)}#letters`} onClick={onClose}>
                  Write a draft
                </Link>
              </Button>
              <Button asChild size="sm" variant="outline">
                <Link to="/me/letters#stories" onClick={onClose}>
                  Add my stories
                </Link>
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-sm font-medium sm:col-span-2">
                Hiring manager's name (if you know it)
                <Input
                  placeholder={data.company ? `Blank: “Hello ${data.company} team,”` : "Blank: no greeting"}
                  value={choices.hello_name ?? ""}
                  maxLength={60}
                  className="font-normal pointer-coarse:h-11"
                  onChange={(e) => setChoices((c) => ({ ...c, hello_name: e.target.value }))}
                />
              </label>
              {LETTER_KINDS.map((k) => (
                <div key={k} className={cn(k === "close" && "sm:col-span-2")}>
                  <PartPicker
                    kind={k}
                    data={data}
                    value={choices[k]}
                    busy={approve.isPending}
                    onChange={(v) => setChoices((c) => ({ ...c, [k]: v }))}
                  />
                </div>
              ))}
            </div>

            <div className="relative">
              <div
                className="min-h-40 whitespace-pre-wrap break-words rounded-md border bg-card p-3 text-sm leading-relaxed"
                aria-label="Your letter"
              >
                {data.text || <span className="text-muted-foreground">Pick a hook or a story.</span>}
              </div>
              {waiting && (
                <span className="absolute right-2 top-1 flex items-center gap-1 text-xs text-muted-foreground" aria-live="polite">
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> Updating…
                </span>
              )}
            </div>
            <p className={cn("text-xs tabular-nums", over ? "text-needs" : "text-muted-foreground")}>
              {data.words} words{over ? ` · aim for under ${WORD_GOAL}` : ""}
            </p>

            {data.warnings.length > 0 && (
              <ul className="space-y-1" aria-label="Things to check">
                {data.warnings.map((w) => (
                  <li key={w.code} className="flex items-start gap-1.5 text-xs text-needs">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                    {w.text}
                  </li>
                ))}
              </ul>
            )}
            {preview.isError && (
              <p className="text-sm text-destructive">
                {(preview.error as Error)?.message || "Couldn't update it. Try again."}
              </p>
            )}
            {approve.isError && (
              <p className="text-sm text-destructive">
                {(approve.error as Error)?.message || "Couldn't save it. Try again."}
              </p>
            )}
            {replaces && (
              <p className="text-xs text-muted-foreground sm:text-right">This replaces the job's current letter.</p>
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="ghost" disabled={approve.isPending} onClick={onClose}>
                Cancel
              </Button>
              <Button
                className="gap-1.5"
                disabled={waiting || approve.isPending || !data.text || preview.isError}
                onClick={() => approve.mutate({ savedJobId, choices: settled }, { onSuccess: () => setDone(true) })}
              >
                {approve.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : (
                  <Check className="h-4 w-4" aria-hidden />
                )}
                Approve: use it for this job
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
